import { useEffect, type RefObject } from 'react';
import { useI18n } from '../i18n';

export function useFoldLabels(host: RefObject<HTMLElement | null>, editorReadyNeeded: boolean) {
  const { t, language } = useI18n();
  // Monaco creates these overlays lazily and has no per-editor translation API.
  useEffect(() => {
    const root = host.current;
    if (!editorReadyNeeded || !root) return;
    const translate = (widget: Element) => {
      const above = widget.querySelector<HTMLElement>('.top');
      const below = widget.querySelector<HTMLElement>('.bottom');
      const unfold = widget.querySelector<HTMLElement>('.center a');
      if (above) above.title = t('diff.moreAbove');
      if (below) below.title = t('diff.moreBelow');
      if (unfold) unfold.title = t('diff.showAll');
      widget.querySelectorAll<HTMLElement>('.center span[title], .text').forEach(label => {
        const count = Number(label.textContent?.match(/^\d+/)?.[0]);
        if (!count) return;
        const text = t(count === 1 ? 'diff.hiddenOne' : 'diff.hiddenMany', { count });
        if (label.textContent !== text) label.textContent = text;
        if (label.hasAttribute('title')) label.title = t('diff.unfold');
      });
    };
    const selector = '.diff-hidden-lines-widget';
    root.querySelectorAll(selector).forEach(translate);
    const observer = new MutationObserver(records => {
      for (const record of records) {
        const widget = (record.target as Element).closest(selector);
        if (widget) translate(widget);
        else for (const node of record.addedNodes) {
          if (node instanceof Element && node.matches(selector)) translate(node);
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [editorReadyNeeded, language, t, host]);
}
