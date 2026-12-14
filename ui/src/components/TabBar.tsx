import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createPortal } from 'react-dom';
import {
  ArrowDownUp,
  Circle,
  TriangleAlert,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  FolderGit2,
  FolderOpen,
  Globe,
  History,
  List,
  Home,
  Loader2,
  Minus,
  Square,
  Palette,
  Plus,
  RotateCcw,
  Settings,
  Terminal,
  Edit2,
  X,
  XCircle,
} from 'lucide-react';
import { useAppStore, loadSavedGroupNames, saveOpenTabs } from '../store/app';
import { AccountSelector } from './AccountSelector';
import { useI18n } from '../i18n';
import type { TabItem } from '../lib/types';
import logoSvg from '../../logo.svg';

export const TAB_PRESET_COLORS = [
  { id: 'blue', color: '#3b82f6', label: 'Azul' },
  { id: 'emerald', color: '#10b981', label: 'Verde' },
  { id: 'purple', color: '#a855f7', label: 'Roxo' },
  { id: 'orange', color: '#f97316', label: 'Laranja' },
  { id: 'red', color: '#ef4444', label: 'Vermelho' },
  { id: 'amber', color: '#eab308', label: 'Amarelo' },
  { id: 'cyan', color: '#06b6d4', label: 'Ciano' },
  { id: 'pink', color: '#ec4899', label: 'Rosa' },
];

export function getGroupLabel(color: string | null | undefined, groupNames?: Record<string, string>, t?: (k: string, p?: any) => string): string {
  if (!color) return t ? t('tabs.noGroup') : 'Sem grupo';
  const custom = groupNames ? groupNames[color.toLowerCase()] : undefined;
  if (custom && custom.trim().length > 0) return custom.trim();
  const found = TAB_PRESET_COLORS.find((c) => c.color.toLowerCase() === color.toLowerCase());
  if (found) {
    return t ? t(`colors.${found.id}`) : found.label;
  }
  return t ? t('tabs.group') : 'Grupo';
}

export function getColorLabel(color: string | null | undefined, t?: (k: string, p?: any) => string): string {
  return getGroupLabel(color, loadSavedGroupNames(), t);
}

const COLLAPSED_COLORS_KEY = 'Gitma:collapsed-tab-colors';

function loadSavedCollapsedColors(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_COLORS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map((c: string) => String(c).toLowerCase())) : new Set();
  } catch {
    return new Set();
  }
}

function saveCollapsedColors(colors: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_COLORS_KEY, JSON.stringify(Array.from(colors)));
  } catch {
    // ignore
  }
}

export const TabBar = memo(function TabBar({ customTitle = false }: { customTitle?: boolean }) {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const activeSnapshot = useAppStore((s) => s.snapshot);
  const activeBranch = activeSnapshot?.branch;
  const openHome = useAppStore((s) => s.openHome);
  const switchTab = useAppStore((s) => s.switchTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const closeOtherTabs = useAppStore((s) => s.closeOtherTabs);
  const closeTabsToRight = useAppStore((s) => s.closeTabsToRight);
  const reorderTabs = useAppStore((s) => s.reorderTabs);
  const reorderTabsList = useAppStore((s) => s.reorderTabsList);
  const setTabName = useAppStore((s) => s.setTabName);
  const setTabColor = useAppStore((s) => s.setTabColor);
  const groupNames = useAppStore((s) => s.groupNames);
  const setGroupName = useAppStore((s) => s.setGroupName);
  const openRepository = useAppStore((s) => s.openRepository);
  const openSettings = useAppStore((s) => s.openSettings);
  const openReflog = useAppStore((s) => s.openReflog);
  const openRemotesModal = useAppStore((s) => s.openRemotesModal);
  const opening = useAppStore((s) => s.opening);
  const operation = useAppStore((s) => s.operation);
  const operationsBySession = useAppStore((s) => s.operationsBySession);
  const runOperation = useAppStore((s) => s.runOperation);
  const openTerminal = useAppStore((s) => s.openTerminal);
  const { t } = useI18n();

  const [editingGroupColor, setEditingGroupColor] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');
  const groupEditStartTimeRef = useRef(0);
  const lastGroupClickRef = useRef<{ color: string; time: number; x: number; y: number } | null>(null);

  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTabName, setEditingTabName] = useState('');
  const editStartTimeRef = useRef(0);
  const lastTabClickRef = useRef<{ id: string; time: number; x: number; y: number } | null>(null);

  const tabListRef = useRef<HTMLDivElement>(null);
  const tabPickerRef = useRef<HTMLDialogElement>(null);
  const [tabQuery, setTabQuery] = useState<string | null>(null);

  const [slidingIndex, setSlidingIndex] = useState<number | null>(null);
  const dragRef = useRef<{
    active: boolean;
    tabId: string;
    startIndex: number;
    currentIndex: number;
    startX: number;
    hasMoved: boolean;
  } | null>(null);

  const [draggingGroupIndex, setDraggingGroupIndex] = useState<number | null>(null);
  const groupDragRef = useRef<{
    active: boolean;
    groupIndex: number;
    startX: number;
    hasMoved: boolean;
  } | null>(null);
  const justGroupDraggedRef = useRef(false);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    tab: TabItem;
    index: number;
  } | null>(null);

  const [collapsedColors, setCollapsedColors] = useState<Set<string>>(() => loadSavedCollapsedColors());

  useLayoutEffect(() => {
    tabListRef.current?.querySelector('.tab-project.active, .tab-group-chip.active')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId, tabs.length, collapsedColors]);

  useEffect(() => {
    const list = tabListRef.current;
    if (!list) return;
    const scrollTabs = (event: WheelEvent) => {
      // Trackpads and Shift+wheel already scroll horizontally.
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      if (list.scrollWidth <= list.clientWidth) return;
      const step = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? list.clientWidth : 1;
      list.scrollLeft += event.deltaY * step;
      event.preventDefault();
    };
    list.addEventListener('wheel', scrollTabs, { passive: false });
    return () => list.removeEventListener('wheel', scrollTabs);
  }, []);

  const tabLabels = useMemo(() => {
    const labels = new Map<string, string>();
    const byName = new Map<string, TabItem[]>();
    for (const tab of tabs) {
      const namesakes = byName.get(tab.name) ?? [];
      namesakes.push(tab);
      byName.set(tab.name, namesakes);
    }
    for (const namesakes of byName.values()) {
      if (namesakes.length < 2) continue;
      const paths = namesakes.map(tab => tab.path.replaceAll('\\', '/').split('/').filter(Boolean));
      namesakes.forEach((tab, index) => {
        const parts = paths[index];
        let depth = 2;
        while (depth < parts.length && paths.some((other, i) =>
          i !== index && other.slice(-depth).join('/') === parts.slice(-depth).join('/'))) {
          depth++;
        }
        const pathLabel = parts.slice(-depth).join('/');
        labels.set(tab.id, parts.at(-1) === tab.name ? pathLabel : `${tab.name} · ${pathLabel}`);
      });
    }
    return labels;
  }, [tabs]);

  const toggleColorCollapse = (color: string) => {
    const key = color.toLowerCase();
    setCollapsedColors((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      saveCollapsedColors(next);
      return next;
    });
  };

  const collapseAllColors = () => {
    const all = new Set<string>();
    tabs.forEach((t) => {
      if (t.color) all.add(t.color.toLowerCase());
    });
    setCollapsedColors(all);
    saveCollapsedColors(all);
  };

  const expandAllColors = () => {
    const empty = new Set<string>();
    setCollapsedColors(empty);
    saveCollapsedColors(empty);
  };

  // Se a aba ativa mudar para uma aba de um grupo recolhido, expande automaticamente
  const prevActiveTabIdRef = useRef(activeTabId);
  useEffect(() => {
    if (activeTabId && activeTabId !== prevActiveTabIdRef.current && activeTabId !== 'home') {
      prevActiveTabIdRef.current = activeTabId;
      const activeTab = tabs.find((t) => t.id === activeTabId);
      if (activeTab?.color && collapsedColors.has(activeTab.color.toLowerCase())) {
        setCollapsedColors((prev) => {
          const next = new Set(prev);
          next.delete(activeTab.color!.toLowerCase());
          saveCollapsedColors(next);
          return next;
        });
      }
    } else {
      prevActiveTabIdRef.current = activeTabId;
    }
  }, [activeTabId, tabs, collapsedColors]);


  const justDraggedRef = useRef(false);

  const handlePointerDown = (e: React.PointerEvent, index: number, tab: TabItem) => {
    // Botão do meio do mouse (e.button === 1): fecha imediatamente a aba
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      void closeTab(tab.id);
      return;
    }

    // Apenas botão esquerdo para seleção e deslize
    if (e.button !== 0) return;

    // Se o clique foi no botão de fechar, não inicia arraste
    if ((e.target as HTMLElement).closest('.tab-close')) return;

    // Se for double click (e.detail === 2 ou 2 cliques rápidos dentro de 450ms), ativa modo de edição
    const now = Date.now();
    const last = lastTabClickRef.current;
    const xDist = (Number.isFinite(e.clientX) && Number.isFinite(last?.x)) ? Math.abs(e.clientX - last!.x) : 0;
    const yDist = (Number.isFinite(e.clientY) && Number.isFinite(last?.y)) ? Math.abs(e.clientY - last!.y) : 0;
    const isDoubleClick =
      e.detail === 2 ||
      (last !== null &&
        last.id === tab.id &&
        now - last.time < 450 &&
        xDist < 25 &&
        yDist < 25);

    lastTabClickRef.current = { id: tab.id, time: now, x: Number.isFinite(e.clientX) ? e.clientX : 0, y: Number.isFinite(e.clientY) ? e.clientY : 0 };

    if (isDoubleClick) {
      lastTabClickRef.current = null;
      e.preventDefault();
      e.stopPropagation();
      editStartTimeRef.current = now;
      setEditingTabId(tab.id);
      setEditingTabName(tab.name);
      return;
    }

    dragRef.current = {
      active: true,
      tabId: tab.id,
      startIndex: index,
      currentIndex: index,
      startX: e.clientX,
      hasMoved: false,
    };

    let moveRafId: number | null = null;
    let latestClientX = e.clientX;

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!dragRef.current || !dragRef.current.active) return;
      latestClientX = moveEvent.clientX;
      const deltaX = latestClientX - dragRef.current.startX;

      if (!dragRef.current.hasMoved && Math.abs(deltaX) > 6) {
        dragRef.current.hasMoved = true;
        setSlidingIndex(dragRef.current.currentIndex);
      }

      if (dragRef.current.hasMoved && moveRafId === null) {
        moveRafId = requestAnimationFrame(() => {
          moveRafId = null;
          if (!dragRef.current?.active || !tabListRef.current) return;
          const tabElements = tabListRef.current.querySelectorAll<HTMLElement>('.tab-project');
          for (let i = 0; i < tabElements.length; i++) {
            const rect = tabElements[i].getBoundingClientRect();
            if (latestClientX >= rect.left && latestClientX <= rect.right) {
              const targetIdx = Number(tabElements[i].dataset.tabIndex);
              if (!Number.isNaN(targetIdx) && targetIdx !== dragRef.current.currentIndex) {
                reorderTabs(dragRef.current.currentIndex, targetIdx, { persist: false });
                dragRef.current.currentIndex = targetIdx;
                setSlidingIndex(targetIdx);
              }
              break;
            }
          }
        });
      }
    };

    const onPointerUp = () => {
      if (moveRafId !== null) {
        cancelAnimationFrame(moveRafId);
        moveRafId = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      if (!dragRef.current) return;
      const { hasMoved, tabId } = dragRef.current;
      dragRef.current = null;
      setSlidingIndex(null);

      if (hasMoved) {
        justDraggedRef.current = true;
        const st = useAppStore.getState();
        saveOpenTabs(st.tabs.map((t) => t.path), st.activeTabId);
      } else {
        void switchTab(tabId);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  // Agrupa abas consecutivas com a mesma cor
  interface TabGroup {
    key: string;
    color: string | null;
    tabs: Array<{ tab: TabItem; index: number }>;
  }

  function reorderTabsByGroup(
    allTabs: TabItem[],
    sourceGroupIndex: number,
    targetGroupIndex: number,
    allGroups: TabGroup[]
  ): TabItem[] {
    if (sourceGroupIndex === targetGroupIndex) return allTabs;
    const srcGroup = allGroups[sourceGroupIndex];
    const dstGroup = allGroups[targetGroupIndex];
    if (!srcGroup || !dstGroup) return allTabs;

    const srcTabIds = new Set(srcGroup.tabs.map((t) => t.tab.id));
    const remaining = allTabs.filter((t) => !srcTabIds.has(t.id));
    const srcTabs = srcGroup.tabs.map((t) => t.tab);

    const dstTabIds = dstGroup.tabs.map((t) => t.tab.id);
    if (sourceGroupIndex < targetGroupIndex) {
      const lastDstId = dstTabIds[dstTabIds.length - 1];
      const idx = remaining.findIndex((t) => t.id === lastDstId);
      const insertAt = idx === -1 ? remaining.length : idx + 1;
      return [...remaining.slice(0, insertAt), ...srcTabs, ...remaining.slice(insertAt)];
    } else {
      const firstDstId = dstTabIds[0];
      const idx = remaining.findIndex((t) => t.id === firstDstId);
      const insertAt = idx === -1 ? 0 : idx;
      return [...remaining.slice(0, insertAt), ...srcTabs, ...remaining.slice(insertAt)];
    }
  }

  const handleGroupPointerDown = (
    e: React.PointerEvent,
    groupIndex: number,
    groupColor?: string | null,
    colorLabel?: string
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.tab-group-name-input')) return;

    const now = Date.now();
    const last = lastGroupClickRef.current;
    const xDist = (Number.isFinite(e.clientX) && Number.isFinite(last?.x)) ? Math.abs(e.clientX - last!.x) : 0;
    const yDist = (Number.isFinite(e.clientY) && Number.isFinite(last?.y)) ? Math.abs(e.clientY - last!.y) : 0;
    const isDoubleClick =
      e.detail === 2 ||
      (last !== null &&
        groupColor &&
        last.color === groupColor &&
        now - last.time < 450 &&
        xDist < 25 &&
        yDist < 25);

    if (groupColor) {
      lastGroupClickRef.current = { color: groupColor, time: now, x: Number.isFinite(e.clientX) ? e.clientX : 0, y: Number.isFinite(e.clientY) ? e.clientY : 0 };
    }

    if (isDoubleClick) {
      lastGroupClickRef.current = null;
      e.preventDefault();
      e.stopPropagation();
      if (groupColor) {
        groupEditStartTimeRef.current = now;
        setEditingGroupColor(groupColor);
        setEditingGroupName(colorLabel ?? '');
      }
      return;
    }

    groupDragRef.current = {
      active: true,
      groupIndex,
      startX: e.clientX,
      hasMoved: false,
    };

    let groupRafId: number | null = null;
    let latestGroupX = e.clientX;

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!groupDragRef.current || !groupDragRef.current.active) return;
      latestGroupX = moveEvent.clientX;
      const deltaX = latestGroupX - groupDragRef.current.startX;

      if (!groupDragRef.current.hasMoved && Math.abs(deltaX) > 6) {
        groupDragRef.current.hasMoved = true;
        setDraggingGroupIndex(groupDragRef.current.groupIndex);
      }

      if (groupDragRef.current.hasMoved && groupRafId === null) {
        groupRafId = requestAnimationFrame(() => {
          groupRafId = null;
          if (!groupDragRef.current?.active || !tabListRef.current) return;
          const groupElements = tabListRef.current.querySelectorAll<HTMLElement>('[data-group-index]');
          for (let i = 0; i < groupElements.length; i++) {
            const rect = groupElements[i].getBoundingClientRect();
            if (latestGroupX >= rect.left && latestGroupX <= rect.right) {
              const targetGroupIdx = Number(groupElements[i].dataset.groupIndex);
              if (!Number.isNaN(targetGroupIdx) && targetGroupIdx !== groupDragRef.current.groupIndex) {
                const curTabs = useAppStore.getState().tabs;
                const curGroups: TabGroup[] = [];
                curTabs.forEach((tab, idx) => {
                  const prev = curGroups[curGroups.length - 1];
                  if (prev && prev.color && tab.color && prev.color.toLowerCase() === tab.color.toLowerCase()) {
                    prev.tabs.push({ tab, index: idx });
                  } else {
                    curGroups.push({ key: `${tab.color ?? 'none'}-${idx}`, color: tab.color ?? null, tabs: [{ tab, index: idx }] });
                  }
                });

                const newTabs = reorderTabsByGroup(curTabs, groupDragRef.current.groupIndex, targetGroupIdx, curGroups);
                reorderTabsList(newTabs, { persist: false });
                groupDragRef.current.groupIndex = targetGroupIdx;
                setDraggingGroupIndex(targetGroupIdx);
              }
              break;
            }
          }
        });
      }
    };

    const onPointerUp = () => {
      if (groupRafId !== null) {
        cancelAnimationFrame(groupRafId);
        groupRafId = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      if (!groupDragRef.current) return;
      const { hasMoved } = groupDragRef.current;
      groupDragRef.current = null;
      setDraggingGroupIndex(null);

      if (hasMoved) {
        justGroupDraggedRef.current = true;
        const st = useAppStore.getState();
        saveOpenTabs(st.tabs.map((t) => t.path), st.activeTabId);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const groups = useMemo<TabGroup[]>(() => {
    const result: TabGroup[] = [];
    tabs.forEach((tab, index) => {
      const prevGroup = result[result.length - 1];
      if (
        prevGroup &&
        prevGroup.color &&
        tab.color &&
        prevGroup.color.toLowerCase() === tab.color.toLowerCase()
      ) {
        prevGroup.tabs.push({ tab, index });
      } else {
        result.push({
          key: `${tab.color ?? 'none'}-${index}`,
          color: tab.color ?? null,
          tabs: [{ tab, index }],
        });
      }
    });
    return result;
  }, [tabs]);

  const query = tabQuery?.trim().toLowerCase() ?? '';
  const pickerGroups = tabQuery === null ? [] : groups.map(group => ({
    ...group,
    tabs: group.tabs.filter(({ tab }) => {
      const branch = tab.id === activeTabId ? activeBranch : tab.snapshot?.branch;
      return !query || [tab.name, tab.path, branch].some(value => value?.toLowerCase().includes(query));
    }),
  })).filter(group => group.tabs.length > 0);

  return (
    <nav className="tab-bar" aria-label="Abas de projetos" onMouseDown={event => {
      if (!customTitle || event.button !== 0) return;
      const target = event.target as HTMLElement;
      if (!target.matches('.tab-list, .tab-bar, .window-drag') && !target.closest('.tab-bar-brand')) return;
      event.preventDefault();
      const nativeWindow = getCurrentWindow();
      if (event.detail === 2) void nativeWindow.toggleMaximize();
      else void nativeWindow.startDragging();
    }}>
      {/* 1. Logo Gitma à esquerda */}
      <div className="tab-bar-brand" title="Gitma">
        <img src={logoSvg} alt="Gitma" className="brand-icon" />
      </div>



      {/* 2. Aba Início */}
      <button
        type="button"
        className={`tab-item tab-home ${activeTabId === 'home' ? 'active' : ''}`}
        onClick={() => openHome()}
        title={t('tabs.home')}
        aria-label={t('tabs.home')}
      >
        <Home size={14} className="tab-icon" />
        <span className="tab-title">{t('tabs.home')}</span>
      </button>



      {/* 3. Lista de Abas e Grupos de Repositórios */}
      <div className="tab-list" ref={tabListRef}>
        {groups.map((group, groupIndex) => {
          const isCollapsed = group.color ? collapsedColors.has(group.color.toLowerCase()) : false;
          const colorLabel = getGroupLabel(group.color, groupNames, t);
          const hasMultiple = group.tabs.length > 1;
          const isEditing = editingGroupColor === group.color;

          // Se o grupo está recolhido:
          if (group.color && isCollapsed) {
            const activeTabInGroup = group.tabs.find((t) => t.tab.id === activeTabId);
            const isActive = !!activeTabInGroup;

            return (
              <button
                key={`collapsed-${group.key}`}
                data-group-index={groupIndex}
                type="button"
                className={`tab-group-chip collapsed ${isActive ? 'active' : ''} ${draggingGroupIndex === groupIndex ? 'is-group-dragging' : ''}`}
                style={{
                  backgroundColor: isActive ? `${group.color}2e` : `${group.color}1c`,
                  borderColor: isActive ? group.color : `${group.color}50`,
                }}
                onPointerDown={(e) => handleGroupPointerDown(e, groupIndex, group.color, colorLabel)}
                onClick={(e) => {
                  if (justGroupDraggedRef.current) {
                    justGroupDraggedRef.current = false;
                    return;
                  }
                  if (isEditing) return;
                  if (e.detail >= 2) return;
                  toggleColorCollapse(group.color!);
                  if (activeTabInGroup) {
                    void switchTab(activeTabInGroup.tab.id);
                  } else if (group.tabs[0]) {
                    void switchTab(group.tabs[0].tab.id);
                  }
                }}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (group.color) {
                    groupEditStartTimeRef.current = Date.now();
                    setEditingGroupColor(group.color);
                    setEditingGroupName(colorLabel);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const targetTab = activeTabInGroup?.tab ?? group.tabs[0]?.tab;
                  if (targetTab) {
                    setContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      tab: targetTab,
                      index: group.tabs[0].index,
                    });
                  }
                }}
                title={`${t('tabs.group')} ${colorLabel} (${group.tabs.length}):\n${group.tabs.map((t) => t.tab.name).join('\n')}`}
                aria-label={t('tabs.expandGroupAria', { name: colorLabel })}
              >
                <span
                  className="tab-group-chip-dot"
                  style={{ backgroundColor: group.color }}
                />
                {isEditing ? (
                  <input
                    ref={(input) => {
                      if (input) {
                        requestAnimationFrame(() => {
                          if (input && document.activeElement !== input) {
                            input.focus();
                            input.select();
                          }
                        });
                      }
                    }}
                    type="text"
                    className="tab-group-name-input"
                    value={editingGroupName}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onMouseUp={(e) => e.stopPropagation()}
                    onChange={(e) => setEditingGroupName(e.target.value)}
                    onBlur={() => {
                      if (Date.now() - groupEditStartTimeRef.current < 200) {
                        return;
                      }
                      if (group.color) {
                        setGroupName(group.color, editingGroupName);
                      }
                      setEditingGroupColor(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.stopPropagation();
                        if (group.color) {
                          setGroupName(group.color, editingGroupName);
                        }
                        setEditingGroupColor(null);
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEditingGroupColor(null);
                      }
                    }}
                    title={t('tabs.renameHint')}
                    aria-label={t('tabs.groupNameAria')}
                  />
                ) : (
                  <span
                    className="tab-group-chip-name"
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (group.color) {
                        groupEditStartTimeRef.current = Date.now();
                        setEditingGroupColor(group.color);
                        setEditingGroupName(colorLabel);
                      }
                    }}
                    title={t('tabs.doubleClickToRename')}
                  >
                    {colorLabel} ({group.tabs.length})
                  </span>
                )}
                {activeTabInGroup && (
                  <span className="tab-group-chip-active-tab" title={t('tabs.activeTabInGroup', { name: activeTabInGroup.tab.name })}>
                    {activeTabInGroup.tab.name}
                  </span>
                )}
                <ChevronRight size={12} className="tab-group-chip-icon" />
              </button>
            );
          }

          // Se o grupo está expandido:
          return (
            <div key={`group-${group.key}`} data-group-index={groupIndex} className="tab-group-wrapper">
              {group.color && hasMultiple && (
                <button
                  type="button"
                  className={`tab-group-chip expanded ${draggingGroupIndex === groupIndex ? 'is-group-dragging' : ''}`}
                  style={{
                    backgroundColor: `${group.color}18`,
                    borderColor: `${group.color}40`,
                  }}
                  onPointerDown={(e) => handleGroupPointerDown(e, groupIndex, group.color, colorLabel)}
                  onClick={(e) => {
                    if (justGroupDraggedRef.current) {
                      justGroupDraggedRef.current = false;
                      return;
                    }
                    if (isEditing) return;
                    if (e.detail >= 2) return;
                    toggleColorCollapse(group.color!);
                  }}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (group.color) {
                      groupEditStartTimeRef.current = Date.now();
                      setEditingGroupColor(group.color);
                      setEditingGroupName(colorLabel);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (group.tabs[0]) {
                      setContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        tab: group.tabs[0].tab,
                        index: group.tabs[0].index,
                      });
                    }
                  }}
                  title={t('tabs.groupTooltip', { name: colorLabel, count: group.tabs.length })}
                  aria-label={t('tabs.collapseGroupAria', { name: colorLabel })}
                >
                  <span
                    className="tab-group-chip-dot"
                    style={{ backgroundColor: group.color }}
                  />
                  {isEditing ? (
                    <input
                      ref={(input) => {
                        if (input) {
                          requestAnimationFrame(() => {
                            if (input && document.activeElement !== input) {
                              input.focus();
                              input.select();
                            }
                          });
                        }
                      }}
                      type="text"
                      className="tab-group-name-input"
                      value={editingGroupName}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      onMouseUp={(e) => e.stopPropagation()}
                      onChange={(e) => setEditingGroupName(e.target.value)}
                      onBlur={() => {
                        if (Date.now() - groupEditStartTimeRef.current < 200) {
                          return;
                        }
                        if (group.color) {
                          setGroupName(group.color, editingGroupName);
                        }
                        setEditingGroupColor(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.stopPropagation();
                          if (group.color) {
                            setGroupName(group.color, editingGroupName);
                          }
                          setEditingGroupColor(null);
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setEditingGroupColor(null);
                        }
                      }}
                      title={t('tabs.renameHint')}
                      aria-label={t('tabs.groupNameAria')}
                    />
                  ) : (
                    <span
                      className="tab-group-chip-name"
                      onDoubleClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (group.color) {
                          groupEditStartTimeRef.current = Date.now();
                          setEditingGroupColor(group.color);
                          setEditingGroupName(colorLabel);
                        }
                      }}
                      title={t('tabs.doubleClickToRename')}
                    >
                      {colorLabel} ({group.tabs.length})
                    </span>
                  )}
                  <ChevronLeft size={12} className="tab-group-chip-icon" />
                </button>
              )}

              {group.tabs.map(({ tab, index }) => {
                const isActive = tab.id === activeTabId;
                const branch = isActive ? activeBranch : tab.snapshot?.branch;
                const label = tabLabels.get(tab.id) ?? tab.name;
                const snapshot = isActive ? activeSnapshot : tab.snapshot;
                const dirty = snapshot && (snapshot.staged.length > 0 || snapshot.unstaged.length > 0);
                const status = snapshot?.conflicted ? t('files.status.conflicted') : dirty ? t('files.localChanges') : '';
                const sync = [snapshot?.behind && `↓ ${snapshot.behind}`, snapshot?.ahead && `↑ ${snapshot.ahead}`].filter(Boolean).join(' ');
                const tooltip = [label, label !== tab.name && tab.name, tab.color && colorLabel, branch, tab.path, status, sync, t('tabs.middleClickClose')].filter(Boolean).join('\n');
                const isSliding = slidingIndex === index;
                const tabOperation = isActive
                  ? (operation ?? operationsBySession?.[tab.session.sessionId] ?? null)
                  : (operationsBySession?.[tab.session.sessionId] ?? null);

                return (
                  <div
                    key={tab.id}
                    data-tab-index={index}
                    role="button"
                    aria-current={isActive ? 'page' : undefined}
                    tabIndex={0}
                    onClick={(e) => {
                      if (editingTabId === tab.id) return;
                      if (justDraggedRef.current) {
                        justDraggedRef.current = false;
                        return;
                      }
                      if (e.detail >= 2) return;
                      void switchTab(tab.id);
                    }}
                    onDoubleClick={(e) => {
                      if ((e.target as HTMLElement).closest('.tab-close')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      editStartTimeRef.current = Date.now();
                      setEditingTabId(tab.id);
                      setEditingTabName(tab.name);
                    }}
                    onPointerDown={(e) => handlePointerDown(e, index, tab)}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        e.stopPropagation();
                        void closeTab(tab.id);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        e.stopPropagation();
                        void closeTab(tab.id);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        tab,
                        index,
                      });
                    }}
                    className={`tab-item tab-project ${isActive ? 'active' : ''} ${isSliding ? 'is-sliding' : ''}`}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void switchTab(tab.id);
                      }
                    }}
                    title={tooltip}
                  >
                    {/* Ponto colorido de grupo */}
                    {tab.color ? (
                      <span
                        className="tab-color-dot" hidden={hasMultiple}
                        style={{ backgroundColor: tab.color }}
                        title={colorLabel || t('tabs.coloredGroup')}
                      />
                    ) : (
                      <FolderGit2 size={13} className="tab-icon" />
                    )}

                    {editingTabId === tab.id ? (
                      <input
                        ref={(input) => {
                          if (input) {
                            requestAnimationFrame(() => {
                              if (input && document.activeElement !== input) {
                                input.focus();
                                input.select();
                              }
                            });
                          }
                        }}
                        type="text"
                        className="tab-name-input"
                        value={editingTabName}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onMouseUp={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingTabName(e.target.value)}
                        onBlur={() => {
                          if (Date.now() - editStartTimeRef.current < 200) {
                            return;
                          }
                          setTabName(tab.id, editingTabName);
                          setEditingTabId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.stopPropagation();
                            setTabName(tab.id, editingTabName);
                            setEditingTabId(null);
                          } else if (e.key === 'Escape') {
                            e.stopPropagation();
                            setEditingTabId(null);
                          }
                        }}
                        title={t('tabs.renameHint')}
                        aria-label={t('tabs.tabNameAria')}
                      />
                    ) : (
                      <span
                        className="tab-title"
                        onDoubleClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          editStartTimeRef.current = Date.now();
                          setEditingTabId(tab.id);
                          setEditingTabName(tab.name);
                        }}
                        title={`${tooltip}\n${t('tabs.doubleClickToRename')}`}
                      >
                        {label}
                      </span>
                    )}

                    {(status || sync) && (
                      <span className="tab-state" title={[status, sync].filter(Boolean).join(' · ')}>
                        {snapshot?.conflicted ? <TriangleAlert className="conflict" size={14} aria-label={status} />
                          : dirty ? <Circle className="dirty" size={7} aria-label={status} /> : null}
                        {sync && <ArrowDownUp size={12} aria-label={sync} />}
                      </span>
                    )}
                    {tabOperation && (
                      <span
                        className="tab-op-indicator"
                        title={t(`operations.${tabOperation}`)}
                        aria-label={t(`operations.${tabOperation}`)}
                      >
                        <Loader2 size={11} className="spin" aria-hidden="true" />
                      </span>
                    )}

                    <button
                      type="button"
                      className="tab-close"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeTab(tab.id);
                      }}
                      title={t('tabs.close')}
                      aria-label={t('tabs.closeTabAria', { name: tab.name })}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}

        {/* Botão para Nova Aba / Abrir Repositório */}
        <button
          type="button"
          className="tab-new"
          onClick={() => void openRepository()}
          disabled={opening}
          title={t('tabs.newTab')}
          aria-label={t('tabs.newTab')}
        >
          <Plus size={14} />
        </button>
      </div>

      {tabs.length > 0 && (
        <button
          type="button"
          className="tab-bar-action-btn tab-picker-trigger"
          title={t('tabs.allTabs')}
          aria-label={t('tabs.allTabs')}
          aria-haspopup="dialog"
          onClick={() => {
            setTabQuery('');
            tabPickerRef.current?.showModal();
          }}
        >
          <List size={16} />
        </button>
      )}

      <dialog
        className="tab-picker"
        ref={tabPickerRef}
        onClose={() => setTabQuery(null)}
        aria-label={t('tabs.allTabs')}
        onClick={(event) => {
          if (event.target === event.currentTarget) tabPickerRef.current?.close();
        }}
      >
        <div className="tab-picker-content">
          <input
            autoFocus
            type="search"
            className="modal-input"
            aria-label={t('tabs.findTab')}
            placeholder={t('tabs.findTab')}
            value={tabQuery ?? ''}
            onChange={event => setTabQuery(event.target.value)}
          />
          <div className="tab-picker-results">
            {pickerGroups.length === 0 && <p>{t('tabs.noMatchingTabs')}</p>}
            {pickerGroups.map(group => (
              <div key={group.key}>
                {group.color && <p>{getGroupLabel(group.color, groupNames, t)}</p>}
                {group.tabs.map(({ tab }) => {
                  const isActive = tab.id === activeTabId;
                  const branch = isActive ? activeBranch : tab.snapshot?.branch;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-current={isActive ? 'true' : undefined}
                      onClick={() => {
                        tabPickerRef.current?.close();
                        if (isActive && tab.color && collapsedColors.has(tab.color.toLowerCase())) {
                          toggleColorCollapse(tab.color);
                        }
                        void switchTab(tab.id);
                      }}
                    >
                      <strong>{tabLabels.get(tab.id) ?? tab.name}</strong>
                      {branch && <span className="tab-picker-branch">{branch}</span>}
                      <small>{tab.path}</small>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </dialog>

      <div className="tab-bar-right-actions">
        {activeTabId !== 'home' && (
          <>
            <AccountSelector />
            <button
              type="button"
              className="tab-bar-action-btn"
              onClick={openRemotesModal}
              title={t('remotes.title')}
              aria-label={t('remotes.title')}
            >
              <Globe size={15} />
            </button>
            <button
              type="button"
              className="tab-bar-action-btn"
              onClick={openReflog}
              title={t('reflog.title')}
              aria-label={t('reflog.title')}
            >
              <History size={15} />
            </button>
          </>
        )}
        <button
          type="button"
          className="tab-bar-action-btn"
          onClick={openSettings}
          title={t('settings.title')}
          aria-label={t('settings.title')}
        >
          <Settings size={15} />
        </button>
      </div>

      {customTitle && (
        <div className="window-controls">
          <div className="window-drag" />
          <button title={t('app.minimize')} onClick={() => void getCurrentWindow().minimize()}><Minus size={15} /></button>
          <button title={t('app.maximize')} onClick={() => void getCurrentWindow().toggleMaximize()}><Square size={12} /></button>
          <button title={t('app.closeWindow')} onClick={() => void getCurrentWindow().close()}><X size={16} /></button>
        </div>
      )}

      {/* Menu de Contexto da Aba */}
      {contextMenu && (
        <TabContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          tab={contextMenu.tab}
          index={contextMenu.index}
          tabs={tabs}
          collapsedColors={collapsedColors}
          groupNames={groupNames}
          onClose={() => setContextMenu(null)}
          setTabColor={setTabColor}
          toggleColorCollapse={toggleColorCollapse}
          setEditingGroupColor={setEditingGroupColor}
          setEditingGroupName={setEditingGroupName}
          setGroupName={setGroupName}
          closeTab={closeTab}
          closeOtherTabs={closeOtherTabs}
          closeTabsToRight={closeTabsToRight}
          expandAllColors={expandAllColors}
          collapseAllColors={collapseAllColors}
          setEditingTabId={setEditingTabId}
          setEditingTabName={setEditingTabName}
          onOpenTerminal={() => void openTerminal()}
          onOpenEditor={() => void runOperation('openEditor', [], '')}
          onRevealFile={() => void runOperation('revealFile', [], '')}
        />
      )}
    </nav>
  );
});

interface TabContextMenuProps {
  x: number;
  y: number;
  tab: TabItem;
  index: number;
  tabs: TabItem[];
  collapsedColors: Set<string>;
  groupNames: Record<string, string>;
  onClose: () => void;
  setTabColor: (id: string, color: string | null) => void;
  toggleColorCollapse: (color: string) => void;
  setEditingGroupColor: (color: string | null) => void;
  setEditingGroupName: (name: string) => void;
  setGroupName: (color: string, name: string | null) => void;
  closeTab: (id: string) => Promise<void>;
  closeOtherTabs: (id: string) => Promise<void>;
  closeTabsToRight: (id: string) => Promise<void>;
  expandAllColors: () => void;
  collapseAllColors: () => void;
  setEditingTabId: (id: string | null) => void;
  setEditingTabName: (name: string) => void;
  onOpenTerminal?: () => void;
  onOpenEditor?: () => void;
  onRevealFile?: () => void;
}

function TabContextMenu({
  x,
  y,
  tab,
  index,
  tabs,
  collapsedColors,
  groupNames,
  onClose,
  setTabColor,
  toggleColorCollapse,
  setEditingGroupColor,
  setEditingGroupName,
  setGroupName,
  closeTab,
  closeOtherTabs,
  closeTabsToRight,
  expandAllColors,
  collapseAllColors,
  setEditingTabId,
  setEditingTabName,
  onOpenTerminal,
  onOpenEditor,
  onRevealFile,
}: TabContextMenuProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({
    x: Math.max(8, Math.min(x, (typeof window !== 'undefined' ? window.innerWidth : 1000) - 230)),
    y: Math.max(8, Math.min(y + 4, (typeof window !== 'undefined' ? window.innerHeight : 800) - 380)),
  });

  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    let newX = x;
    let newY = y + 4;

    if (newX + rect.width > window.innerWidth - pad) {
      newX = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (newY + rect.height > window.innerHeight - pad) {
      if (y - rect.height >= pad) {
        newY = y - rect.height;
      } else {
        newY = Math.max(pad, window.innerHeight - rect.height - pad);
      }
    }
    newX = Math.max(pad, newX);
    newY = Math.max(pad, newY);

    setPos({ x: newX, y: newY });
  }, [x, y]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('contextmenu', handleOutside);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('contextmenu', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      className="tab-context-menu"
      style={{ left: `${pos.x}px`, top: `${pos.y}px`, zIndex: 99999 }}
      role="menu"
    >
      <div className="menu-header">
        <Palette size={12} />
        <span>{t('tabs.colorGroupHeader')}</span>
      </div>

      <div className="tab-color-picker">
        {TAB_PRESET_COLORS.map((c) => {
          const isSelected = tab.color === c.color;
          const colorName = t(`colors.${c.id}`) || c.label;
          return (
            <button
              key={c.id}
              type="button"
              className={`color-swatch ${isSelected ? 'selected' : ''}`}
              style={{ backgroundColor: c.color }}
              onClick={() => {
                setTabColor(tab.id, c.color);
                onClose();
              }}
              title={colorName}
              aria-label={t('tabs.setColorAria', { label: colorName })}
            >
              {isSelected && <Check size={11} color="#fff" />}
            </button>
          );
        })}
        <button
          type="button"
          className="color-swatch-clear"
          onClick={() => {
            setTabColor(tab.id, null);
            onClose();
          }}
          title={t('tabs.removeColor')}
          aria-label={t('tabs.removeColor')}
        >
          <X size={12} />
        </button>
      </div>

      <div className="menu-separator" />

      {tab.color && (
        <>
          <button
            type="button"
            className="menu-action-item"
            onClick={() => {
              toggleColorCollapse(tab.color!);
              onClose();
            }}
          >
            {collapsedColors.has(tab.color.toLowerCase()) ? (
              <>
                <ChevronRight size={13} />
                <span>{t('tabs.expandGroup', { name: getGroupLabel(tab.color, groupNames, t) })}</span>
              </>
            ) : (
              <>
                <ChevronLeft size={13} />
                <span>{t('tabs.collapseGroup', { name: getGroupLabel(tab.color, groupNames, t) })}</span>
              </>
            )}
          </button>

          <button
            type="button"
            className="menu-action-item"
            onClick={() => {
              const color = tab.color!;
              setEditingGroupColor(color);
              setEditingGroupName(getGroupLabel(color, groupNames, t));
              onClose();
            }}
          >
            <Edit2 size={13} />
            <span>{t('tabs.renameGroup', { name: getGroupLabel(tab.color, groupNames, t) })}</span>
          </button>

          {groupNames[tab.color.toLowerCase()] && (
            <button
              type="button"
              className="menu-action-item"
              onClick={() => {
                setGroupName(tab.color!, null);
                onClose();
              }}
            >
              <RotateCcw size={13} />
              <span>{t('tabs.restoreGroupName', { name: getColorLabel(tab.color, t) })}</span>
            </button>
          )}

          <button
            type="button"
            className="menu-action-item"
            onClick={() => {
              const color = tab.color!.toLowerCase();
              const tabsToClose = tabs.filter((t) => t.color?.toLowerCase() === color);
              tabsToClose.forEach((t) => void closeTab(t.id));
              onClose();
            }}
          >
            <XCircle size={13} />
            <span>{t('tabs.closeGroup')}</span>
          </button>

          <div className="menu-separator" />
        </>
      )}

      {collapsedColors.size > 0 ? (
        <button
          type="button"
          className="menu-action-item"
          onClick={() => {
            expandAllColors();
            onClose();
          }}
        >
          <ChevronRight size={13} />
          <span>{t('tabs.expandAllGroups')}</span>
        </button>
      ) : (
        <button
          type="button"
          className="menu-action-item"
          onClick={() => {
            collapseAllColors();
            onClose();
          }}
        >
          <ChevronLeft size={13} />
          <span>{t('tabs.collapseAllGroups')}</span>
        </button>
      )}

      <div className="menu-separator" />

      <button
        type="button"
        className="menu-action-item"
        onClick={() => {
          onClose();
          setEditingTabId(tab.id);
          setEditingTabName(tab.name);
        }}
      >
        <Edit2 size={13} />
        <span>{t('tabs.renameTab')}</span>
      </button>

      <button
        type="button"
        className="menu-action-item"
        onClick={() => {
          void closeTab(tab.id);
          onClose();
        }}
      >
        <X size={13} />
        <span>{t('tabs.close')}</span>
      </button>

      <button
        type="button"
        className="menu-action-item"
        disabled={tabs.length <= 1}
        onClick={() => {
          void closeOtherTabs(tab.id);
          onClose();
        }}
      >
        <XCircle size={13} />
        <span>{t('tabs.closeOther')}</span>
      </button>

      <button
        type="button"
        className="menu-action-item"
        disabled={index >= tabs.length - 1}
        onClick={() => {
          void closeTabsToRight(tab.id);
          onClose();
        }}
      >
        <span>{t('tabs.closeToRight')}</span>
      </button>

      <div className="menu-separator" />

      <button
        type="button"
        className="menu-action-item"
        onClick={() => {
          void navigator.clipboard.writeText(tab.path);
          onClose();
        }}
      >
        <Copy size={13} />
        <span>{t('tabs.copyPath')}</span>
      </button>

      {onOpenTerminal && (
        <button
          type="button"
          className="menu-action-item"
          onClick={() => {
            onClose();
            onOpenTerminal();
          }}
        >
          <Terminal size={13} />
          <span>{t('tabs.openTerminal')}</span>
        </button>
      )}

      {onOpenEditor && (
        <button
          type="button"
          className="menu-action-item"
          onClick={() => {
            onClose();
            onOpenEditor();
          }}
        >
          <Code2 size={13} />
          <span>{t('tabs.openEditor')}</span>
        </button>
      )}

      {onRevealFile && (
        <button
          type="button"
          className="menu-action-item"
          onClick={() => {
            onClose();
            onRevealFile();
          }}
        >
          <FolderOpen size={13} />
          <span>{t('tabs.revealFile')}</span>
        </button>
      )}
    </div>,
    document.body
  );
}
