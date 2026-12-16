import { lazy, Suspense, useMemo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Archive,
  ArrowDownToLine,
  CheckCircle2,
  Download,
  GitBranchPlus,
  ExternalLink,
  Ellipsis,
  Logs,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Command,
  RefreshCw,
  Settings,
  ShieldAlert,
  Tag,
  Upload,
  X,
  SquareTerminal,
} from 'lucide-react';
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelGroupHandle } from 'react-resizable-panels';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ComfortableRows, usePreference } from './lib/preferences';
import { NotificationHistory } from './components/NotificationHistory';
import { UpdateToast } from './components/UpdateToast';
import { CommandPalette } from './components/CommandPalette';
import { KeyboardTooltip } from './components/KeyboardTooltip';
import { BranchSelector } from './components/BranchSelector';
import { EmptyDiff, headCommit } from './components/WorkspaceEmpty';
import { confirmDialog } from './lib/bridge';
import { CommitForm } from './components/CommitForm';
import { FilesPanel } from './components/FilesPanel';
import { GraphPanel } from './components/GraphPanel';
import { HomeTab } from './components/HomeTab';
import { InProgressBanner } from './components/InProgressBanner';
import { TabBar } from './components/TabBar';
import { TerminalButton } from './components/TerminalButton';
import { useI18n } from './i18n';
import { useAppStore } from './store/app';
import { startUpdateScheduler } from './store/updates';
import { hasCustomUpdaterAdapter } from './lib/updater';
import type { Operation } from './lib/types';

const LAYOUT_KEY = 'Gitma:panel-layout-v2';
const DiffPanel = lazy(() => import('./components/DiffPanel').then((module) => ({ default: module.DiffPanel })));
const SettingsModal = lazy(() => import('./components/SettingsModal').then((module) => ({ default: module.SettingsModal })));
const FileHistoryModal = lazy(() => import('./components/FileHistoryModal').then((module) => ({ default: module.FileHistoryModal })));
const ReflogModal = lazy(() => import('./components/ReflogModal').then((module) => ({ default: module.ReflogModal })));
const RemotesModal = lazy(() => import('./components/RemotesModal').then((module) => ({ default: module.RemotesModal })));
const NewBranchModal = lazy(() => import('./components/NewBranchModal').then((module) => ({ default: module.NewBranchModal })));
const ShortcutsModal = lazy(() => import('./components/ShortcutsModal').then((module) => ({ default: module.ShortcutsModal })));
const StashModal = lazy(() => import('./components/StashModal').then((module) => ({ default: module.StashModal })));
const TerminalDrawer = lazy(() => import('./components/TerminalDrawer').then((module) => ({ default: module.TerminalDrawer })));

function LoadOnFirstOpen({ open, children }: { open: boolean; children: ReactNode }) {
  const [loaded, setLoaded] = useState(open);
  useEffect(() => {
    if (open) setLoaded(true);
  }, [open]);
  return loaded ? <Suspense fallback={null}>{children}</Suspense> : null;
}

function savedLayout(key: string): number[] | null {
  try {
    const layout = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(layout) && layout.length === 3 && layout.every(n => Number.isFinite(n) && n >= 0)
      && layout[0] > 0 && Math.abs(layout[0] + layout[1] + layout[2] - 100) < 0.01 ? layout : null;
  } catch {
    return null;
  }
}



export default function App() {
  const tabCount = useAppStore((s) => s.tabs.length);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const session = useAppStore((s) => s.session);
  const hasSnapshot = useAppStore((s) => s.snapshot !== null);
  const branch = useAppStore((s) => s.snapshot?.branch ?? null);
  const ahead = useAppStore((s) => s.snapshot?.ahead ?? 0);
  const stashCount = useAppStore((s) => s.snapshot?.stashCount ?? 0);
  const behind = useAppStore((s) => s.snapshot?.behind ?? 0);
  const upstream = useAppStore((s) => s.snapshot?.upstream ?? null);
  const notice = useAppStore((s) => s.notice);
  const refreshing = useAppStore((s) => s.refreshing);
  const refresh = useAppStore((s) => s.refresh);
  const dismissNotice = useAppStore((s) => s.dismissNotice);
  const runOperation = useAppStore((s) => s.runOperation);
  const openInBrowser = useAppStore((s) => s.openInBrowser);
  const operation = useAppStore((s) => s.operation);
  const expandedDiff = useAppStore((s) => s.expandedDiff);
  const setExpandedDiff = useAppStore((s) => s.setExpandedDiff);
  const diffMode = useAppStore((s) => s.diffMode);
  const setDiffMode = useAppStore((s) => s.setDiffMode);
  const [historyFocus, setHistoryFocus] = useState(false);
  const focused = historyFocus || expandedDiff;
  const historyForPublish = useAppStore(s => !s.snapshot?.upstream ? s.history : null);
  const origin = useAppStore(s => s.remotes?.some(remote => remote.name === 'origin'));
  const canPublish = useMemo(() => Boolean(branch && historyForPublish &&
    headCommit(historyForPublish, branch) && (origin || historyForPublish.rows.some(row =>
      row.commit.refs.some(ref => ref.startsWith('origin/'))))), [branch, historyForPublish, origin]);
  const publish = async () => {
    if (!branch || !await confirmDialog(t('app.publishAsk', { branch }), t('app.publish'))) return;
    const current = useAppStore.getState();
    if (current.session?.sessionId === session?.sessionId && current.snapshot?.branch === branch &&
        !current.snapshot.upstream && !current.operation) void runOperation('push');
  };
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const fileHistoryPath = useAppStore((s) => s.fileHistoryPath);
  const closeFileHistory = useAppStore((s) => s.closeFileHistory);
  const reflogOpen = useAppStore((s) => s.reflogOpen);
  const closeReflog = useAppStore((s) => s.closeReflog);
  const remotesModalOpen = useAppStore((s) => s.remotesModalOpen);
  const closeRemotesModal = useAppStore((s) => s.closeRemotesModal);
  const isConsoleOpen = useAppStore((s) => s.isConsoleOpen);
  const toggleConsole = useAppStore((s) => s.toggleConsole);
  const filesTab = useAppStore((s) => s.filesTab);
  const hasActiveDiffTarget = useAppStore((s) => s.selectedFile !== null || s.preview !== null);
  const [diffMounted, setDiffMounted] = useState(hasActiveDiffTarget);
  useEffect(() => {
    if (hasActiveDiffTarget && !diffMounted) {
      setDiffMounted(true);
    }
  }, [hasActiveDiffTarget, diffMounted]);
  const { t } = useI18n();

  const [comfortable, setComfortable] = usePreference('comfortable');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [integrateTabs, setIntegrateTabs] = usePreference('integrate-tabs');
  const [customTitle, setCustomTitle] = useState(false);
  useEffect(() => {
    if (!isTauri() || integrateTabs === customTitle) return;
    const nativeWindow = getCurrentWindow();
    nativeWindow.setDecorations(!integrateTabs)
      .then(() => setCustomTitle(integrateTabs))
      .catch(error => {
        setIntegrateTabs(customTitle);
        useAppStore.setState({ notice: { category: 'validation', message: String(error) } });
      });
  }, [integrateTabs, customTitle]);
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    if (!isTauri() && !hasCustomUpdaterAdapter()) return;
    return startUpdateScheduler();
  }, []);
  // react-resizable-panels v2 uses percentages, excluding the two handles.
  const available = Math.max(width, 880) - 2;
  const minHistory = Math.min(320, available * 0.34) / available * 100;
  const minFiles = 238 / available * 100;
  const minDiff = Math.min(380, available * 0.38) / available * 100;
  const [initialLayouts] = useState(() => {
    const unified = savedLayout(LAYOUT_KEY) ?? [36, 20, 44];
    const history = Math.min(unified[0], Math.max(minHistory, 100 - unified[1] - 55));
    const split = savedLayout(LAYOUT_KEY + ':split') ?? [history, unified[1], 100 - history - unified[1]];
    return { unified, split };
  });
  const layouts = useRef(initialLayouts);
  const initialLayout = layouts.current[diffMode];
  const [collapsedFiles, setCollapsedFiles] = useState(() => ({
    unified: initialLayouts.unified[1] === 0,
    split: initialLayouts.split[1] === 0,
  }));
  const filesHidden = historyFocus || (!expandedDiff && collapsedFiles[diffMode]);
  const lastFilesWidth = useRef(initialLayout[1] || 20);
  const [showNewBranchModal, setShowNewBranchModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showStashModal, setShowStashModal] = useState(false);
  const [pushMenu, setPushMenu] = useState<{ x: number; y: number } | null>(null);
  const [stashMenu, setStashMenu] = useState<{ x: number; y: number } | null>(null);
  const workspaceRef = useRef<ImperativePanelGroupHandle>(null);
  // The panel library also emits onLayout for constraints and on mount.
  // Only user-initiated changes should replace saved widths.
  const sizing = useRef(false);
  const handleProps = {
    title: t('app.resetHint'),
    onDragging: (dragging: boolean) => { sizing.current = dragging; },
    onKeyDownCapture: () => { sizing.current = true; },
    onKeyUp: () => { sizing.current = false; },
    onBlur: () => { sizing.current = false; },
  };
  const switchingLayoutRef = useRef(false);
  const layoutMode = useRef(diffMode);
  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = saveTimers.current;
    return () => timers.forEach(timer => clearTimeout(timer));
  }, []);
  const saveLayout = (key: string, layout: number[]) => {
    clearTimeout(saveTimers.current.get(key));
    saveTimers.current.set(key, setTimeout(() => {
      try { localStorage.setItem(key, JSON.stringify(layout)); } catch {}
      saveTimers.current.delete(key);
    }, 150));
  };

  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || workspace.getLayout().length !== 3) return;
    switchingLayoutRef.current = true;
    layoutMode.current = diffMode;
    const normal = layouts.current[diffMode];
    const files = Math.min(100 - minDiff, Math.max(minFiles, normal[1] || lastFilesWidth.current));
    workspace.setLayout(expandedDiff ? [0, files, 100 - files] : historyFocus ? [100, 0, 0] : normal);
    switchingLayoutRef.current = false;
  }, [expandedDiff, historyFocus, diffMode, activeTabId, layouts, minFiles, minDiff, collapsedFiles]);

  // Only an explicit command can hide the file list. Apply its new constraints
  // before setting the layout, so dragging either divider always respects them.
  const applyLayout = (layout: number[]) => {
    layouts.current[diffMode] = layout;
    saveLayout(diffMode === 'split' ? LAYOUT_KEY + ':split' : LAYOUT_KEY, layout);
    setCollapsedFiles(previous => ({ ...previous, [diffMode]: layout[1] === 0 }));
  };

  const resetLayout = () => {
    if (historyFocus) return;
    if (expandedDiff) {
      const files = Math.max(minFiles, 20);
      workspaceRef.current?.setLayout([0, files, 100 - files]);
      return;
    }
    lastFilesWidth.current = 20;
    applyLayout(diffMode === 'split' ? [25, 20, 55] : [36, 20, 44]);
  };

  const toggleFiles = () => {
    const workspace = workspaceRef.current;
    if (!workspace || focused) return;
    const [, files, diff] = workspace.getLayout();
    if (files) lastFilesWidth.current = files;
    const next = files ? 0 : Math.min(100 - minHistory - minDiff, Math.max(minFiles, lastFilesWidth.current));
    const remaining = Math.max(minDiff, files + diff - next);
    applyLayout([100 - next - remaining, next, remaining]);
  };

  useEffect(() => {
    if (!pushMenu && !stashMenu) return;
    const handleDown = (e: MouseEvent | Event) => {
      const target = (e as MouseEvent).target as HTMLElement | null;
      if (target && !target.closest('.push-context-menu')) {
        setPushMenu(null);
      }
      if (target && !target.closest('.stash-context-menu')) {
        setStashMenu(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPushMenu(null);
        setStashMenu(null);
      }
    };
    window.addEventListener('mousedown', handleDown as EventListener);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleDown as EventListener);
      window.removeEventListener('keydown', handleKey);
    };
  }, [pushMenu, stashMenu]);

  useEffect(() => {
    let lastFocusTime = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusTime < 1000) return;
      lastFocusTime = now;
      void refresh('focus');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setPaletteOpen(v => !v);
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      if (event.key === 'F1') {
        event.preventDefault();
        setShowShortcutsModal((v) => !v);
        return;
      }

      if (event.key === 'Escape') {
        const store = useAppStore.getState();
        if (store.expandedDiff) {
          event.preventDefault();
          store.setExpandedDiff(false);
          return;
        }
        if (historyFocus) {
          event.preventDefault();
          setHistoryFocus(false);
          return;
        }
        if (store.isConsoleOpen) {
          event.preventDefault();
          store.setConsoleOpen(false);
          return;
        }
      }

      if (!(event.ctrlKey || event.metaKey)) return;

      if (event.key === '`' || event.key === "'") {
        event.preventDefault();
        toggleConsole();
        return;
      }

      const store = useAppStore.getState();
      if (event.key.toLowerCase() === 'o') {
        event.preventDefault();
        void store.openRepository();
      } else if (event.key.toLowerCase() === 'n' || event.key.toLowerCase() === 't') {
        event.preventDefault();
        void store.openRepositories();
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        void store.refresh('manual');
      } else if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        if (store.session) setShowNewBranchModal(true);
      } else if (event.key.toLowerCase() === 'e' && event.shiftKey) {
        event.preventDefault();
        store.setFilesTab(store.filesTab === 'explorer' ? 'changes' : 'explorer');
      } else if (event.key.toLowerCase() === 'w') {
        event.preventDefault();
        if (store.activeTabId !== 'home') {
          if (event.shiftKey) {
            void store.closeOtherTabs(store.activeTabId);
          } else {
            void store.closeTab(store.activeTabId);
          }
        }
      } else if (event.key === '/' || event.key === '?') {
        event.preventDefault();
        setShowShortcutsModal((v) => !v);
      } else if (event.key === ',') {
        event.preventDefault();
        store.toggleSettings();
      } else if (event.key >= '1' && event.key <= '8') {
        event.preventDefault();
        const tabIdx = parseInt(event.key, 10) - 1;
        if (tabIdx < store.tabs.length) {
          void store.switchTab(store.tabs[tabIdx].id);
        }
      } else if (event.key === '9') {
        event.preventDefault();
        if (store.tabs.length > 0) {
          void store.switchTab(store.tabs[store.tabs.length - 1].id);
        }
      } else if (event.key === 'Tab') {
        // Alterna entre abas com Ctrl+Tab e Ctrl+Shift+Tab
        event.preventDefault();
        if (store.tabs.length === 0) return;
        const allTabIds = ['home', ...store.tabs.map((t) => t.id)];
        const currentIndex = allTabIds.indexOf(store.activeTabId);
        if (event.shiftKey) {
          const prevIndex = (currentIndex - 1 + allTabIds.length) % allTabIds.length;
          void store.switchTab(allTabIds[prevIndex]);
        } else {
          const nextIndex = (currentIndex + 1) % allTabIds.length;
          void store.switchTab(allTabIds[nextIndex]);
        }
      }
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('keydown', onKey);
    };
  }, [historyFocus]);

  return (
    <main className="app-shell" data-density={comfortable ? 'comfortable' : 'compact'}>
      <KeyboardTooltip />
      {paletteOpen && (
        <CommandPalette onClose={() => setPaletteOpen(false)} commands={[
          { label: t('home.openShortcut'), shortcut: 'Ctrl+O', run: () => void useAppStore.getState().openRepository() },
          ...(isTauri() ? [{
            label: t(integrateTabs ? 'app.nativeTitle' : 'app.integrateTabs'),
            run: () => setIntegrateTabs(!integrateTabs),
          }] : []),
          { label: t('home.settings'), shortcut: 'Ctrl+,', run: toggleSettings },
          { label: t('home.usefulShortcuts'), shortcut: 'F1', run: () => setShowShortcutsModal(true) },
          { label: t(comfortable ? 'app.compact' : 'app.comfortable'), run: () => setComfortable(!comfortable) },
          ...(session && activeTabId !== 'home' ? [
            { label: t('home.refreshShortcut'), shortcut: 'Ctrl+R', run: () => void refresh('manual') },
            { label: t('toolbar.newBranch'), shortcut: 'Ctrl+B', run: () => setShowNewBranchModal(true) },
            { label: t('console.toggleButton'), run: toggleConsole },
            { label: t(expandedDiff ? 'diff.restoreDiff' : 'diff.expandDiff'), run: () => { setHistoryFocus(false); setExpandedDiff(!expandedDiff); } },
            { label: t(historyFocus ? 'app.restoreHistory' : 'app.focusHistory'), run: () => { setExpandedDiff(false); setHistoryFocus(!historyFocus); } },
            ...(!focused ? [{ label: t('app.resetLayout'), run: resetLayout }] : []),
            { label: t(diffMode === 'split' ? 'diff.unified' : 'diff.split'), run: () => setDiffMode(diffMode === 'split' ? 'unified' : 'split') },
            ...(!focused ? [{ label: t(filesHidden ? 'files.show' : 'files.hide'), run: toggleFiles }] : []),
          ] : []),
        ]} />
      )}
      {/* Barra Superior Horizontal de Abas */}
      <TabBar customTitle={customTitle} />

      {activeTabId === 'home' || !session ? (
        <HomeTab />
      ) : (
        <>
          <header className="app-toolbar">
            <div className="toolbar-left">
              <strong className="repo-name" title={session.name + "\n" + session.root}>{session.name}</strong>
              {hasSnapshot && (
                <BranchSelector key={session.sessionId + ':' + branch} sessionId={session.sessionId}
                  branch={branch} create={() => setShowNewBranchModal(true)} />
              )}
            </div>

            <div className="toolbar-actions toolbar-center">
              {/* Grupo 1: Sincronização remota (Fetch, Pull, Push) */}
              <div className="toolbar-group" role="group" aria-label={t('toolbar.remoteSync')}>
                <button
                  className="sync-button"
                  onClick={() => void runOperation('fetch')}
                  disabled={!!operation}
                  aria-label={t('toolbar.fetch')}
                  title={t('toolbar.fetchTitle')}
                >
                  <ArrowDownToLine size={16} />
                  <span>{t('toolbar.fetch')}</span>
                </button>
                <button
                  className="sync-button"
                  onClick={() => void runOperation('pull')}
                  disabled={!!operation}
                  aria-label={t('toolbar.pull')}
                  title={t('toolbar.pullTitle')}
                >
                  <Download size={16} />
                  <span>{t('toolbar.pull')}</span>
                  {behind > 0 && <span className="sync-count">↓{behind}</span>}
                </button>
                <button
                  className="sync-button"
                  onClick={() => void runOperation('push')}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setStashMenu(null);
                    setPushMenu({ x: e.clientX, y: e.clientY });
                  }}
                  disabled={!!operation}
                  aria-label={t('toolbar.push')}
                  title={t('toolbar.pushTitle')}
                >
                  <Upload size={16} />
                  <span>{t('toolbar.push')}</span>
                  {ahead > 0 && <span className="sync-count">↑{ahead}</span>}
                </button>
              </div>

              {/* Grupo 2: Branches e Stash */}
              <div className="toolbar-group" role="group" aria-label={t('toolbar.localMgmt')}>
                <button
                  className="sync-button"
                  onClick={() => setShowNewBranchModal(true)}
                  disabled={!!operation}
                  aria-label={t('toolbar.newBranch')}
                  title={t('toolbar.newBranchTitle')}
                >
                  <GitBranchPlus size={16} />
                  <span>{t('toolbar.newBranch')}</span>
                </button>
                <button
                  className="sync-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPushMenu(null);
                    const rect = e.currentTarget.getBoundingClientRect();
                    setStashMenu(stashMenu ? null : { x: rect.left, y: rect.bottom });
                  }}
                  disabled={!!operation}
                  aria-label={t('toolbar.stash')}
                  title={t('toolbar.stashTitle')}
                >
                  <Archive size={16} />
                  <span>{t('toolbar.stash')}</span>
                  {stashCount > 0 && <span className="stash-count">{stashCount}</span>}
                </button>
              </div>

              {/* Grupo 3: Recarregar */}
              <div className="toolbar-group" role="group" aria-label={t('toolbar.refresh')}>
                <button
                  className="icon-button"
                  onClick={() => void refresh('manual')}
                  disabled={refreshing}
                  title={t('toolbar.refreshTitle')}
                >
                  <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
                </button>
              </div>
            </div>

            <div className="toolbar-right">
              {!focused && (
                <button className="icon-button" onClick={toggleFiles} aria-expanded={!filesHidden}
                  title={t(filesHidden ? 'files.show' : 'files.hide')}>
                  {filesHidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                </button>
              )}
              {width < 1010 && (
                <button className="icon-button" popoverTarget="toolbar-tools"
                  title={t('toolbar.tools')} aria-label={t('toolbar.tools')}>
                  <Ellipsis size={16} />
                </button>
              )}
              <div key={width < 1010 ? 'popup' : 'inline'} id="toolbar-tools" className="toolbar-tools"
                popover={width < 1010 ? 'auto' : undefined}
                onClick={e => {
                  if (e.currentTarget.hasAttribute('popover') && (e.target as Element).closest('button')) {
                    e.currentTarget.hidePopover();
                  }
                }}>
                {openInBrowser && (
                  <button
                    type="button"
                    className="sync-button"
                    onClick={() => void openInBrowser({ branch })}
                    disabled={!!operation}
                    title={t('toolbar.openInBrowserTitle', { branch: branch ?? 'HEAD' })}
                    aria-label={t('toolbar.openInBrowser')}
                  >
                    <ExternalLink size={16} />
                    <span>{t('toolbar.browser')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className={`sync-button ${isConsoleOpen ? 'active' : ''}`}
                  onClick={toggleConsole}
                  title={`${t('console.toggleTitle')} (Ctrl+\`)`}
                  aria-label={t('console.title')}
                >
                  <Logs size={16} />
                  <span>{t('toolbar.console')}</span>
                </button>
                <TerminalButton />
              </div>
            </div>

            {stashMenu &&
              createPortal(
                <div
                  className="push-context-menu stash-context-menu"
                  style={{
                    top: `${Math.max(8, Math.min(stashMenu.y + 4, window.innerHeight - 260))}px`,
                    left: `${Math.max(8, Math.min(stashMenu.x - 70, window.innerWidth - 240))}px`,
                    zIndex: 99999,
                  }}
                  role="menu"
                >
                <div className="menu-header">
                  <Archive size={12} />
                  <span>{t('toolbar.stashOptions')}</span>
                </div>

                <button
                  type="button"
                  className="menu-action-item"
                  onClick={() => {
                    setStashMenu(null);
                    void runOperation('stashPush', [], '');
                  }}
                  disabled={!!operation}
                  title={t('toolbar.stashSaveDesc')}
                >
                  <Archive size={13} />
                  <span>{t('toolbar.stashSave')}</span>
                </button>

                <button
                  type="button"
                  className="menu-action-item"
                  onClick={() => {
                    setStashMenu(null);
                    setShowStashModal(true);
                  }}
                  disabled={!!operation}
                  title={t('toolbar.stashSaveMsgDesc')}
                >
                  <Archive size={13} />
                  <span>{t('toolbar.stashSaveMsg')}</span>
                </button>

                <button
                  type="button"
                  className="menu-action-item"
                  onClick={() => {
                    setStashMenu(null);
                    void runOperation('stashPush', [], JSON.stringify({ message: '', include_untracked: true }));
                  }}
                  disabled={!!operation}
                  title={t('toolbar.stashSaveUntrackedDesc')}
                >
                  <Archive size={13} />
                  <span>{t('toolbar.stashSaveUntracked')}</span>
                </button>

                <div className="menu-separator" />

                <button
                  type="button"
                  className="menu-action-item"
                  onClick={() => {
                    setStashMenu(null);
                    void runOperation('stashPop');
                  }}
                  disabled={!!operation}
                  title={t('toolbar.stashPopDesc')}
                >
                  <Download size={13} />
                  <span>{t('toolbar.stashPop')}</span>
                </button>

                <button
                  type="button"
                  className="menu-action-item"
                  onClick={() => {
                    setStashMenu(null);
                    void runOperation('stashApply');
                  }}
                  disabled={!!operation}
                  title={t('toolbar.stashApplyDesc')}
                >
                  <Download size={13} />
                  <span>{t('toolbar.stashApply')}</span>
                </button>

                <button
                  type="button"
                  className="menu-action-item menu-action-danger"
                  onClick={() => {
                    setStashMenu(null);
                    if (window.confirm(t('toolbar.stashDropConfirm'))) {
                      void runOperation('stashDrop');
                    }
                  }}
                  disabled={!!operation}
                  title={t('toolbar.stashDropDesc')}
                >
                  <X size={13} />
                  <span>{t('toolbar.stashDrop')}</span>
                </button>
              </div>,
              document.body
            )}

            {pushMenu &&
              createPortal(
                <div
                  className="push-context-menu"
                  style={{
                    top: `${Math.max(8, Math.min(pushMenu.y + 4, window.innerHeight - 150))}px`,
                    left: `${Math.max(8, Math.min(pushMenu.x - 140, window.innerWidth - 240))}px`,
                    zIndex: 99999,
                  }}
                  role="menu"
                >
                  <div className="menu-header">
                    <Upload size={12} />
                    <span>{t('toolbar.pushOptions')}</span>
                  </div>

                  <button
                    type="button"
                    className="menu-action-item"
                    onClick={() => {
                      setPushMenu(null);
                      void runOperation('push');
                    }}
                    disabled={!!operation}
                  >
                    <Upload size={13} />
                    <span>{t('toolbar.pushDefault')}</span>
                  </button>

                  <button
                    type="button"
                    className="menu-action-item"
                    onClick={() => {
                      setPushMenu(null);
                      void runOperation('pushTag', [], '--tags');
                    }}
                    disabled={!!operation}
                    title={t('toolbar.pushAllTagsTitle')}
                  >
                    <Tag size={13} />
                    <span>{t('toolbar.pushAllTags')}</span>
                  </button>

                  <button
                    type="button"
                    className="menu-action-item menu-action-danger"
                    onClick={() => {
                      setPushMenu(null);
                      void runOperation('forcePushWithLease');
                    }}
                    disabled={!!operation}
                    title={t('toolbar.forcePushWithLeaseTitle')}
                  >
                    <ShieldAlert size={14} />
                    <div className="menu-action-text-col">
                      <span>{t('toolbar.forcePushWithLease')}</span>
                      <small>{t('toolbar.forcePushDesc')}</small>
                    </div>
                  </button>
                </div>,
                document.body
              )}
          </header>

          <InProgressBanner />

          <PanelGroup
            ref={workspaceRef}
            direction="horizontal"
            onLayout={(layout) => {
              if (focused || switchingLayoutRef.current || layoutMode.current !== diffMode || layout.length !== 3 || !layout[0] || !layout[2]) return;
              if (!sizing.current) return;
              layouts.current[diffMode] = layout;
              saveLayout(diffMode === 'split' ? LAYOUT_KEY + ':split' : LAYOUT_KEY, layout);
            }}
            className="workspace"
          >
            <Panel defaultSize={initialLayout[0]} minSize={minHistory} collapsible={expandedDiff} inert={expandedDiff}>
              <ComfortableRows.Provider value={comfortable}><GraphPanel expanded={historyFocus} onExpand={() => setHistoryFocus(!historyFocus)} /></ComfortableRows.Provider>
            </Panel>
            <PanelResizeHandle {...handleProps} disabled={focused} onDoubleClick={resetLayout} className={`resize-handle ${focused ? 'is-hidden' : ''}`} />
            <Panel
              defaultSize={initialLayout[1]}
              minSize={filesHidden ? 0 : minFiles}
              maxSize={filesHidden ? 0 : 100}
              inert={filesHidden}
            >
              <aside className="files-column">
                <ComfortableRows.Provider value={comfortable}><FilesPanel /></ComfortableRows.Provider>
                {filesTab !== 'explorer' && <CommitForm key={session.sessionId} />}
              </aside>
            </Panel>
            <PanelResizeHandle {...handleProps} disabled={filesHidden} onDoubleClick={resetLayout} className={`resize-handle ${filesHidden ? 'is-hidden' : ''}`} />
            <Panel defaultSize={initialLayout[2]} minSize={minDiff} collapsible={historyFocus} inert={historyFocus}>
              {diffMounted || hasActiveDiffTarget ? (
                <Suspense fallback={<div className="diff-panel-loading" aria-busy="true" />}>
                  <DiffPanel />
                </Suspense>
              ) : (
                <EmptyDiff />
              )}
            </Panel>
          </PanelGroup>

          {isConsoleOpen && (
            <Suspense fallback={null}>
              <TerminalDrawer />
            </Suspense>
          )}
        </>
      )}

      {/* Footer Fixo com status, upstream e botões */}
      <footer className="app-footer">
        <div className="footer-left">
          <button type="button" className="footer-help-btn command-palette-button" title={t('app.commands') + ' (Ctrl+Shift+P)'} onClick={() => setPaletteOpen(true)}>
            <Command size={14} />
          </button>
          {(operation || refreshing) && <RefreshCw size={13} className="spin" />}
          <span role="status">
            {operation
              ? t(`operations.${operation}`)
              : refreshing
              ? t('app.updating')
              : t('app.ready')}
          </span>
          {session && (
            <button
              type="button"
              className="footer-help-btn"
              onClick={toggleConsole}
              title={`${t('console.toggleTitle')} (Ctrl+\`)`}
              aria-label={t('console.title')}
            >
              <SquareTerminal size={13} />
            </button>
          )}
        </div>

        <div className="footer-right">
          <NotificationHistory />
          <span className={session && hasSnapshot && !upstream ? 'upstream-missing' : 'tracking'} title={upstream ?? undefined}>
            {session && !hasSnapshot ? t('app.updating') : session && upstream
              ? t('app.tracking', { upstream })
              : session
              ? t('app.noUpstream')
              : tabCount > 0
              ? t('app.tabsOpen', { count: tabCount })
              : t('app.home')}
          </span>
          {canPublish && <button className="publish-button" disabled={!!operation} onClick={() => void publish()}>
            <Upload size={13} />{t('app.publish')}
          </button>}

          <button
            type="button"
            className="footer-help-btn"
            onClick={toggleSettings}
            title={`${t('settings.title')} (Ctrl+,)`}
            aria-label={t('settings.title')}
          >
            <Settings size={13} />
          </button>

          <button
            type="button"
            className="footer-help-btn"
            onClick={() => setShowShortcutsModal(true)}
            title={`${t('shortcuts.title')} (Ctrl+/ ou F1)`}
            aria-label={t('shortcuts.title')}
          >
            <HelpCircle size={13} />
          </button>
        </div>
      </footer>

      {/* Floating Toast Notification (bottom-left) */}
      {notice && (
        <div
          className={`notice-toast ${notice.category === 'success' ? 'notice-success' : 'notice-error'}`}
          role="status"
        >
          <div className="notice-header">
            <div className="notice-content">
              {notice.category === 'success' ? (
                <CheckCircle2 size={16} className="notice-icon-success" />
              ) : (
                <AlertCircle size={16} className="notice-icon-error" />
              )}
              <span className="notice-message">{notice.message}</span>
            </div>
            <button className="notice-close" onClick={dismissNotice} aria-label={t('app.closeNotice')}>
              <X size={14} />
            </button>
          </div>
          {'details' in notice && notice.details && (
            <details className="notice-expandable">
              <summary className="notice-summary">{t('app.details')}</summary>
              <pre className="notice-details">{notice.details}</pre>
            </details>
          )}
        </div>
      )}

      {/* Floating Update Toast Notification (bottom-right) */}
      <UpdateToast />

      {showNewBranchModal && (
        <Suspense fallback={null}>
          <NewBranchModal
            isOpen={showNewBranchModal}
            startPoint={branch ?? undefined}
            onClose={() => setShowNewBranchModal(false)}
            onSubmit={(params) => void runOperation('createBranch', [], JSON.stringify(params))}
          />
        </Suspense>
      )}

      {showStashModal && (
        <Suspense fallback={null}>
          <StashModal
            isOpen={showStashModal}
            onClose={() => setShowStashModal(false)}
            onSubmit={({ message, includeUntracked }) => {
              void runOperation(
                'stashPush',
                [],
                JSON.stringify({ message, include_untracked: includeUntracked })
              );
            }}
          />
        </Suspense>
      )}

      {showShortcutsModal && (
        <Suspense fallback={null}>
          <ShortcutsModal onClose={() => setShowShortcutsModal(false)} />
        </Suspense>
      )}

      <LoadOnFirstOpen open={settingsOpen}>
        <SettingsModal isOpen={settingsOpen} onClose={closeSettings} />
      </LoadOnFirstOpen>

      <LoadOnFirstOpen open={Boolean(fileHistoryPath)}>
        <FileHistoryModal filePath={fileHistoryPath} onClose={closeFileHistory} />
      </LoadOnFirstOpen>

      <LoadOnFirstOpen open={reflogOpen}>
        <ReflogModal isOpen={reflogOpen} onClose={closeReflog} />
      </LoadOnFirstOpen>

      <LoadOnFirstOpen open={remotesModalOpen}>
        <RemotesModal isOpen={remotesModalOpen} onClose={closeRemotesModal} />
      </LoadOnFirstOpen>
    </main>
  );
}
