import { visibleGeometry, type RowGeometry } from './historyGeometry';
import { lazy, memo, Suspense, useContext, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { VirtualItem } from '@tanstack/react-virtual';
import { VirtualHistoryList, type HistoryListHandle } from './VirtualHistoryList';
import { Archive, Check, GitBranch, Cloud, Columns3, Maximize2, Minimize2, Copy, Search, Tag, X } from 'lucide-react';
import { useAppStore } from '../store/app';
import { useI18n } from '../i18n';
import type { GraphRow } from '../lib/types';
import { confirmDialog } from '../lib/bridge';
import { ContextMenu } from './ContextMenu';
import { RefPopover, type ParsedRef } from './RefPopover';
import { buildTree, flattenTree } from './FilesPanel';
import { ComfortableRows, usePreference } from '../lib/preferences';
import './Lists.css';

const CreateTagModal = lazy(() => import('./CreateTagModal').then((m) => ({ default: m.CreateTagModal })));
const NewBranchModal = lazy(() => import('./NewBranchModal').then((m) => ({ default: m.NewBranchModal })));
const ResetModal = lazy(() => import('./ResetModal').then((m) => ({ default: m.ResetModal })));

const ROW_HEIGHT = 28;
const NODE_Y = 14;
const LANE_GAP = 16;
const GRAPH_LEFT = 14;
const DEFAULT_GRAPH_WIDTH = 2 * GRAPH_LEFT + 4 * LANE_GAP;

function laneX(lane: number, maxLane: number, width: number) {
  const gap = Math.min(LANE_GAP, (width - 2 * GRAPH_LEFT) / Math.max(1, maxLane));
  return GRAPH_LEFT + lane * gap;
}

const LANE_COLORS = [
  '#78a9e6', '#5ec1a8', '#bf95e9', '#eba575', '#6ac3d8',
  '#de86b5', '#debf6f', '#9a9fe8', '#8fca80', '#ec8992',
];

function colourFor(lane: number) {
  return LANE_COLORS[lane % LANE_COLORS.length];
}

function shortHash(oid: string) {
  return oid.slice(0, 7);
}

const dateOnlyCache = new Map<number, string>();
const compactDateCache = new Map<number, string>();

export function formatDateOnly(timestamp: number): string {
  const cached = dateOnlyCache.get(timestamp);
  if (cached !== undefined) return cached;
  const d = new Date(timestamp * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  const formatted = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  if (dateOnlyCache.size > 1000) dateOnlyCache.clear();
  dateOnlyCache.set(timestamp, formatted);
  return formatted;
}

export function formatCompactDate(timestamp: number): string {
  const cached = compactDateCache.get(timestamp);
  if (cached !== undefined) return cached;
  const d = new Date(timestamp * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  const formatted = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (compactDateCache.size > 1000) compactDateCache.clear();
  compactDateCache.set(timestamp, formatted);
  return formatted;
}

export function parseRefs(refs: string[], currentBranch: string | null): ParsedRef[] {
  const seen = new Set<string>();
  const parsed: ParsedRef[] = [];

  for (const raw of refs) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    let name = trimmed;
    let isTag = false;
    let isStash = false;

    if (trimmed.startsWith('HEAD -> ')) {
      name = trimmed.slice(8);
    } else if (trimmed === 'HEAD') {
      name = 'HEAD';
    } else if (trimmed.startsWith('tag: ')) {
      name = trimmed.slice(5).trim();
      if (name.startsWith('refs/tags/')) {
        name = name.slice(10).trim();
      }
      isTag = true;
    } else if (trimmed.startsWith('refs/tags/')) {
      name = trimmed.slice(10).trim();
      isTag = true;
    } else if (trimmed.startsWith('refs/heads/')) {
      name = trimmed.slice(11).trim();
    } else if (trimmed === 'refs/stash' || trimmed === 'stash' || trimmed.startsWith('stash@')) {
      name = trimmed === 'refs/stash' ? 'stash' : trimmed;
      isStash = true;
    }

    const isRemote =
      !trimmed.startsWith('HEAD -> ') && !trimmed.startsWith('refs/heads/') &&
      name !== currentBranch && !isTag &&
      !isStash &&
      (name.startsWith('origin/') ||
        name.startsWith('remotes/') ||
        name.startsWith('upstream/'));
    const isHead =
      !isRemote &&
      !isTag &&
      !isStash &&
      ((currentBranch !== null && name === currentBranch) ||
        (currentBranch === null && (trimmed === 'HEAD' || trimmed.startsWith('HEAD -> '))));

    const key = `${name}:${isTag ? 'tag' : isStash ? 'stash' : isRemote ? 'remote' : 'local'}`;
    if (seen.has(key)) {
      const existing = parsed.find(
        (p) => p.name === name && p.isTag === isTag && p.isRemote === isRemote && p.isStash === isStash
      );
      if (existing && isHead) existing.isHead = true;
      continue;
    }
    seen.add(key);

    parsed.push({ raw: trimmed, name, isHead, isRemote, isTag, isStash });
  }

  // Strictly order:
  // 1. HEAD (current checked-out branch)
  // 2. Local branches
  // 3. Tags
  // 4. Stashes
  // 5. Remote branches
  parsed.sort((a, b) => {
    const priority = (r: ParsedRef) => {
      if (r.isHead) return 0;
      if (!r.isRemote && !r.isTag && !r.isStash) return 1;
      if (r.isTag) return 2;
      if (r.isStash) return 3;
      return 4;
    };
    const pDiff = priority(a) - priority(b);
    if (pDiff !== 0) return pDiff;
    return a.name.localeCompare(b.name);
  });

  return parsed;
}

function UncommittedLane({ targetLane, graphWidth }: { targetLane: number; graphWidth: number }) {
  const x = laneX(targetLane, targetLane, graphWidth);
  return (
    <svg className="lists-graph-lanes" width={graphWidth} height="100%" viewBox={`0 0 ${graphWidth} ${ROW_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1={x} y1={NODE_Y} x2={x} y2={ROW_HEIGHT} stroke="var(--accent)" strokeWidth="2" strokeDasharray="3 3" />
      <circle cx={x} cy={NODE_Y} r={4.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth="1.5" />
    </svg>
  );
}

const searchText = new WeakMap<GraphRow, string>();

function matchesCommit(row: GraphRow, query: string) {
  let text = searchText.get(row);
  if (text === undefined) {
    const { subject, author, oid } = row.commit;
    text = `${subject}\0${author}\0${oid}`.toLowerCase();
    searchText.set(row, text);
  }
  return text.includes(query);
}

const GraphLanes = memo(function GraphLanes({
  row,
  geom,
  selected, head,
  graphWidth, maxLane, previousMaxLane,
}: {
  row: GraphRow;
  geom: RowGeometry;
  selected: boolean;
  head: boolean;
  graphWidth: number;
  maxLane: number;
  previousMaxLane: number;
}) {
  const xAt = (lane: number) => laneX(lane, maxLane, graphWidth);
  const incomingX = (lane: number) => laneX(lane, previousMaxLane, graphWidth);

  const paths: React.ReactNode[] = [];

  // 1. Passing lanes through the entire row: y=0 to y=ROW_HEIGHT
  for (const lane of geom.passingLanes) {
    paths.push(
      <line
        key={`pass-${lane}`}
        x1={incomingX(lane)}
        x2={xAt(lane)}
        y1={0}
        y2={ROW_HEIGHT}
        stroke={colourFor(lane)}
        strokeWidth={1.75}
      />
    );
  }

  // 2. Upper line connecting into this commit node: y=0 to y=NODE_Y (only if incoming from row above)
  if (geom.upperLanes.includes(row.lane)) {
    paths.push(
      <line
        key={`in-${row.lane}`}
        x1={incomingX(row.lane)}
        x2={xAt(row.lane)}
        y1={0}
        y2={NODE_Y}
        stroke={colourFor(row.lane)}
        strokeWidth={1.75}
      />
    );
  }

  // 3. Outgoing connections from this commit node: y=NODE_Y to y=ROW_HEIGHT
  for (let idx = 0; idx < row.connections.length; idx++) {
    const conn = row.connections[idx];
    const fromX = xAt(conn.from);
    const toX = xAt(conn.to);
    const colour = colourFor(conn.to);

    if (conn.from === conn.to) {
      // Straight line downwards
      paths.push(
        <line
          key={`out-${conn.from}-${conn.to}-${idx}`}
          x1={fromX}
          x2={toX}
          y1={NODE_Y}
          y2={ROW_HEIGHT}
          stroke={colour}
          strokeWidth={1.75}
        />
      );
    } else {
      // Smooth S-curve (cubic bezier)
      paths.push(
        <path
          key={`curve-${conn.from}-${conn.to}-${idx}`}
          d={`M ${fromX} ${NODE_Y} C ${fromX} ${NODE_Y + 9}, ${toX} ${NODE_Y + 5}, ${toX} ${ROW_HEIGHT}`}
          fill="none"
          stroke={colour}
          strokeWidth={1.75}
        />
      );
    }
  }

  const isStash =
    row.commit.refs.some(
      (r) => r.includes('stash') || r.startsWith('stash@') || r === 'refs/stash'
    ) || row.commit.subject.startsWith('WIP on ');

  return (
    <svg className="lists-graph-lanes" width={graphWidth} height="100%" viewBox={`0 0 ${graphWidth} ${ROW_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      {paths}
      {isStash ? (
        <g transform={`translate(${xAt(row.lane)}, ${NODE_Y})`}>
          <circle r={6.5} fill="var(--surface)" stroke={colourFor(row.lane)} strokeWidth={1.5} />
          {/* Stash tray: └─┘ */}
          <path
            d="M -3.5 1 L -3.5 3.5 L 3.5 3.5 L 3.5 1"
            fill="none"
            stroke={colourFor(row.lane)}
            strokeWidth={1.3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Arrow pointing down: ↓ */}
          <line
            x1={0}
            y1={-3.5}
            x2={0}
            y2={1}
            stroke={colourFor(row.lane)}
            strokeWidth={1.3}
            strokeLinecap="round"
          />
          <path
            d="M -1.8 -0.8 L 0 1 L 1.8 -0.8"
            fill="none"
            stroke={colourFor(row.lane)}
            strokeWidth={1.3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ) : (
        <g transform={`translate(${xAt(row.lane)}, ${NODE_Y})`}>
          <circle r={selected ? 5 : 3.5}
            fill={head ? colourFor(row.lane) : 'var(--surface)'}
            stroke={selected ? 'var(--text)' : colourFor(row.lane)} strokeWidth={1.75} />
          {row.commit.parents.length > 1 && <circle r={1.6} fill={head ? 'var(--surface)' : colourFor(row.lane)} />}
        </g>
      )}
    </svg>
  );
});

const UncommittedRow = memo(function UncommittedRow({
  start,
  isSelected,
  targetLane,
  graphWidth,
  onSelect,
}: {
  start: number;
  isSelected: boolean;
  targetLane: number;
  graphWidth: number;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const snapshot = useAppStore(state => state.snapshot);
  const totalLocalChanges = useMemo(() => snapshot
    ? new Set([...snapshot.staged, ...snapshot.unstaged].map(file => file.pathDisplay)).size : 0, [snapshot]);
  const rowHeight = useContext(ComfortableRows) ? 32 : ROW_HEIGHT;
  const statusSuffix =
    snapshot?.conflicted ? t('diff.conflict') : totalLocalChanges === 0
      ? t('history.clean')
      : `(${totalLocalChanges} ${totalLocalChanges === 1 ? t('history.modified') : t('history.modifiedPlural')})`;

  return (
    <button
      type="button"
      role="listitem"
      aria-current={isSelected ? 'true' : undefined}
      className={`lists-graph-row lists-uncommitted-row ${snapshot?.conflicted ? 'conflict' : totalLocalChanges ? 'dirty' : ''} ${isSelected ? 'lists-row-selected' : ''}`}
      style={{ transform: `translate3d(0, ${start}px, 0)`, height: rowHeight }}
      onClick={(e) => {
        onSelect();
        (e.currentTarget as HTMLElement).blur();
      }}
      title={t('history.uncommittedTitle')}
    >
      <div className="lists-col-graph">
        <UncommittedLane
          targetLane={targetLane}
          graphWidth={graphWidth}
        />
      </div>
      <div className="lists-col-divider" />
      <div className="lists-col-msg">
        <div
          className="lists-msg-container"
          title={`${t('history.uncommittedTitle')} ${statusSuffix}`}
        >
          <span className="lists-uncommitted-title">{t('history.uncommittedTitle')}</span>
          <span className="lists-uncommitted-sub">{statusSuffix}</span>
        </div>
      </div>
    </button>
  );
});

const CommitHashBadge = memo(function CommitHashBadge({
  oid,
  title,
  copiedLabel,
}: {
  oid: string;
  title: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async (e: React.SyntheticEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(oid);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = oid;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <code
      className={`lists-commit-hash ${copied ? 'is-copied' : ''}`}
      onClick={(e) => void handleCopy(e)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          void handleCopy(e);
        }
      }}
      title={title}
      data-hint={oid + ' · ' + title}
      role="button"
      tabIndex={0}
    >
      {copied ? copiedLabel : shortHash(oid)}
      {!copied && <Copy size={12} aria-hidden="true" />}
    </code>
  );
});

type HistoryColumn = 'graph' | 'author' | 'date';

function columnWidth(column: HistoryColumn, fallback: number, min: number, max: number) {
  try {
    const width = Number(localStorage.getItem(`Gitma:history-${column}-width`));
    if (width >= min && width <= max) return width;
  } catch {}
  return fallback;
}

function ColumnDivider({ column, title, width, min, max, onChange, hidden }: {
  column: HistoryColumn;
  title: string;
  width: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  hidden?: boolean;
}) {
  const direction = column === 'graph' ? 1 : -1;
  const clamp = (delta: number) => Math.max(min, Math.min(max, width + delta * direction));
  const save = (next: number) => {
    onChange(next);
    try { localStorage.setItem(`Gitma:history-${column}-width`, String(next)); } catch {}
  };
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const panel = e.currentTarget.closest<HTMLElement>('.lists-graph-panel');
    const start = e.clientX;
    let latest = width;
    const move = (event: MouseEvent) => {
      latest = clamp(event.clientX - start);
      panel?.style.setProperty(`--col-${column}-w`, `${latest}px`);
    };
    const end = () => {
      save(latest);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
  };
  return (
    <div className="lists-col-divider lists-col-divider-resizable">
      {!hidden && <div className="lists-header-resizer" role="separator" tabIndex={0}
        title={title} aria-label={title} aria-orientation="vertical"
        aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
        onMouseDown={startResize}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          event.stopPropagation();
          save(clamp(event.key === 'ArrowLeft' ? -8 : 8));
        }}
      />}
    </div>
  );
}

export const GraphPanel = memo(function GraphPanel({
  expanded, onExpand,
}: { expanded?: boolean; onExpand?: () => void } = {}) {
  const history = useAppStore((state) => state.history);
  const currentBranch = useAppStore((state) => state.snapshot?.branch ?? null);
  const context = useAppStore((state) => state.context);
  const selectLocal = useAppStore((state) => state.selectLocal);
  const selectCommit = useAppStore((state) => state.selectCommit);
  const loadMore = useAppStore((state) => state.loadMore);
  const runOperation = useAppStore((state) => state.runOperation);
  const activePane = useAppStore((state) => state.activePane);
  const setActivePane = useAppStore((state) => state.setActivePane);
  const setCommitMessage = useAppStore((state) => state.setCommitMessage);
  const historyScope = useAppStore((state) => state.historyScope);
  const setHistoryScope = useAppStore((state) => state.setHistoryScope);
  const compareCommits = useAppStore((state) => state.compareCommits);
  const openInBrowser = useAppStore((state) => state.openInBrowser);
  const { t } = useI18n();

  const panelRef = useRef<HTMLElement>(null);

  const [graphWidth, setGraphWidth] = useState(() => columnWidth('graph', DEFAULT_GRAPH_WIDTH, 40, 300));
  const [authorWidth, setAuthorWidth] = useState(() => columnWidth('author', 132, 60, 500));
  const [dateWidth, setDateWidth] = useState(() => columnWidth('date', 96, 50, 220));
  const rowHeight = useContext(ComfortableRows) ? 32 : ROW_HEIGHT;
  const [panelWidth, setPanelWidth] = useState(520);
  useEffect(() => {
    if (!panelRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setPanelWidth(entry.contentRect.width);
    });
    observer.observe(panelRef.current);
    return () => observer.disconnect();
  }, []);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [showAuthor, setAuthor] = usePreference('history-author', true);
  const [showDate, setDate] = usePreference('history-date', panelWidth >= 555);
  const [showHash, setHash] = usePreference('history-hash', panelWidth >= 660);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    branchName?: string | null;
    tagName?: string | null;
    isCurrentBranch?: boolean;
    isRemoteBranch?: boolean;
    isStash?: boolean;
    commitOid: string;
    commitSubject?: string;
  } | null>(null);

  const [createTagModal, setCreateTagModal] = useState<{
    isOpen: boolean;
    commitOid: string;
  }>({ isOpen: false, commitOid: '' });

  const [compareBaseOid, setCompareBaseOid] = useState<string | null>(null);

  const [searchFilter, setSearchFilter] = useState('');
  const deferredSearchFilter = useDeferredValue(searchFilter);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [refPopover, setRefPopover] = useState<{
    x: number;
    y: number;
    refs: ParsedRef[];
    laneColor: string;
    commitOid: string;
  } | null>(null);

  const [newBranchModal, setNewBranchModal] = useState<{
    isOpen: boolean;
    startPoint?: string;
  }>({ isOpen: false });

  const [resetModal, setResetModal] = useState<{
    isOpen: boolean;
    commitOid: string;
    commitSubject?: string;
  } | null>(null);

  const virtualizerRef = useRef<HistoryListHandle>(null);
  const session = useAppStore((state) => state.session);
  const rows = history?.rows ?? [];

  const filteredRows = useMemo(() => {
    const query = deferredSearchFilter.trim().toLowerCase();
    return query ? rows.filter(row => matchesCommit(row, query)) : rows;
  }, [rows, deferredSearchFilter]);

  const { oidToFilteredIndex, maxLanes } = useMemo(() => {
    const oidToFilteredIndex = new Map<string, number>();
    // Only earlier rows affect spacing. Appending a page must never move existing nodes.
    const maxLanes = new Uint32Array(filteredRows.length);
    let maxLane = 0;
    for (let i = 0; i < filteredRows.length; i++) {
      const row = filteredRows[i];
      oidToFilteredIndex.set(row.commit.oid, i);
      // The backend emits active lanes in ascending order, including outgoing branches.
      maxLane = Math.max(maxLane, row.lane, row.activeLanes.at(-1) ?? 0);
      maxLanes[i] = maxLane;
    }
    return { oidToFilteredIndex, maxLanes };
  }, [filteredRows]);

  const totalCount = filteredRows.length + 1; // 1 for Uncommitted Changes

  // Search results may skip rows, so only filtered views need a separate layout.
  const geometryList = useMemo(() => {
    if (filteredRows === rows) return null;
    const result: RowGeometry[] = [];
    const headLane = filteredRows[0]?.lane ?? 0;
    let currentIncoming = new Set<number>([headLane]);

    // Only the final use of each lane is needed; avoid copying a Set per row.
    const lastLaneUsage = new Map<number, number>();
    for (let i = 0; i < filteredRows.length; i++) {
      lastLaneUsage.set(filteredRows[i].lane, i);
      for (const conn of filteredRows[i].connections) lastLaneUsage.set(conn.to, i);
    }

    for (let i = 0; i < filteredRows.length; i++) {
      const row = filteredRows[i];
      const upperLanes: number[] = [];
      const passingLanes: number[] = [];
      const nextOutgoing = new Set<number>();

      // 1. Process incoming lanes
      for (const lane of currentIncoming) {
        upperLanes.push(lane);
        if (lane !== row.lane) {
          const isNeededBelow = (lastLaneUsage.get(lane) ?? -1) > i;
          if (isNeededBelow) {
            passingLanes.push(lane);
            nextOutgoing.add(lane);
          }
        }
      }

      // 2. Process outgoing connections from this commit
      for (const conn of row.connections) {
        nextOutgoing.add(conn.to);
      }

      result.push({ upperLanes, passingLanes });
      currentIncoming = nextOutgoing;
    }

    return result;
  }, [filteredRows, rows]);

  const selectedOid = context.kind === 'commit' ? context.oid : null;
  const selectedIndex = useMemo(() => {
    if (context.kind === 'local') return 0;
    if (!selectedOid) return -1;
    const index = oidToFilteredIndex.get(selectedOid);
    return index === undefined ? -1 : index + 1;
  }, [context.kind, selectedOid, oidToFilteredIndex]);

  const handleSelectLocalRow = useCallback(() => {
    setActivePane('history');
    void selectLocal();
  }, [setActivePane, selectLocal]);

  const keyNavRef = useRef({
    activePane,
    context,
    filteredRows,
    oidToFilteredIndex,
    totalCount,
    searchFilter,
    hasMore: history?.hasMore ?? false,
    hasOpenOverlay: Boolean(
      contextMenu || refPopover || newBranchModal.isOpen || resetModal || createTagModal.isOpen
    ),
    selectLocal,
    selectCommit,
    loadMore,
    setActivePane,
  });
  keyNavRef.current = {
    activePane,
    context,
    filteredRows,
    oidToFilteredIndex,
    totalCount,
    searchFilter,
    hasMore: history?.hasMore ?? false,
    hasOpenOverlay: Boolean(
      contextMenu || refPopover || newBranchModal.isOpen || resetModal || createTagModal.isOpen
    ),
    selectLocal,
    selectCommit,
    loadMore,
    setActivePane,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const {
        activePane: curPane,
        context: curContext,
        filteredRows: curFilteredRows,
        oidToFilteredIndex: curIndexMap,
        totalCount: curTotalCount,
        searchFilter: curSearchFilter,
        hasMore: curHasMore,
        hasOpenOverlay,
        selectLocal: curSelectLocal,
        selectCommit: curSelectCommit,
        loadMore: curLoadMore,
        setActivePane: curSetActivePane,
      } = keyNavRef.current;

      if (panelRef.current?.closest('[inert]') || document.activeElement?.closest('.branch-selector')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        const activeElement = document.activeElement;
        const tagName = activeElement?.tagName?.toLowerCase();
        if (curPane === 'history' || !['input', 'textarea', 'select'].includes(tagName ?? '')) {
          e.preventDefault();
          curSetActivePane('history');
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          return;
        }
      }

      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (curPane !== 'history') return;
      if (document.querySelector('.modal-backdrop')) return;

      const activeElement = document.activeElement;
      if (
        activeElement &&
        !(activeElement.closest?.('.monaco-editor') && !activeElement.closest?.('.find-widget'))
      ) {
        const tagName = activeElement.tagName?.toLowerCase();
        if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') return;
        if (activeElement.getAttribute?.('contenteditable') === 'true') return;
      }
      if (hasOpenOverlay) return;

      const currentIndex =
        curContext.kind === 'local'
          ? 0
          : curContext.kind === 'commit'
          ? ((curIndexMap.get(curContext.oid) ?? -2) + 1)
          : -1;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIndex = currentIndex < 0 ? 0 : currentIndex + 1;
        if (nextIndex < curTotalCount) {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          if (nextIndex === 0) {
            void curSelectLocal();
            virtualizerRef.current?.scrollToIndex(0, { align: 'auto' });
          } else {
            const nextRow = curFilteredRows[nextIndex - 1];
            if (nextRow) {
              void curSelectCommit(nextRow.commit.oid);
              virtualizerRef.current?.scrollToIndex(nextIndex, { align: 'auto' });
              if (!curSearchFilter.trim() && nextIndex >= curFilteredRows.length - 5 && curHasMore) {
                void curLoadMore();
              }
            }
          }
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentIndex > 0) {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          const prevIndex = currentIndex - 1;
          if (prevIndex === 0) {
            void curSelectLocal();
            virtualizerRef.current?.scrollToIndex(0, { align: 'auto' });
          } else {
            const prevRow = curFilteredRows[prevIndex - 1];
            if (prevRow) {
              void curSelectCommit(prevRow.commit.oid);
              virtualizerRef.current?.scrollToIndex(prevIndex, { align: 'auto' });
            }
          }
        }
      } else if (e.key === 'ArrowRight' || e.key === 'l') {
        e.preventDefault();
        curSetActivePane('files');
        const store = useAppStore.getState();
        if (store.filesTab === 'explorer') return;
        const rawFiles =
          curContext.kind === 'commit'
            ? store.commitFiles
            : [...(store.snapshot?.staged ?? []), ...(store.snapshot?.unstaged ?? [])];
        const filesToPick =
          store.fileViewMode === 'tree'
            ? flattenTree(buildTree(rawFiles), new Set()).filter((n) => !n.isDir && n.file).map((n) => n.file!)
            : rawFiles;
        if (filesToPick.length > 0 && (!store.selectedFile || !filesToPick.some((f) => f.id === store.selectedFile!.id))) {
          void store.selectFile(filesToPick[0]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const contextRef = useRef(context);
  contextRef.current = context;
  const activeComparePair =
    context.kind === 'compare' ? `${context.baseOid}:${context.targetOid}` : null;

  const EMPTY_PARSED_REFS: ParsedRef[] = useMemo(() => [], []);

  const renderHistoryRow = useCallback(
    (item: VirtualItem, isRowSelected: boolean) => {
      // Row 0: Uncommitted changes
      if (item.index === 0) {
        return (
          <UncommittedRow
            key="uncommitted-changes"
            start={item.start}
            isSelected={isRowSelected}
            targetLane={rows[0]?.lane ?? 0}
            graphWidth={graphWidth}
            onSelect={handleSelectLocalRow}
          />
        );
      }

      // Historical commits
      const rowIndex = item.index - 1;
      const row = filteredRows[rowIndex];
      if (!row) return null;
      const geom = geometryList?.[rowIndex] ?? visibleGeometry(row, filteredRows[rowIndex - 1]);
      const commit = row.commit;
      const parsedRefs = commit.refs.length > 0 ? parseRefs(commit.refs, currentBranch) : EMPTY_PARSED_REFS;
      const curCtx = contextRef.current;
      const isSelected =
        isRowSelected ||
        (curCtx.kind === 'compare' && (curCtx.baseOid === commit.oid || curCtx.targetOid === commit.oid)) ||
        compareBaseOid === commit.oid;
      const first = parsedRefs[0];
      const remote = first && !first.isRemote && !first.isStash && !first.isTag
        ? parsedRefs.find(r => r.isRemote && r.name.replace(/^(?:remotes\/)?[^/]+\//, '') === first.name)
        : undefined;
      const overflowCount = parsedRefs.length - (remote ? 2 : 1);
      const laneColor = colourFor(row.lane);
      const openRefs = (e: React.SyntheticEvent<HTMLElement>) => {
        e.stopPropagation();
        setContextMenu(null);
        const rect = e.currentTarget.getBoundingClientRect();
        setRefPopover({ x: rect.left, y: rect.bottom + 4, refs: parsedRefs, laneColor, commitOid: commit.oid });
      };

      return (
        <button
          type="button"
          role="listitem"
          aria-current={isSelected ? 'true' : undefined}
          key={`${commit.oid}-${item.index}`}
          className={`lists-graph-row ${isSelected ? 'lists-row-selected' : ''}`}
          style={{ transform: `translate3d(0, ${item.start}px, 0)`, height: rowHeight }}
          onClick={(e) => {
            setActivePane('history');
            const latestCtx = contextRef.current;
            if (compareBaseOid && compareBaseOid !== commit.oid) {
              void compareCommits(compareBaseOid, commit.oid);
              setCompareBaseOid(null);
            } else if (e.ctrlKey || e.metaKey) {
              if (latestCtx.kind === 'commit' && latestCtx.oid !== commit.oid) {
                void compareCommits(latestCtx.oid, commit.oid);
              } else {
                void selectCommit(commit.oid);
              }
            } else {
              setCompareBaseOid(null);
              void selectCommit(commit.oid);
            }
            (e.currentTarget as HTMLElement).blur();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setRefPopover(null);
            const stashRef = parsedRefs.find((r) => r.isStash);
            const tagRef = parsedRefs.find((r) => r.isTag);
            const regularRef = parsedRefs.find((r) => !r.isTag && !r.isStash);
            const targetRef = stashRef ?? regularRef;
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              branchName: targetRef?.name ?? null,
              tagName: tagRef?.name ?? null,
              isCurrentBranch: parsedRefs.some((r) => r.isHead),
              isRemoteBranch: targetRef?.isRemote ?? false,
              isStash: !!stashRef,
              commitOid: commit.oid,
              commitSubject: commit.subject,
            });
          }}
          title={[`${commit.subject} — ${commit.oid}`, commit.author + ' · ' + formatCompactDate(commit.timestamp), commit.refs.join(', ')].filter(Boolean).join('\n')}
        >
          {/* Coluna 1: Grafo */}
          <div className="lists-col-graph">
            <GraphLanes
              row={row}
              geom={geom}
              selected={isSelected} head={!!first?.isHead}
              graphWidth={graphWidth}
              maxLane={maxLanes[rowIndex]}
              previousMaxLane={maxLanes[rowIndex - 1] ?? row.lane}
            />
          </div>

          <div className="lists-col-divider" />

          {/* Coluna 2: Mensagem (Refs + Subject) */}
          <div className="lists-col-msg">
            <div className="lists-msg-container">
              {first && (
                <span className="lists-refs" title={commit.refs.join(', ')}>
                  <span
                    className={`lists-ref ${first.isHead ? 'lists-ref-head' : first.isTag ? 'lists-ref-tag' : ''}`}
                    title={first.raw}
                    onClick={e => {
                      if (first.isStash) return;
                      e.stopPropagation();
                      if (!first.isHead) void runOperation('switchBranch', [], first.name);
                    }}
                    onContextMenu={e => {
                      e.preventDefault();
                      e.stopPropagation();
                      setRefPopover(null);
                      setContextMenu({
                        x: e.clientX, y: e.clientY,
                        branchName: first.isTag || first.isStash ? null : first.name,
                        tagName: first.isTag ? first.name : null,
                        isCurrentBranch: first.isHead, isRemoteBranch: first.isRemote,
                        isStash: first.isStash, commitOid: commit.oid,
                      });
                    }}
                  >
                    {first.isHead ? <Check size={13} strokeWidth={3} aria-label={t('refPopover.currentBranch')} />
                      : first.isTag ? <Tag size={12} /> : first.isStash ? <Archive size={12} />
                      : first.isRemote ? <Cloud size={12} /> : <GitBranch size={12} />}
                    <span className="lists-ref-name">{first.name}</span>
                  </span>
                  {(remote || overflowCount > 0) && (
                    <span role="button" tabIndex={0} className="lists-ref-overflow"
                      title={[remote?.name, overflowCount > 0 && `${overflowCount} ${t('history.moreRefs')}`].filter(Boolean).join(' · ')}
                      onClick={openRefs}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openRefs(e);
                        }
                      }}>
                      {remote && <Cloud size={13} aria-label={remote.name} />}
                      {overflowCount > 0 && `+${overflowCount}`}
                    </span>
                  )}
                </span>
              )}

              <span className="lists-graph-subject" title={commit.subject}>
                {commit.subject}
              </span>
            </div>
          </div>

          <div className="lists-col-divider" />

          {/* Coluna 3: Hash */}
          <div className="lists-col-hash">
            <CommitHashBadge
              oid={commit.oid}
              title={t('files.clickToCopy')}
              copiedLabel={t('history.copied')}
            />
          </div>

          <div className="lists-col-divider" />

          {/* Coluna 4: Autor */}
          <div className="lists-col-author" title={`${t('history.colAuthor')}: ${commit.author}`}>
            <span className="lists-graph-author">{commit.author}</span>
          </div>

          <div className="lists-col-divider" />

          {/* Coluna 5: Data */}
          <div className="lists-col-date">
            <time
              className="lists-graph-date"
              title={formatCompactDate(commit.timestamp)}
            >
              {formatDateOnly(commit.timestamp)}
            </time>
          </div>
        </button>
      );
    },
    [
      activeComparePair,
      rows,
      graphWidth,
      maxLanes,
      filteredRows,
      geometryList,
      currentBranch,
      EMPTY_PARSED_REFS,
      rowHeight,
      compareBaseOid,
      handleSelectLocalRow,
      setActivePane,
      compareCommits,
      selectCommit,
      runOperation,
      t,
    ]
  );

  const panelVarsStyle = useMemo(
    () =>
      ({
        '--col-graph-w': `${graphWidth}px`,
        '--col-author-w': `${authorWidth}px`,
        '--col-date-w': `${dateWidth}px`,
      }) as React.CSSProperties,
    [graphWidth, authorWidth, dateWidth]
  );

  return (
    <section
      ref={panelRef}
      style={panelVarsStyle}
      data-author={showAuthor} data-date={showDate} data-hash={showHash}
      className={`lists-panel lists-graph-panel ${activePane === 'history' ? 'is-pane-active' : ''}`}
      aria-label={t('history.title')}
      onClick={() => setActivePane('history')}
    >
      <header className="lists-panel-header lists-graph-header-top">
        <div className="lists-panel-header-title" title={t('history.title')}>
          <h2>{t('history.title')}</h2>

          <span className="lists-header-count">
            {filteredRows.length}
            {searchFilter ? ` ${t('history.of')} ${rows.length}` : ''}
            {history?.hasMore ? '+' : ''} {rows.length === 1 && !history?.hasMore ? 'commit' : t('history.commitsCount')}
          </span>
        </div>
        <div className="lists-scope-toggle-group" role="group" aria-label={t('scope.toggleScope')}>
          <button
            type="button"
            className={`lists-scope-btn ${historyScope === 'all' ? 'is-active' : ''}`}
            onClick={() => void setHistoryScope('all')}
            title={t('scope.allBranches')}
            aria-label={t('scope.allBranches')}
            aria-pressed={historyScope === 'all'}
          >
            <span className="lists-scope-label-full">{t('scope.allBranches')}</span>
            <span className="lists-scope-label-short" aria-hidden="true">{t('scope.allBranchesShort')}</span>
          </button>
          <button
            type="button"
            className={`lists-scope-btn ${historyScope === 'current' ? 'is-active' : ''}`}
            onClick={() => void setHistoryScope('current')}
            title={t('scope.currentBranch')}
            aria-label={t('scope.currentBranch')}
            aria-pressed={historyScope === 'current'}
          >
            <span className="lists-scope-label-full">{t('scope.currentBranch')}</span>
            <span className="lists-scope-label-short" aria-hidden="true">{t('scope.currentBranchShort')}</span>
          </button>
        </div>
        <div className="lists-history-search">
          <Search size={12} className="lists-search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="lists-search-input"
            aria-label={t('history.searchPlaceholder')}
            title={t('history.searchPlaceholder') + ' (Ctrl+F)'}
            placeholder={t('history.searchPlaceholder')}
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (searchFilter) {
                  setSearchFilter('');
                } else {
                  searchInputRef.current?.blur();
                }
              }
            }}
          />
          {!searchFilter && <kbd aria-hidden="true">Ctrl+F</kbd>}
          {searchFilter && (
            <button
              type="button"
              className="lists-search-clear"
              onClick={() => setSearchFilter('')}
              title={t('history.clearSearch')}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <details className="history-columns" onToggle={e => setColumnsOpen(e.currentTarget.open)} onBlur={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
        }} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}>
          <summary title={t('history.columns')} aria-label={t('history.columns')}><Columns3 size={15} /></summary>
          {/* Keep focus inside the menu until the label forwards its click to the checkbox. */}
          {columnsOpen && <div onMouseDown={e => {
            if (e.target instanceof HTMLLabelElement) e.preventDefault();
          }}>
            <label><input type="checkbox" checked={showHash} onChange={e => setHash(e.target.checked)} />{t('history.colHash')}</label>
            <label><input type="checkbox" checked={showAuthor} onChange={e => setAuthor(e.target.checked)} />{t('history.colAuthor')}</label>
            <label><input type="checkbox" checked={showDate} onChange={e => setDate(e.target.checked)} />{t('history.colDate')}</label>
          </div>}
        </details>
        {onExpand && <button className="history-expand" onClick={onExpand} aria-pressed={expanded}
          title={t(expanded ? 'app.restoreHistory' : 'app.focusHistory')}>
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>}
      </header>

      {compareBaseOid && (
        <div className="lists-compare-banner" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          background: 'var(--raised)',
          borderBottom: '1px solid var(--border)',
          fontSize: '12px',
          color: 'var(--text)'
        }}>
          <span>
            {t('compare.selectToCompare')} (Base: <code>{shortHash(compareBaseOid)}</code>)
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setCompareBaseOid(null)}
            style={{ padding: '2px 8px', fontSize: 'var(--font-meta)' }}
          >
            {t('common.cancel') || 'Cancelar'}
          </button>
        </div>
      )}

      {context.kind === 'compare' && (
        <div className="lists-compare-banner" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          background: 'var(--raised)',
          borderBottom: '1px solid var(--border)',
          fontSize: '12px',
          color: 'var(--text)'
        }}>
          <span>
            {t('compare.label')} <code>{shortHash(context.baseOid)}</code> ↔ <code>{shortHash(context.targetOid)}</code>
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void selectLocal()}
            style={{ padding: '2px 8px', fontSize: 'var(--font-meta)' }}
          >
            {t('compare.exitCompare')}
          </button>
        </div>
      )}


      <div className="lists-graph-header" role="row">
        <div className="lists-header-col-graph">
          <span>{t('history.colGraph')}</span>
        </div>
        <ColumnDivider column="graph" title={t('history.resizeGraph')} width={graphWidth}
          min={40} max={300} onChange={setGraphWidth} />
        <div className="lists-header-col-msg">
          <span>{t('history.colMsg')}</span>
        </div>
        <ColumnDivider column="author" title={t('history.resizeMsg')} width={authorWidth}
          min={60} max={500} onChange={setAuthorWidth} hidden={!showAuthor} />
        <div className="lists-header-col-hash">
          <span>{t('history.colHash')}</span>
        </div>
        <div className="lists-col-divider" />
        <div className="lists-header-col-author">
          <span>{t('history.colAuthor')}</span>
        </div>
        <ColumnDivider column="date" title={t('history.resizeAuthorDate')} width={dateWidth}
          min={50} max={220} onChange={setDateWidth} hidden={!showDate} />
        <div className="lists-header-col-date">
          <span>{t('history.colDate')}</span>
        </div>
      </div>

      {history && !filteredRows.length && <div className="history-empty" role="status">
        {t(searchFilter ? 'history.noResults' : 'files.noCommits')}
      </div>}
      <VirtualHistoryList
        key={session?.sessionId ?? 'none'}
        session={deferredSearchFilter.trim() ? null : session}
        ref={virtualizerRef}
        count={totalCount}
        rowHeight={rowHeight}
        selectedIndex={selectedIndex}
        pageKey={`${history?.historyKey}:${history?.page}:${rows.length}`}
        hasMore={!!history?.hasMore && !searchFilter.trim()}
        loadMore={loadMore}
      >
        {renderHistoryRow}
      </VirtualHistoryList>

      {refPopover && (
        <RefPopover
          x={refPopover.x}
          y={refPopover.y}
          refs={refPopover.refs}
          laneColor={refPopover.laneColor}
          currentBranch={currentBranch}
          activeRefName={
            contextMenu && contextMenu.commitOid === refPopover.commitOid
              ? (contextMenu.tagName ?? contextMenu.branchName)
              : null
          }
          onClose={() => {
            setRefPopover(null);
            setContextMenu(null);
          }}
          onCloseContextMenu={() => setContextMenu(null)}
          onCheckoutBranch={(branch) => {
            setContextMenu(null);
            void runOperation('switchBranch', [], branch);
          }}
          onOpenContextMenu={(e, ref) => {
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              branchName: ref.isTag ? null : ref.name,
              tagName: ref.isTag ? ref.name : null,
              isCurrentBranch: ref.isHead,
              isRemoteBranch: ref.isRemote,
              isStash: ref.isStash,
              commitOid: refPopover.commitOid,
            });
          }}
        />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          branchName={contextMenu.branchName}
          tagName={contextMenu.tagName}
          isCurrentBranch={contextMenu.isCurrentBranch}
          isRemoteBranch={contextMenu.isRemoteBranch}
          isStash={contextMenu.isStash}
          currentBranchName={currentBranch}
          commitOid={contextMenu.commitOid}
          onClose={() => setContextMenu(null)}
          onCompareWith={(oid) => {
            setRefPopover(null);
            if (context.kind === 'commit' && context.oid !== oid) {
              void compareCommits(context.oid, oid);
            } else {
              setCompareBaseOid(oid);
            }
          }}
          onCheckoutBranch={(branch) => {
            setRefPopover(null);
            void runOperation('switchBranch', [], branch);
          }}
          onCheckoutTag={(tagName) => {
            setRefPopover(null);
            const cleanTag = tagName.replace(/^refs\/tags\//, '').replace(/^tag:\s*/, '').trim();
            void runOperation('switchBranch', [], cleanTag);
          }}
          onPushTag={(tagName) => {
            setRefPopover(null);
            const cleanTag = tagName.replace(/^refs\/tags\//, '').replace(/^tag:\s*/, '').trim();
            void runOperation('pushTag', [], JSON.stringify({ name: cleanTag }));
          }}
          onMergeBranch={(branch) => {
            setRefPopover(null);
            void runOperation('mergeBranch', [], branch);
          }}
          onMergeSquash={(branch) => {
            setRefPopover(null);
            if (window.confirm(t('history.squashConfirm', { branch, target: currentBranch ?? 'HEAD' }))) {
              void runOperation('mergeSquash', [], branch);
            }
          }}
          onRebase={(target) => {
            setRefPopover(null);
            if (
              window.confirm(
                t('history.rebaseConfirm', {
                  branch: currentBranch ?? 'HEAD',
                  target: target.length === 40 ? target.slice(0, 7) : target,
                })
              )
            ) {
              void runOperation('rebase', [], target);
            }
          }}
          onSquashTo={(commitOid) => {
            setRefPopover(null);
            const targetIdx = rows.findIndex((r) => r.commit.oid === commitOid);
            if (targetIdx === -1) return;
            const squashedRows = rows.slice(0, targetIdx);
            if (squashedRows.length === 0) {
              alert(t('contextMenu.squashIsHeadAlert'));
              return;
            }
            const subjects = squashedRows.map((r) => `- ${r.commit.subject}`).join('\n');
            const combinedMessage = `${t('contextMenu.squashCommitMessage', { count: squashedRows.length })}\n\n${subjects}`;
            if (
              window.confirm(
                t('contextMenu.squashConfirm', {
                  count: squashedRows.length,
                  target: commitOid.slice(0, 7),
                })
              )
            ) {
              void runOperation('reset', [], JSON.stringify({ commitOid, mode: 'soft' })).then(() => {
                setCommitMessage(combinedMessage);
                void selectLocal();
              });
            }
          }}
          onCreateBranch={(startPoint) => {
            setRefPopover(null);
            setNewBranchModal({ isOpen: true, startPoint });
          }}
          onDeleteBranch={(branch) => {
            if (window.confirm(t('contextMenu.deleteBranchConfirm', { branch }))) {
              setRefPopover(null);
              void runOperation('deleteBranch', [], JSON.stringify({ branch, force: true }));
            }
          }}
          onDeleteRemoteBranch={(branch) => {
            if (window.confirm(t('contextMenu.deleteRemoteBranchConfirm', { branch }))) {
              setRefPopover(null);
              void runOperation('deleteRemoteBranch', [], branch);
            }
          }}
          onCherryPick={(oid) => {
            setRefPopover(null);
            void runOperation('cherryPick', [], oid);
          }}
          onRevertCommit={(commitOid) => {
            setRefPopover(null);
            const commitRow = rows.find(row => row.commit.oid === commitOid);
            const subj = commitRow?.commit.subject ?? commitOid.slice(0, 7);
            if (
              window.confirm(
                t('contextMenu.revertCommitConfirm', {
                  hash: commitOid.slice(0, 7),
                  subject: subj,
                })
              )
            ) {
              void runOperation('revertCommit', [], commitOid);
            }
          }}
          onCreateTag={(commitOid) => {
            setRefPopover(null);
            setCreateTagModal({ isOpen: true, commitOid });
          }}
          onDeleteTag={async (tagName) => {
            setRefPopover(null);
            const cleanTag = tagName.replace(/^refs\/tags\//, '').replace(/^tag:\s*/, '').trim();
            const confirmed = await confirmDialog(
              t('contextMenu.deleteTagConfirm', { tag: cleanTag })
            );
            if (confirmed) {
              void runOperation('deleteTag', [], JSON.stringify({ name: cleanTag, deleteRemote: false }));
            }
          }}
          onDeleteRemoteTag={async (tagName) => {
            setRefPopover(null);
            const cleanTag = tagName.replace(/^refs\/tags\//, '').replace(/^tag:\s*/, '').trim();
            const confirmed = await confirmDialog(
              t('contextMenu.deleteRemoteTagConfirm', { tag: cleanTag })
            );
            if (confirmed) {
              void runOperation('deleteTag', [], JSON.stringify({ name: cleanTag, deleteRemote: true }));
            }
          }}
          onResetHead={(commitOid) => {
            setRefPopover(null);
            const commitRow = rows.find(row => row.commit.oid === commitOid);
            setResetModal({
              isOpen: true,
              commitOid,
              commitSubject: commitRow?.commit.subject,
            });
          }}
          onStashPop={(stashRef) => {
            setRefPopover(null);
            void runOperation('stashPop', [], stashRef ?? '');
          }}
          onStashApply={(stashRef) => {
            setRefPopover(null);
            void runOperation('stashApply', [], stashRef ?? '');
          }}
          onStashDrop={(stashRef) => {
            if (window.confirm(t('contextMenu.stashDropConfirm', { name: stashRef ?? 'HEAD' }))) {
              setRefPopover(null);
              void runOperation('stashDrop', [], stashRef ?? '');
            }
          }}
          onCopyHash={(oid) => {
            setRefPopover(null);
            void navigator.clipboard.writeText(oid.slice(0, 7));
          }}
          onCopyFullHash={(oid) => {
            setRefPopover(null);
            void navigator.clipboard.writeText(oid);
          }}
          onCopyMessage={(subject) => {
            setRefPopover(null);
            void navigator.clipboard.writeText(subject);
          }}
          onCheckoutCommit={(commitOid) => {
            setRefPopover(null);
            void runOperation('switchBranch', [], commitOid);
          }}
          commitSubject={contextMenu.commitSubject}
          onOpenBrowser={openInBrowser ? () => void openInBrowser({ commitOid: contextMenu.commitOid }) : undefined}
        />
      )}

      {createTagModal.isOpen && (
        <Suspense fallback={null}>
          <CreateTagModal
            isOpen={createTagModal.isOpen}
            commitOid={createTagModal.commitOid}
            onClose={() => setCreateTagModal({ isOpen: false, commitOid: '' })}
            onSubmit={(params) =>
              void runOperation('createTag', [], JSON.stringify(params))
            }
          />
        </Suspense>
      )}

      {newBranchModal.isOpen && (
        <Suspense fallback={null}>
          <NewBranchModal
            isOpen={newBranchModal.isOpen}
            startPoint={newBranchModal.startPoint}
            onClose={() => setNewBranchModal({ isOpen: false })}
            onSubmit={(params) => void runOperation('createBranch', [], JSON.stringify(params))}
          />
        </Suspense>
      )}

      {resetModal?.isOpen && (
        <Suspense fallback={null}>
          <ResetModal
            isOpen={resetModal.isOpen}
            commitOid={resetModal.commitOid}
            commitSubject={resetModal.commitSubject}
            currentBranchName={currentBranch}
            onClose={() => setResetModal(null)}
            onConfirm={(mode) => {
              void runOperation('reset', [], JSON.stringify({ commitOid: resetModal.commitOid, mode }));
            }}
          />
        </Suspense>
      )}
    </section>
  );
});
