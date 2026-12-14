import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import type { Session } from '../lib/types';
import { createHistoryRangeExtractor } from './historyRange';

const scrollPositions = new WeakMap<Session, { offset: number; selectedIndex: number }>();

export interface HistoryListHandle {
  scrollToIndex(index: number, options: { align: 'auto' }): void;
}

// Scroll changes the visible range, but rows that remain in it keep their
// content and position. Avoid rebuilding their refs, dates, icons and handlers.
const HistoryRow = memo(function HistoryRow({ item, isSelected, render }: {
  item: VirtualItem;
  isSelected: boolean;
  render: (item: VirtualItem, isSelected: boolean) => ReactNode;
}) {
  return render(item, isSelected);
}, (previous, next) => previous.render === next.render &&
  previous.isSelected === next.isSelected &&
  previous.item.key === next.item.key &&
  previous.item.index === next.item.index &&
  previous.item.start === next.item.start &&
  previous.item.end === next.item.end &&
  previous.item.size === next.item.size &&
  previous.item.lane === next.item.lane);

// Keep scroll updates inside the viewport so they do not render the whole panel,
// its menus, search controls and keyboard handlers on every scroll event.
export function VirtualHistoryList({
  ref, session, count, rowHeight, selectedIndex, pageKey, hasMore, loadMore, children,
}: {
  ref: Ref<HistoryListHandle>;
  session?: Session | null;
  count: number;
  rowHeight: number;
  selectedIndex: number;
  pageKey: string;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  children: (item: VirtualItem, isSelected: boolean) => ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const requestedPage = useRef<string | null>(null);
  const rangeExtractor = useMemo(createHistoryRangeExtractor, []);
  const [restored] = useState(() => {
    const saved = session && scrollPositions.get(session);
    return saved && saved.selectedIndex === selectedIndex && saved.offset < count * rowHeight ? saved : null;
  });
  const virtualizer = useVirtualizer({
    count,
    initialOffset: restored?.offset ?? 0,
    getScrollElement: () => viewportRef.current,
    estimateSize: () => rowHeight,
    rangeExtractor,
  });
  useImperativeHandle(ref, () => ({
    scrollToIndex: (index, options) => virtualizer.scrollToIndex(index, options),
  }), [virtualizer]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    return () => {
      if (session && viewport) scrollPositions.set(session, { offset: viewport.scrollTop, selectedIndex });
    };
  }, [session, selectedIndex]);

  // Restore the viewport even when the selection was scrolled out of view.
  const previousSelection = useRef(restored?.selectedIndex);
  useLayoutEffect(() => {
    if (selectedIndex >= 0 && previousSelection.current !== selectedIndex) {
      virtualizer.scrollToIndex(selectedIndex, { align: 'auto' });
    }
    previousSelection.current = selectedIndex;
  }, [selectedIndex, virtualizer]);

  useEffect(() => { virtualizer.measure(); }, [virtualizer, rowHeight]);
  const items = virtualizer.getVirtualItems();
  const lastIndex = items.at(-1)?.index ?? -1;
  useEffect(() => {
    if (hasMore && count > 1 && lastIndex >= count - 24 && requestedPage.current !== pageKey) {
      requestedPage.current = pageKey;
      void loadMore().finally(() => {
        // Permit a retry on the next scroll if the request failed or was invalidated.
        if (requestedPage.current === pageKey) requestedPage.current = null;
      });
    }
  }, [hasMore, count, lastIndex, pageKey, loadMore]);

  return (
    <div ref={viewportRef} className="lists-scroll" tabIndex={0} role="list" aria-label="Commits">
      <div className="lists-virtual-content" style={{ height: virtualizer.getTotalSize() }}>
        {items.map((item) => <HistoryRow key={item.key ?? item.index} item={item} isSelected={item.index === selectedIndex} render={children} />)}
      </div>
    </div>
  );
}
