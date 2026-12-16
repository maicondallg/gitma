import { EmptyDiff } from './WorkspaceEmpty';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns2,
  Code2,
  FoldVertical,
  History,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Rows3,
  Undo2,
  WrapText,
  Pilcrow,
  UserRound,
} from 'lucide-react';
import { useAppStore } from '../store/app';
import { languageForPath, monaco } from '../lib/monaco';
import { applyMonacoTheme, diffGutterOptions } from '../lib/editorTheme';
import { useI18n } from '../i18n';
import { getActiveThemeId, getThemeById } from '../lib/theme';
import { useFoldLabels } from '../lib/useFoldLabels';
import { usePreference } from '../lib/preferences';
import { getBridge } from '../lib/bridge';
import type { BlameLine, DiffHunk, Session } from '../lib/types';
import { formatFullDate } from './FilesPanel';

const shortDateCache = new Map<number, string>();
const PER_SESSION_BLAME_CACHE_LIMIT = 16;
const sessionBlameCache = new WeakMap<Session, Map<string, BlameLine[]>>();

function readCachedBlame(session: Session | null, key: string): BlameLine[] | null {
  if (!session) return null;
  return sessionBlameCache.get(session)?.get(key) ?? null;
}

function writeCachedBlame(session: Session, key: string, lines: BlameLine[]) {
  let cache = sessionBlameCache.get(session);
  if (!cache) {
    cache = new Map();
    sessionBlameCache.set(session, cache);
  }
  cache.delete(key);
  cache.set(key, lines);
  if (cache.size > PER_SESSION_BLAME_CACHE_LIMIT) {
    cache.delete(cache.keys().next().value!);
  }
}

interface VisibleBlameItem {
  kind: 'line';
  line: BlameLine;
  top: number;
  height: number;
}
interface VisibleBlameFold {
  kind: 'fold';
  id: string;
  count: number;
  top: number;
  height: number;
}
type VisibleBlameEntry = VisibleBlameItem | VisibleBlameFold;

function sameVisibleBlameEntries(a: VisibleBlameEntry[], b: VisibleBlameEntry[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (left.kind !== right.kind || left.top !== right.top || left.height !== right.height) {
      return false;
    }
    if (left.kind === 'fold' && right.kind === 'fold') {
      if (left.id !== right.id || left.count !== right.count) return false;
    } else if (left.kind === 'line' && right.kind === 'line') {
      if (left.line !== right.line) return false;
    }
  }
  return true;
}

function formatDateShort(timestamp: number): string {
  if (!timestamp) return '';
  const cached = shortDateCache.get(timestamp);
  if (cached !== undefined) return cached;
  const d = new Date(timestamp * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  const formatted = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  if (shortDateCache.size > 500) shortDateCache.clear();
  shortDateCache.set(timestamp, formatted);
  return formatted;
}

function parseHunkDisplayInfo(hunk?: DiffHunk) {
  if (!hunk) return { rangeText: '', scopeText: '', isSingle: false };

  const rawHeader = hunk.header || '';
  const start = hunk.newLines > 0 ? hunk.newStart : hunk.oldStart;
  const count = hunk.newLines > 0 ? hunk.newLines : hunk.oldLines;
  const end = start + Math.max(1, count) - 1;
  const isSingle = count <= 1;
  const rangeText = isSingle ? `${start}` : `${start}–${end}`;

  let scopeText = '';
  const secondAt = rawHeader.indexOf('@@', 2);
  if (secondAt !== -1) {
    scopeText = rawHeader.substring(secondAt + 2).trim();
  }

  return { rangeText, scopeText, isSingle };
}

export interface ConflictBlock {
  index: number;
  startLine: number;
  sepLine: number;
  endLine: number;
  oursLabel: string;
  theirsLabel: string;
  oursLines: string[];
  theirsLines: string[];
}

export function parseConflictBlocks(content: string | null | undefined): ConflictBlock[] {
  if (!content) return [];
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ConflictBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    if (lines[i].startsWith('<<<<<<<')) {
      const startIdx = i;
      const oursLabel = lines[i].slice(7).trim() || 'HEAD';
      let baseIdx: number | null = null;
      let sepIdx: number | null = null;
      let endIdx: number | null = null;
      let j = i + 1;

      while (j < lines.length) {
        if (lines[j].startsWith('|||||||') && baseIdx === null && sepIdx === null) {
          baseIdx = j;
        } else if (lines[j].startsWith('=======') && sepIdx === null) {
          sepIdx = j;
        } else if (lines[j].startsWith('>>>>>>>') && sepIdx !== null) {
          endIdx = j;
          break;
        }
        j++;
      }

      if (sepIdx !== null && endIdx !== null) {
        const oursEnd = baseIdx ?? sepIdx;
        const theirsLabel = lines[endIdx].slice(7).trim() || 'Incoming';
        blocks.push({
          index: blocks.length,
          startLine: startIdx + 1,
          sepLine: sepIdx + 1,
          endLine: endIdx + 1,
          oursLabel,
          theirsLabel,
          oursLines: lines.slice(startIdx + 1, oursEnd),
          theirsLines: lines.slice(sepIdx + 1, endIdx),
        });
        i = endIdx + 1;
        continue;
      }
    }
    i++;
  }

  return blocks;
}

interface MonacoViewModelWithHiddenAreas {
  getHiddenAreas(): monaco.IRange[];
}

interface MonacoEditorWithViewModel extends monaco.editor.ICodeEditor {
  _getViewModel?(): MonacoViewModelWithHiddenAreas | null;
}

interface DiffViewModelWithUnchangedRegions extends monaco.editor.IDiffEditorViewModel {
  unchangedRegions?: { get(): unknown[] };
}

function hiddenAreaCount(codeEditor: monaco.editor.ICodeEditor): number {
  return (codeEditor as MonacoEditorWithViewModel)._getViewModel?.()?.getHiddenAreas()?.length ?? 0;
}

export function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  if (el.closest?.('.monaco-editor') && !el.closest?.('.find-widget')) {
    return false;
  }
  const tagName = el.tagName?.toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return true;
  }
  return el.getAttribute?.('contenteditable') === 'true';
}

export const DiffPanel = memo(function DiffPanel() {
  const { t } = useI18n();
  const [wrap, setWrap] = usePreference('diff-wrap');
  const [ignoreTrim, setIgnoreTrim] = usePreference('diff-ignore-trim');
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const models = useRef<{ original: monaco.editor.ITextModel; modified: monaco.editor.ITextModel } | null>(null);
  const modelSource = useRef<{ sessionId: string | undefined; version: string; kind: string; fileId: string | undefined } | null>(null);
  const [diffPreparing, setDiffPreparing] = useState(false);
  const session = useAppStore((s) => s.session);
  const snapshotRevision = useAppStore((s) => s.snapshot?.revision ?? 0);
  const requestedPreview = useAppStore((s) => s.preview);
  const requestedFile = useAppStore((s) => s.selectedFile);
  const [editorReadyNeeded, setEditorReadyNeeded] = useState(() => Boolean(requestedFile || requestedPreview));
  useLayoutEffect(() => {
    if ((requestedFile || requestedPreview) && !editorReadyNeeded) {
      setEditorReadyNeeded(true);
    }
  }, [requestedFile, requestedPreview, editorReadyNeeded]);
  const [displayed, setDisplayed] = useState<{ file: typeof requestedFile; preview: typeof requestedPreview; sessionId: string | undefined } | null>(null);
  const currentDisplay = displayed?.sessionId === session?.sessionId ? displayed : null;
  const preview = currentDisplay?.preview ?? null;
  const selectedFile = currentDisplay?.file ?? requestedFile;
  const openFileHistory = useAppStore((s) => s.openFileHistory);
  const context = useAppStore((s) => s.context);
  const runOperation = useAppStore((s) => s.runOperation);
  const resolveConflict = useAppStore((s) => s.resolveConflict);
  const selectCommit = useAppStore((s) => s.selectCommit);
  const diffMode = useAppStore((s) => s.diffMode);
  const setDiffMode = useAppStore((s) => s.setDiffMode);
  const compactDiff = useAppStore((s) => s.compactDiff);
  const setCompactDiff = useAppStore((s) => s.setCompactDiff);
  const expandedDiff = useAppStore((s) => s.expandedDiff);
  const setExpandedDiff = useAppStore((s) => s.setExpandedDiff);
  const blameOpen = useAppStore((s) => s.blameOpen);
  const setBlameOpen = useAppStore((s) => s.setBlameOpen);

  const [blameLines, setBlameLines] = useState<BlameLine[]>([]);
  const [visibleBlameItems, setVisibleBlameItems] = useState<VisibleBlameEntry[]>([]);
  const [blameLoading, setBlameLoading] = useState(false);
  const blameScrollRef = useRef<HTMLDivElement>(null);

  // Allow exiting expanded/fullscreen diff mode using the Escape key
  useEffect(() => {
    if (!expandedDiff) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        setExpandedDiff(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [expandedDiff, setExpandedDiff]);

  const [currentHunkIndex, setCurrentHunkIndex] = useState(0);
  const [conflictSelection, setConflictSelection] = useState<{ fileId: string | undefined; index: number }>({
    fileId: undefined,
    index: 0,
  });
  const currentConflictIndex =
    conflictSelection.fileId === preview?.fileId ? conflictSelection.index : 0;
  const previewRef = useRef(preview);
  previewRef.current = preview;

  const conflictBlocks = useMemo(
    () => (preview?.kind === 'conflict' ? parseConflictBlocks(preview.modified) : []),
    [preview?.kind, preview?.modified]
  );
  const conflictBlocksRef = useRef<ConflictBlock[]>(conflictBlocks);
  conflictBlocksRef.current = conflictBlocks;
  const safeConflictIndex =
    conflictBlocks.length > 0 ? Math.min(currentConflictIndex, conflictBlocks.length - 1) : 0;
  const activeConflict = conflictBlocks[safeConflictIndex] ?? null;

  const jumpToConflict = useCallback((index: number) => {
    const blocks = conflictBlocksRef.current;
    if (!blocks || !blocks[index]) return;
    setConflictSelection({ fileId: previewRef.current?.fileId, index });
    const block = blocks[index];
    const modEditor = editor.current?.getModifiedEditor?.();
    if (modEditor) {
      modEditor.revealLineInCenter?.(block.startLine);
      modEditor.setPosition?.({ lineNumber: block.startLine, column: 1 });
      modEditor.focus?.();
    }
  }, []);

  const handlePrevConflict = useCallback(() => {
    if (safeConflictIndex > 0) {
      jumpToConflict(safeConflictIndex - 1);
    }
  }, [safeConflictIndex, jumpToConflict]);

  const handleNextConflict = useCallback(() => {
    const blocks = conflictBlocksRef.current;
    if (blocks && safeConflictIndex < blocks.length - 1) {
      jumpToConflict(safeConflictIndex + 1);
    }
  }, [safeConflictIndex, jumpToConflict]);

  const jumpToHunk = useCallback((index: number) => {
    const hunks = previewRef.current?.hunks;
    if (!hunks || !hunks[index]) return;
    setCurrentHunkIndex(index);
    const hunk = hunks[index];
    const line = hunk.newStart || hunk.oldStart || 1;
    const modEditor = editor.current?.getModifiedEditor();
    if (modEditor) {
      modEditor.revealLineInCenter(line);
      modEditor.setPosition({ lineNumber: line, column: 1 });
      modEditor.focus();
    }
  }, []);

  const handlePrevHunk = useCallback(() => {
    if (currentHunkIndex > 0) {
      jumpToHunk(currentHunkIndex - 1);
    }
  }, [currentHunkIndex, jumpToHunk]);

  const handleNextHunk = useCallback(() => {
    const hunks = previewRef.current?.hunks;
    if (hunks && currentHunkIndex < hunks.length - 1) {
      jumpToHunk(currentHunkIndex + 1);
    }
  }, [currentHunkIndex, jumpToHunk]);

  const handleStageCurrentHunk = useCallback(async () => {
    const hunks = previewRef.current?.hunks;
    if (!hunks || !hunks[currentHunkIndex]) return;
    await runOperation('stageHunk', [], hunks[currentHunkIndex].patch);
  }, [currentHunkIndex, runOperation]);

  const handleUnstageCurrentHunk = useCallback(async () => {
    const hunks = previewRef.current?.hunks;
    if (!hunks || !hunks[currentHunkIndex]) return;
    await runOperation('unstageHunk', [], hunks[currentHunkIndex].patch);
  }, [currentHunkIndex, runOperation]);

  const handleDiscardCurrentHunk = useCallback(async () => {
    const hunks = previewRef.current?.hunks;
    if (!hunks || !hunks[currentHunkIndex]) return;
    await runOperation('discardHunk', [], hunks[currentHunkIndex].patch);
  }, [currentHunkIndex, runOperation]);

  // Tig / Vim-style keyboard navigation for scrolling the diff document and jumping between hunks
  useEffect(() => {
    const handleDiffKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || host.current?.closest('[inert]')) return;
      if (isEditableElement(document.activeElement)) return;
      if (document.querySelector('.modal-backdrop')) return;

      // Ctrl+Alt+S / Ctrl+Alt+U for staging/unstaging current hunk
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey) {
        const lower = e.key.toLowerCase();
        if (lower === 's' && selectedFile?.area === 'unstaged') {
          e.preventDefault();
          void handleStageCurrentHunk();
          return;
        }
        if (lower === 'u' && selectedFile?.area === 'staged') {
          e.preventDefault();
          void handleUnstageCurrentHunk();
          return;
        }
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!selectedFile) return;

      const modEditor = editor.current?.getModifiedEditor?.() as
        | (monaco.editor.ICodeEditor & {
            getScrollHeight?: () => number;
            setScrollTop?: (top: number) => void;
          })
        | undefined;

      const scrollBy = (deltaY: number) => {
        if (!modEditor) return;
        const currentTop = modEditor.getScrollTop?.() ?? 0;
        modEditor.setScrollTop?.(Math.max(0, currentTop + deltaY));
      };

      const halfPage = Math.max(160, Math.floor((host.current?.clientHeight || 520) / 2));

      switch (e.key) {
        case 'j': {
          e.preventDefault();
          scrollBy(60);
          break;
        }
        case 'k': {
          e.preventDefault();
          scrollBy(-60);
          break;
        }
        case 'J':
        case 'd':
        case 'PageDown': {
          e.preventDefault();
          scrollBy(halfPage);
          break;
        }
        case 'K':
        case 'u':
        case 'PageUp': {
          e.preventDefault();
          scrollBy(-halfPage);
          break;
        }
        case 'g': {
          e.preventDefault();
          modEditor?.setScrollTop?.(0);
          break;
        }
        case 'G': {
          e.preventDefault();
          if (modEditor) {
            const scrollHeight =
              modEditor.getScrollHeight?.() ??
              (modEditor.getModel?.()?.getLineCount?.() ?? 1000) * 20;
            modEditor.setScrollTop?.(Math.max(0, scrollHeight));
          }
          break;
        }
        case 'n':
        case ']': {
          const conflicts = conflictBlocksRef.current;
          const hunks = previewRef.current?.hunks;
          if (conflicts && conflicts.length > 0) {
            e.preventDefault();
            handleNextConflict();
          } else if (hunks && hunks.length > 0) {
            e.preventDefault();
            handleNextHunk();
          } else {
            const changes = editor.current?.getLineChanges?.();
            if (changes && changes.length > 0 && modEditor) {
              e.preventDefault();
              const nextIdx = Math.min(changes.length - 1, currentHunkIndex + 1);
              setCurrentHunkIndex(nextIdx);
              const line =
                changes[nextIdx].modifiedStartLineNumber ||
                changes[nextIdx].originalStartLineNumber ||
                1;
              modEditor.revealLineInCenter?.(line);
            }
          }
          break;
        }
        case 'p':
        case '[': {
          const conflicts = conflictBlocksRef.current;
          const hunks = previewRef.current?.hunks;
          if (conflicts && conflicts.length > 0) {
            e.preventDefault();
            handlePrevConflict();
          } else if (hunks && hunks.length > 0) {
            e.preventDefault();
            handlePrevHunk();
          } else {
            const changes = editor.current?.getLineChanges?.();
            if (changes && changes.length > 0 && modEditor) {
              e.preventDefault();
              const prevIdx = Math.max(0, currentHunkIndex - 1);
              setCurrentHunkIndex(prevIdx);
              const line =
                changes[prevIdx].modifiedStartLineNumber ||
                changes[prevIdx].originalStartLineNumber ||
                1;
              modEditor.revealLineInCenter?.(line);
            }
          }
          break;
        }
        case 'b': {
          e.preventDefault();
          setBlameOpen(!blameOpen);
          break;
        }
        case 'c': {
          const isRepo =
            selectedFile.area === 'repo' || Boolean(selectedFile.id?.startsWith('repo:'));
          if (!isRepo) {
            e.preventDefault();
            setCompactDiff(!compactDiff);
          }
          break;
        }
        case 'v': {
          const isRepo =
            selectedFile.area === 'repo' || Boolean(selectedFile.id?.startsWith('repo:'));
          if (!isRepo) {
            e.preventDefault();
            setDiffMode(diffMode === 'unified' ? 'split' : 'unified');
          }
          break;
        }
        case 'f':
        case 'z': {
          e.preventDefault();
          setExpandedDiff((prev) => !prev);
          break;
        }
      }
    };

    window.addEventListener('keydown', handleDiffKeyDown);
    return () => window.removeEventListener('keydown', handleDiffKeyDown);
  }, [
    selectedFile,
    currentHunkIndex,
    blameOpen,
    compactDiff,
    diffMode,
    handleNextConflict,
    handlePrevConflict,
    handleNextHunk,
    handlePrevHunk,
    handleStageCurrentHunk,
    handleUnstageCurrentHunk,
    setBlameOpen,
    setCompactDiff,
    setDiffMode,
    setExpandedDiff,
  ]);

  useEffect(() => {
    setCurrentHunkIndex(0);
  }, [preview?.fileId]);

  useEffect(() => {
    setCurrentHunkIndex(0);
  }, [preview?.version]);

  useLayoutEffect(() => {
    if (!editorReadyNeeded || !host.current) return;
    const diffEditor = monaco.editor.createDiffEditor(host.current, {
      automaticLayout: true,
      contextmenu: false,
      renderSideBySide: diffMode === 'split',
      useInlineViewWhenSpaceIsLimited: false,
      minimap: { enabled: false },
      smoothScrolling: false,
      scrollBeyondLastLine: false,
      readOnly: true,
      originalEditable: false,
      renderOverviewRuler: false,
      renderIndicators: true,
      diffAlgorithm: 'advanced',
      maxComputationTime: 1000,
      ignoreTrimWhitespace: ignoreTrim,
      renderMarginRevertIcon: false,
      lineNumbers: 'on',
      lineHeight: 20,
      fontSize: 14,
      fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', monospace",
      wordWrap: wrap ? 'on' : 'off',
      diffWordWrap: wrap ? 'on' : 'off',
      padding: { top: 8 },
      hideUnchangedRegions: {
        enabled: compactDiff,
        minimumLineCount: 3,
        contextLineCount: 3,
      },
      scrollbar: {
        vertical: 'visible',
        horizontal: 'auto',
        verticalScrollbarSize: 10,
        horizontalScrollbarSize: 10,
        verticalSliderSize: 10,
        horizontalSliderSize: 10,
        useShadows: false,
      },
    });
    editor.current = diffEditor;

    const modEditor = diffEditor.getModifiedEditor?.();
    const cursorSub = modEditor?.onDidChangeCursorPosition?.((e) => {
      const line = e.position.lineNumber;
      const conflicts = conflictBlocksRef.current;
      if (conflicts && conflicts.length > 0) {
        const cIdx = conflicts.findIndex((c) => line >= c.startLine && line <= c.endLine);
        if (cIdx !== -1) {
          setConflictSelection({ fileId: previewRef.current?.fileId, index: cIdx });
        }
      }
      const hunks = previewRef.current?.hunks;
      if (!hunks || hunks.length === 0) return;
      const idx = hunks.findIndex(
        (h) => line >= h.newStart && line <= h.newStart + Math.max(1, h.newLines) - 1
      );
      if (idx !== -1) {
        setCurrentHunkIndex(idx);
      }
    });

    try {
      applyMonacoTheme(getThemeById(getActiveThemeId()));
    } catch {}
    return () => {
      cursorSub?.dispose?.();
      diffEditor.dispose();
      editor.current = null;
      models.current?.original.dispose();
      models.current?.modified.dispose();
      models.current = null;
      modelSource.current = null;
    };
  }, [editorReadyNeeded]);

  useEffect(() => {
    editor.current?.updateOptions({
      renderSideBySide: diffMode === 'split',
      // Monaco forces this override off on the hidden original in unified mode.
      wordWrapOverride2: 'inherit',
      wordWrap: wrap ? 'on' : 'off',
      diffWordWrap: wrap ? 'on' : 'off',
      ignoreTrimWhitespace: ignoreTrim,
    });
  }, [diffMode, wrap, ignoreTrim]);

  useFoldLabels(host, editorReadyNeeded);

  useLayoutEffect(() => {
    const isRepo = selectedFile?.area === 'repo' || Boolean(selectedFile?.id.startsWith('repo:'));
    const compactEnabled = compactDiff && !isRepo;
    editor.current?.updateOptions({
      hideUnchangedRegions: {
        enabled: compactEnabled,
        minimumLineCount: 3,
        contextLineCount: 3,
      },
    });
    if (!compactEnabled) {
      if (host.current) host.current.style.visibility = '';
      setDiffPreparing(false);
    }
  }, [compactDiff, selectedFile?.area, selectedFile?.id]);

  useEffect(() => {
    const hunk = preview?.hunks?.[currentHunkIndex];
    const activeConflictBlock = preview?.kind === 'conflict' ? activeConflict : null;
    const rangeStart = activeConflictBlock ? activeConflictBlock.startLine : hunk?.newStart;
    const rangeLines = activeConflictBlock
      ? activeConflictBlock.endLine - activeConflictBlock.startLine + 1
      : hunk?.newLines;
    const diffEditor = editor.current;
    const panel = host.current;
    const modified = diffEditor?.getModifiedEditor();
    if (rangeStart === undefined || rangeLines === undefined || !panel || !diffEditor || !modified) return;

    const highlight = document.createElement('div');
    highlight.className = 'diff-hunk-highlight';
    highlight.setAttribute('aria-hidden', 'true');
    panel.appendChild(highlight);

    const update = () => {
      const editorNode = modified.getDomNode?.();
      if (!editorNode || !modified.getModel?.()) {
        highlight.style.display = 'none';
        return;
      }
      const panelRect = panel.getBoundingClientRect();
      const editorRect = editorNode.getBoundingClientRect();
      const startLine = Math.max(1, rangeStart);
      const endLine = Math.max(startLine, rangeStart + Math.max(1, rangeLines) - 1);
      const editorTop = editorRect.top - panelRect.top - (modified.getScrollTop?.() ?? 0);
      const top = editorTop + (modified.getTopForLineNumber?.(startLine) ?? 0);
      const bottom = editorTop + (modified.getBottomForLineNumber?.(endLine) ?? 0);
      const visibleTop = Math.max(0, top);
      const visibleBottom = Math.min(panelRect.height, bottom);
      const isVisible = visibleBottom > visibleTop;
      highlight.style.display = isVisible ? '' : 'none';
      highlight.style.left = `${diffMode === 'split' ? editorRect.left - panelRect.left : 0}px`;
      highlight.style.top = `${visibleTop}px`;
      highlight.style.height = `${Math.max(0, visibleBottom - visibleTop)}px`;
      highlight.classList.toggle('has-start', top >= 0);
      highlight.classList.toggle('has-end', bottom <= panelRect.height);
    };

    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        update();
      });
    };
    const subscriptions = [
      modified.onDidScrollChange?.(scheduleUpdate),
      modified.onDidLayoutChange?.(scheduleUpdate),
      modified.onDidChangeHiddenAreas?.(scheduleUpdate),
      modified.onDidChangeModel?.(scheduleUpdate),
      diffEditor.onDidUpdateDiff?.(scheduleUpdate),
    ].filter((s): s is monaco.IDisposable => Boolean(s));
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleUpdate) : null;
    resizeObserver?.observe(panel);
    scheduleUpdate();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      subscriptions.forEach((subscription) => subscription.dispose());
      resizeObserver?.disconnect();
      highlight.remove();
    };
  }, [preview?.hunks, preview?.version, preview?.kind, currentHunkIndex, activeConflict, diffMode]);

  const blameCommitOid = context?.kind === 'commit' ? context.oid : undefined;

  useEffect(() => {
    if (!blameOpen || !selectedFile || !session) {
      setBlameLines((prev) => (prev.length === 0 ? prev : []));
      setBlameLoading(false);
      return;
    }

    const cacheKey = `${blameCommitOid ?? `wt:${snapshotRevision}`}\0${selectedFile.pathDisplay}`;
    const cached = readCachedBlame(session, cacheKey);
    if (cached) {
      setBlameLines(cached);
      setBlameLoading(false);
      return;
    }

    let active = true;
    setBlameLoading(true);

    const reqId = Date.now();
    getBridge()
      .getBlame(session.sessionId, reqId, selectedFile.pathDisplay, blameCommitOid)
      .then((res) => {
        writeCachedBlame(session, cacheKey, res.lines);
        if (!active) return;
        setBlameLines(res.lines);
        setBlameLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setBlameLines([]);
        setBlameLoading(false);
      });

    return () => {
      active = false;
    };
  }, [blameOpen, selectedFile?.pathDisplay, blameCommitOid, snapshotRevision, session]);

  const updateVisibleBlame = useCallback(() => {
    const diffEditor = editor.current;
    if (!diffEditor || !blameOpen || blameLines.length === 0) {
      setVisibleBlameItems((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const modEditor = diffEditor.getModifiedEditor?.();
    if (!modEditor) return;

    if (!modEditor.getVisibleRanges) {
      const fallbackItems: VisibleBlameEntry[] = blameLines.map((line, idx) => ({
        kind: 'line',
        line,
        top: idx * 20,
        height: 20,
      }));
      setVisibleBlameItems((prev) => (sameVisibleBlameEntries(prev, fallbackItems) ? prev : fallbackItems));
      return;
    }

    const visibleRanges = modEditor.getVisibleRanges();
    if (!visibleRanges || visibleRanges.length === 0) {
      setVisibleBlameItems((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const scrollTop = modEditor.getScrollTop?.() ?? 0;
    const lineHeight =
      (monaco.editor?.EditorOption?.lineHeight !== undefined && modEditor.getOption
        ? modEditor.getOption(monaco.editor.EditorOption.lineHeight)
        : 20) || 20;
    const items: VisibleBlameEntry[] = [];

    const sortedRanges = [...visibleRanges].sort((a, b) => a.startLineNumber - b.startLineNumber);

    let prevEndLine = 0;
    for (const range of sortedRanges) {
      // Check for hidden lines preceding this range
      if (prevEndLine > 0 && range.startLineNumber > prevEndLine + 1) {
        const hiddenCount = range.startLineNumber - prevEndLine - 1;
        const foldTop = modEditor.getTopForLineNumber(prevEndLine, false) + lineHeight - scrollTop;
        const foldBottom = modEditor.getTopForLineNumber(range.startLineNumber, false) - scrollTop;
        const foldHeight = foldBottom - foldTop;
        if (foldHeight > 0) {
          items.push({
            kind: 'fold',
            id: `fold-${prevEndLine}-${range.startLineNumber}`,
            count: hiddenCount,
            top: foldTop,
            height: foldHeight,
          });
        }
      } else if (prevEndLine === 0 && range.startLineNumber > 1) {
        // Hidden lines at the top of the file
        const hiddenCount = range.startLineNumber - 1;
        const foldBottom = modEditor.getTopForLineNumber(range.startLineNumber, false) - scrollTop;
        if (foldBottom > 0) {
          items.push({
            kind: 'fold',
            id: `fold-start-${range.startLineNumber}`,
            count: hiddenCount,
            top: 0,
            height: foldBottom,
          });
        }
      }

      for (let lineNum = range.startLineNumber; lineNum <= range.endLineNumber; lineNum++) {
        const lineData = blameLines[lineNum - 1];
        if (!lineData) continue;
        const topContent = modEditor.getTopForLineNumber(lineNum, false);
        const screenY = topContent - scrollTop;

        items.push({
          kind: 'line',
          line: lineData,
          top: screenY,
          height: lineHeight,
        });
      }

      prevEndLine = range.endLineNumber;
    }

    setVisibleBlameItems((prev) => (sameVisibleBlameEntries(prev, items) ? prev : items));
  }, [blameOpen, blameLines]);

  useEffect(() => {
    const diffEditor = editor.current;
    if (!diffEditor || !blameOpen) return;
    const modEditor = diffEditor.getModifiedEditor?.();
    if (!modEditor) return;

    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        updateVisibleBlame();
      });
    };

    scheduleUpdate();
    const t1 = setTimeout(scheduleUpdate, 50);
    const t2 = setTimeout(scheduleUpdate, 150);

    const subs = [
      modEditor.onDidScrollChange?.(scheduleUpdate),
      modEditor.onDidLayoutChange?.(scheduleUpdate),
      (modEditor as unknown as { onDidChangeHiddenAreas?: (cb: () => void) => { dispose: () => void } }).onDidChangeHiddenAreas?.(scheduleUpdate),
      (diffEditor as unknown as { onDidUpdateDiff?: (cb: () => void) => { dispose: () => void } }).onDidUpdateDiff?.(scheduleUpdate),
      (diffEditor as unknown as { onDidChangeModel?: (cb: () => void) => { dispose: () => void } }).onDidChangeModel?.(scheduleUpdate),
    ].filter(Boolean);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      if (frame !== null) cancelAnimationFrame(frame);
      subs.forEach((s) => s?.dispose?.());
    };
  }, [blameOpen, updateVisibleBlame, preview?.fileId, preview?.version]);

  useLayoutEffect(() => {
    const target = editor.current;
    let disposed = false;
    let viewModelAttached = false;
    let modelsAttached = false;
    const compactSubscriptions: monaco.IDisposable[] = [];
    if (!target) return;
    if (!requestedFile) {
      target.setModel(null);
      models.current?.original.dispose();
      models.current?.modified.dispose();
      models.current = null;
      modelSource.current = null;
      setDisplayed(null);
      if (host.current) host.current.style.visibility = '';
      setDiffPreparing(false);
      return;
    }
    if (!requestedPreview || requestedPreview.fileId !== requestedFile.id) return;
    if (requestedPreview.kind !== 'text' && requestedPreview.kind !== 'conflict') {
      target.setModel(null);
      models.current?.original.dispose();
      models.current?.modified.dispose();
      models.current = null;
      modelSource.current = null;
      setDisplayed({ file: requestedFile, preview: requestedPreview, sessionId: session?.sessionId });
      if (host.current) host.current.style.visibility = '';
      setDiffPreparing(false);
      return;
    }
    const isRepoFile = requestedFile?.area === 'repo' || Boolean(requestedFile?.id.startsWith('repo:'));
    const shouldCompact = compactDiff && !isRepoFile;
    // Keep the current file visible while the next diff is calculated. The
    // compact model is attached only after its unchanged regions are ready.
    setDiffPreparing(shouldCompact && !currentDisplay);
    if (shouldCompact && !currentDisplay && host.current) host.current.style.visibility = 'hidden';
    const source = modelSource.current;
    const reuseModels = !!models.current && !!source && source.sessionId === session?.sessionId &&
      source.version === requestedPreview.version && source.kind === requestedPreview.kind && source.fileId === requestedFile.id;
    const language = languageForPath(requestedFile.pathDisplay);
    const nextModels = reuseModels ? models.current! : {
      original: monaco.editor.createModel(requestedPreview.original, language),
      modified: monaco.editor.createModel(requestedPreview.modified, language),
    };
    const { original, modified } = nextModels;
    const attachModels = (model: monaco.editor.IDiffEditorModel | monaco.editor.IDiffEditorViewModel) => {
      const old = models.current;
      target.updateOptions(diffGutterOptions(nextModels));
      target.setModel(model);
      modelsAttached = true;
      models.current = nextModels;
      modelSource.current = { sessionId: session?.sessionId, version: requestedPreview.version, kind: requestedPreview.kind, fileId: requestedFile.id };
      if (old !== nextModels) {
        old?.original.dispose();
        old?.modified.dispose();
      }
    };
    const viewModel = shouldCompact
      ? target.createViewModel({ original, modified }) as DiffViewModelWithUnchangedRegions
      : null;
    if (!shouldCompact) {
      attachModels({ original, modified });
      target.getOriginalEditor().render(true);
      target.getModifiedEditor().render(true);
      if (host.current) host.current.style.visibility = '';
      setDisplayed({ file: requestedFile, preview: requestedPreview, sessionId: session?.sessionId });
      setDiffPreparing(false);
    } else {
      void viewModel!.waitForDiff().then(() => {
        if (disposed) return;
        const originalEditor = target.getOriginalEditor();
        const modifiedEditor = target.getModifiedEditor();
        const expectedHiddenAreas = viewModel!.unchangedRegions?.get().length ?? 0;

        let revealed = false;
        const revealWhenFolded = () => {
          if (disposed || revealed) return;
          const changes = target.getLineChanges();
          if (changes === null) return;
          if (expectedHiddenAreas > 0 && (
            hiddenAreaCount(originalEditor) < expectedHiddenAreas ||
            hiddenAreaCount(modifiedEditor) < expectedHiddenAreas
          )) return;

          revealed = true;
          const firstChange = changes[0];
          const firstHunk = requestedPreview.hunks?.[0];
          const line = Math.max(1, Math.min(modified.getLineCount(),
            firstChange?.modifiedStartLineNumber ?? firstHunk?.newStart ?? firstHunk?.oldStart ?? 1));
          if (firstChange || firstHunk) modifiedEditor.revealLineInCenter(line);
          originalEditor.render(true);
          modifiedEditor.render(true);
          if (host.current) host.current.style.visibility = '';
          setDisplayed({ file: requestedFile, preview: requestedPreview, sessionId: session?.sessionId });
          setDiffPreparing(false);
          compactSubscriptions.splice(0).forEach((subscription) => subscription.dispose());
        };

        compactSubscriptions.push(
          originalEditor.onDidChangeHiddenAreas(revealWhenFolded),
          modifiedEditor.onDidChangeHiddenAreas(revealWhenFolded),
          target.onDidUpdateDiff(revealWhenFolded),
        );
        attachModels(viewModel!);
        viewModelAttached = true;
        revealWhenFolded();
        if (!revealed && host.current) host.current.style.visibility = 'hidden';
      }).catch(() => {
        if (disposed) return;
        if (host.current) host.current.style.visibility = '';
        setDiffPreparing(false);
      });
    }
    return () => {
      disposed = true;
      compactSubscriptions.splice(0).forEach((subscription) => subscription.dispose());
      if (viewModel && !viewModelAttached) viewModel.dispose?.();
      if (!modelsAttached && !reuseModels) {
        nextModels.original.dispose();
        nextModels.modified.dispose();
      }
    };
  }, [editorReadyNeeded, session?.sessionId, requestedPreview?.version, requestedPreview?.kind, requestedFile?.id, requestedFile?.area, compactDiff]);

  const label = selectedFile
    ? selectedFile.oldPathDisplay
      ? `${selectedFile.oldPathDisplay} → ${selectedFile.pathDisplay}`
      : selectedFile.pathDisplay
    : t('diff.selectFile');
  const isConflict = preview?.kind === 'conflict';
  const unavailable = preview && preview.kind !== 'text' && !isConflict;
  const isRepoFile = selectedFile?.area === 'repo' || Boolean(selectedFile?.id?.startsWith('repo:'));
  const editorPreview = preview ?? requestedPreview;
  const loadingFile = Boolean(
    selectedFile && (!preview || (diffPreparing && (preview.kind === 'text' || isConflict)))
  );

  return (
    <>
    {!selectedFile && !preview && <EmptyDiff />}
    <section className="diff-panel" aria-label="Diff" hidden={!selectedFile && !preview}>
      <header className="panel-header diff-header">
        <span className="path-label" tabIndex={0} title={label}>
          <bdo dir="ltr">{label.slice(0, label.lastIndexOf('/') + 1)}<strong>{label.slice(label.lastIndexOf('/') + 1)}</strong></bdo>
        </span>
        {selectedFile && !selectedFile.isBinary && (selectedFile.insertions != null || selectedFile.deletions != null) &&
          <span className="diff-stats">
            <span>+{selectedFile.insertions ?? 0}</span>
            <span>−{selectedFile.deletions ?? 0}</span>
          </span>}
        {selectedFile && <button type="button" className="diff-file-history-button"
          onClick={() => openFileHistory(selectedFile.pathDisplay)} title={t('fileHistory.title')} aria-label={t('fileHistory.button')}>
          <History size={14} /><span>{t('fileHistory.button')}</span>
        </button>}
        {selectedFile && <button type="button" className="diff-file-history-button"
          onClick={() => void runOperation('openEditor', [], selectedFile.pathDisplay)} title={t('fileMenu.openEditor')} aria-label={t('files.openEditor')}>
          <Code2 size={14} /><span>{t('files.openEditor')}</span>
        </button>}
        <div className="mode-switch" role="group" aria-label="Diff">
          {context.kind !== 'local' && !isRepoFile && preview?.kind === 'text' && (
            <>
              <button title={t('diff.prevHunk') + ' (P)'} onClick={() => editor.current?.goToDiff('previous')}><ChevronUp size={15} /></button>
              <button title={t('diff.nextHunk') + ' (N)'} onClick={() => editor.current?.goToDiff('next')}><ChevronDown size={15} /></button>
            </>
          )}
          <div className="diff-toolbar-separator" />
          <button title={t('diff.wrap')} aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText size={15} /></button>
          {!isRepoFile && (
            <button title={t('diff.ignoreTrim')} aria-pressed={ignoreTrim} onClick={() => setIgnoreTrim(!ignoreTrim)}><Pilcrow size={15} /></button>
          )}
          <button
            type="button"
            className={blameOpen ? 'active' : ''}
            onClick={() => setBlameOpen(!blameOpen)}
            title={blameOpen ? t('diff.blameActive') : t('diff.toggleBlame')}
            aria-label={t('diff.toggleBlame')}
            aria-pressed={blameOpen}
          >
            <UserRound size={14} />
            <span>{t('diff.toggleBlame')}</span>
          </button>
          {!isRepoFile && (
            <>
              <button
                type="button"
                className={compactDiff ? 'active' : ''}
                onClick={() => setCompactDiff(!compactDiff)}
                title={compactDiff ? t('diff.compactDiffActive') : t('diff.compactDiffInactive')}
                aria-label={t('diff.onlyChanges')}
                aria-pressed={compactDiff}
              >
                <FoldVertical size={14} />
                <span>{t('diff.onlyChanges')}</span>
              </button>
              <div className="diff-toolbar-separator" />
              <button
                type="button"
                className={diffMode === 'unified' ? 'active' : ''}
                onClick={() => setDiffMode('unified')}
                title={t('diff.unified')}
                aria-label={t('diff.unified')}
                aria-pressed={diffMode === 'unified'}
              >
                <Rows3 size={14} />
                <span>{t('diff.unified')}</span>
              </button>
              <button
                type="button"
                className={diffMode === 'split' ? 'active' : ''}
                onClick={() => setDiffMode('split')}
                title={t('diff.split')}
                aria-label={t('diff.split')}
                aria-pressed={diffMode === 'split'}
              >
                <Columns2 size={14} />
                <span>{t('diff.split')}</span>
              </button>
            </>
          )}
          <div className="diff-toolbar-separator" />
          <button
            type="button"
            className={`diff-expand-btn ${expandedDiff ? 'active' : ''}`}
            onClick={() => setExpandedDiff(!expandedDiff)}
            title={expandedDiff ? t('diff.restoreDiff') : t('diff.expandDiff')}
            aria-label={expandedDiff ? t('diff.restoreDiff') : t('diff.expandDiff')}
            aria-pressed={expandedDiff}
          >
            {expandedDiff ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>
      {!isRepoFile && preview?.kind === 'text' && preview.original === preview.modified &&
        <div className="diff-identical" role="status">{t('diff.noDiff')}</div>}
      {context?.kind === 'local' && selectedFile?.area && preview?.hunks && preview.hunks.length > 0 && (
        <div className="diff-hunk-bar" role="toolbar" aria-label={t('diff.hunks')}>
          <div className="diff-hunk-info">
            <span className="hunk-badge">
              {t('diff.hunkBadge', {
                current: Math.min(currentHunkIndex + 1, preview.hunks.length),
                total: preview.hunks.length,
                defaultValue: t('diff.hunkCount', {
                  current: Math.min(currentHunkIndex + 1, preview.hunks.length),
                  total: preview.hunks.length,
                }),
              })}
            </span>
            {(() => {
              const currentHunk = preview.hunks[currentHunkIndex];
              const info = parseHunkDisplayInfo(currentHunk);
              const tooltip = info.scopeText
                ? `${t('diff.hunkLocationTooltip', { range: info.isSingle ? t('diff.hunkSingleLine', { line: info.rangeText }) : t('diff.hunkLines', { range: info.rangeText }) })} (${info.scopeText})`
                : t('diff.hunkLocationTooltip', { range: info.isSingle ? t('diff.hunkSingleLine', { line: info.rangeText }) : t('diff.hunkLines', { range: info.rangeText }) });
              return (
                <span className="hunk-lines" title={tooltip}>
                  <span className="hunk-range-pill">
                    {info.isSingle
                      ? t('diff.hunkSingleLine', { line: info.rangeText })
                      : t('diff.hunkLines', { range: info.rangeText })}
                  </span>
                  {info.scopeText && (
                    <span className="hunk-scope-pill" title={info.scopeText}>
                      <span className="hunk-scope-prefix">{t('diff.hunkScopePrefix')}:</span>
                      {info.scopeText}
                    </span>
                  )}
                </span>
              );
            })()}
          </div>
          <div className="diff-hunk-nav">
            <button
              type="button"
              className="hunk-nav-btn"
              disabled={currentHunkIndex <= 0}
              onClick={handlePrevHunk}
              title={t('diff.prevHunk')}
              aria-label={t('diff.prevHunk')}
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              className="hunk-nav-btn"
              disabled={currentHunkIndex >= preview.hunks.length - 1}
              onClick={handleNextHunk}
              title={t('diff.nextHunk')}
              aria-label={t('diff.nextHunk')}
            >
              <ChevronDown size={14} />
            </button>
          </div>
          <div className="diff-hunk-actions">
            {selectedFile.area === 'unstaged' ? (
              <>
                <button
                  type="button"
                  className="hunk-action-btn hunk-stage-btn"
                  onClick={handleStageCurrentHunk}
                  title={`${t('diff.stageHunk')} (Ctrl+Alt+S)`}
                >
                  <Plus size={13} />
                  <span>{t('diff.stageHunk')}</span>
                </button>
                <button
                  type="button"
                  className="hunk-action-btn hunk-discard-btn"
                  onClick={handleDiscardCurrentHunk}
                  title={t('diff.discardHunk')}
                >
                  <Undo2 size={13} />
                  <span>{t('diff.discardHunk')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="hunk-action-btn hunk-unstage-btn"
                onClick={handleUnstageCurrentHunk}
                title={`${t('diff.unstageHunk')} (Ctrl+Alt+U)`}
              >
                <Minus size={13} />
                <span>{t('diff.unstageHunk')}</span>
              </button>
            )}
          </div>
        </div>
      )}
      {isConflict && selectedFile && (
        <div className="diff-conflict-banner">
          <div className="diff-conflict-banner-title">
            <AlertTriangle size={15} className="diff-conflict-banner-icon" />
            <span>{t('conflicts.banner')}</span>
          </div>
          <div className="diff-conflict-banner-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void resolveConflict(selectedFile.pathDisplay, 'ours')}
              title={t('conflicts.acceptOurs')}
            >
              {t('conflicts.acceptOurs')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void resolveConflict(selectedFile.pathDisplay, 'theirs')}
              title={t('conflicts.acceptTheirs')}
            >
              {t('conflicts.acceptTheirs')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void resolveConflict(selectedFile.pathDisplay, 'both')}
              title={t('conflicts.acceptBoth')}
            >
              {t('conflicts.acceptBoth')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void resolveConflict(selectedFile.pathDisplay, 'mark_resolved')}
              title={t('conflicts.markResolved')}
            >
              {t('conflicts.markResolved')}
            </button>
          </div>
        </div>
      )}
      {isConflict && selectedFile && activeConflict && (
        <div className="diff-conflict-resolver" data-testid="diff-conflict-resolver">
          <div className="diff-conflict-resolver-header">
            <div className="diff-conflict-resolver-info">
              <span className="conflict-block-badge">
                {t('conflicts.blockBadge', {
                  current: safeConflictIndex + 1,
                  total: conflictBlocks.length,
                })}
              </span>
              <span className="hunk-range-pill">
                {t('diff.hunkLines', {
                  range: `${activeConflict.startLine}–${activeConflict.endLine}`,
                })}
              </span>
              <span className="conflict-choose-prompt">{t('conflicts.chooseSidePrompt')}</span>
            </div>
            <div className="diff-conflict-resolver-controls">
              {conflictBlocks.length > 1 && (
                <div className="diff-conflict-pills" role="tablist">
                  {conflictBlocks.map((block, idx) => (
                    <button
                      key={block.index}
                      type="button"
                      className={`diff-conflict-pill ${idx === safeConflictIndex ? 'active' : ''}`}
                      onClick={() => jumpToConflict(idx)}
                    >
                      #{idx + 1}
                    </button>
                  ))}
                </div>
              )}
              {conflictBlocks.length > 1 && (
                <div className="diff-hunk-nav">
                  <button
                    type="button"
                    className="hunk-nav-btn"
                    disabled={safeConflictIndex <= 0}
                    onClick={handlePrevConflict}
                    title={t('conflicts.prevConflict')}
                    aria-label={t('conflicts.prevConflict')}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="hunk-nav-btn"
                    disabled={safeConflictIndex >= conflictBlocks.length - 1}
                    onClick={handleNextConflict}
                    title={t('conflicts.nextConflict')}
                    aria-label={t('conflicts.nextConflict')}
                  >
                    <ChevronDown size={14} />
                  </button>
                </div>
              )}
              <button
                type="button"
                className="diff-conflict-both-btn"
                data-testid="conflict-block-both"
                onClick={() =>
                  void resolveConflict(selectedFile.pathDisplay, 'both', activeConflict.index)
                }
                title={t('conflicts.combineBothBlocks')}
              >
                {t('conflicts.combineBothBlocks')}
              </button>
            </div>
          </div>
          <div className="diff-conflict-cards">
            <button
              type="button"
              className="diff-conflict-card diff-conflict-card-ours"
              data-testid="conflict-card-ours"
              onClick={() =>
                void resolveConflict(selectedFile.pathDisplay, 'ours', activeConflict.index)
              }
            >
              <div className="diff-conflict-card-header">
                <div className="diff-conflict-card-side">
                  <span className="diff-conflict-side-badge ours">
                    {t('conflicts.currentSideLabel')}
                  </span>
                  <code className="diff-conflict-ref" title={activeConflict.oursLabel}>{activeConflict.oursLabel}</code>
                </div>
                <span className="diff-conflict-card-cta">
                  <Check size={12} />
                  <span>{t('conflicts.chooseOursBlock')}</span>
                </span>
              </div>
              <pre className="diff-conflict-card-code">
                {activeConflict.oursLines.length > 0
                  ? activeConflict.oursLines.join('\n')
                  : t('conflicts.emptySide')}
              </pre>
            </button>
            <button
              type="button"
              className="diff-conflict-card diff-conflict-card-theirs"
              data-testid="conflict-card-theirs"
              onClick={() =>
                void resolveConflict(selectedFile.pathDisplay, 'theirs', activeConflict.index)
              }
            >
              <div className="diff-conflict-card-header">
                <div className="diff-conflict-card-side">
                  <span className="diff-conflict-side-badge theirs">
                    {t('conflicts.incomingSideLabel')}
                  </span>
                  <code className="diff-conflict-ref" title={activeConflict.theirsLabel}>{activeConflict.theirsLabel}</code>
                </div>
                <span className="diff-conflict-card-cta">
                  <Check size={12} />
                  <span>{t('conflicts.chooseTheirsBlock')}</span>
                </span>
              </div>
              <pre className="diff-conflict-card-code">
                {activeConflict.theirsLines.length > 0
                  ? activeConflict.theirsLines.join('\n')
                  : t('conflicts.emptySide')}
              </pre>
            </button>
          </div>
        </div>
      )}
      <div className={`diff-body ${blameOpen && !unavailable ? 'has-blame' : ''}`}>
        {blameOpen && !unavailable && (
          <div
            className="diff-blame-column"
            ref={blameScrollRef}
            onWheel={(e) => {
              const mod = editor.current?.getModifiedEditor();
              if (mod) {
                mod.setScrollTop(mod.getScrollTop() + e.deltaY);
              }
            }}
          >
            {blameLoading ? (
              <div className="diff-blame-loading">
                <Clock size={13} className="spin" />
                <span>Carregando blame...</span>
              </div>
            ) : (
              visibleBlameItems.map((entry) => {
                if (entry.kind === 'fold') {
                  return (
                    <div
                      key={entry.id}
                      className="diff-blame-fold-row"
                      style={{
                        position: 'absolute',
                        top: `${entry.top}px`,
                        height: `${entry.height}px`,
                        left: 0,
                        right: 0,
                      }}
                      title={`${entry.count} linhas ocultas`}
                    >
                      <span className="diff-blame-fold-text">
                        <FoldVertical size={11} />
                        <span>{entry.count} ocultas</span>
                      </span>
                    </div>
                  );
                }

                const line = entry.line;
                const isUncommitted = !line.commitOid || line.commitOid.startsWith('00000000');
                return (
                  <div
                    key={line.lineNumber}
                    className={`diff-blame-row ${isUncommitted ? 'is-uncommitted' : ''}`}
                    style={{
                      position: 'absolute',
                      top: `${entry.top}px`,
                      height: `${entry.height}px`,
                      left: 0,
                      right: 0,
                    }}
                    onClick={() => {
                      if (!isUncommitted) {
                        void selectCommit(line.commitOid);
                      }
                    }}
                    title={
                      isUncommitted
                        ? t('diff.notCommitted')
                        : `${line.commitOid}\n${line.author} <${line.authorMail}>\n${formatFullDate(line.authorTimestamp)}\n\n${line.summary}`
                    }
                  >
                    <span className="diff-blame-line-num">{line.lineNumber}</span>
                    {isUncommitted ? (
                      <span className="diff-blame-uncommitted">{t('diff.notCommitted')}</span>
                    ) : (
                      <>
                        <code className="diff-blame-hash">{line.commitOid.slice(0, 7)}</code>
                        <span className="diff-blame-author" title={line.author}>
                          {line.author}
                        </span>
                        <span className="diff-blame-date">{formatDateShort(line.authorTimestamp)}</span>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {loadingFile && (
          <div className="empty-state diff-preparing" role="status" aria-label={t('diff.loadingFile')}>
            <Clock size={16} className="spin" />
          </div>
        )}
        {unavailable && (
          <div className="empty-state">
            <strong>
              {preview.kind === 'tooLarge'
                ? t('diff.tooLarge')
                : preview.kind === 'binary'
                ? t('diff.binary')
                : preview.kind === 'conflict'
                ? t('diff.conflict')
                : t('diff.unavailable')}
            </strong>
            <span>{preview.message ?? t('diff.noTextPreview')}</span>
          </div>
        )}
        <div ref={host} className="monaco-host" hidden={!editorPreview || (editorPreview.kind !== 'text' && editorPreview.kind !== 'conflict')} />
      </div>
    </section>
    </>
  );
});
