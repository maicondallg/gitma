import { useEffect, useRef } from 'react';

// Native titles cover pointer hover. Share one keyboard hint across virtual rows.
export function KeyboardTooltip() {
  const tooltip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hint = tooltip.current!;
    let timer: ReturnType<typeof setTimeout>;
    const hide = () => {
      clearTimeout(timer);
      hint.hidden = true;
    };
    const show = (event: FocusEvent) => {
      hide();
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.title || !target.matches(':focus-visible')) return;
      if (!target.matches('.tab-item,.branch-badge,.lists-graph-row,.lists-file-select,.path-label,.lists-commit-hash,.lists-ref-overflow')) return;
      timer = setTimeout(() => {
        if (document.activeElement !== target || !target.isConnected) return;
        hint.textContent = target.dataset.hint || target.title;
        hint.hidden = false;
        const bounds = target.getBoundingClientRect();
        hint.style.left = Math.max(8, Math.min(bounds.left, innerWidth - hint.offsetWidth - 8)) + 'px';
        hint.style.top = (bounds.bottom + hint.offsetHeight + 8 < innerHeight
          ? bounds.bottom + 4 : Math.max(4, bounds.top - hint.offsetHeight - 4)) + 'px';
      }, 350);
    };
    document.addEventListener('focusin', show);
    document.addEventListener('focusout', hide);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', hide, true);
    return () => {
      hide();
      document.removeEventListener('focusin', show);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('scroll', hide, true);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('keydown', hide, true);
    };
  }, []);
  return <div ref={tooltip} className="keyboard-tooltip" aria-hidden="true" hidden />;
}
