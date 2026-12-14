import { expect, test } from '@playwright/test';

test('workspace text and essential icons retain contrast across bundled themes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?fixture=history');
  await page.getByTitle('Colunas do histórico').click();
  await page.getByRole('checkbox', {name: 'Hash'}).check();
  await page.getByRole('checkbox', {name: 'Data'}).check();
  await page.keyboard.press('Escape');
  await page.locator('.lists-graph-author').last().hover();
  await page.locator('.view-line').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const results = await page.evaluate(async () => {
    const module = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname === '/src/lib/theme.ts');
    if (!module) throw Error('Theme module not loaded');
    const { applyTheme, BUILTIN_THEMES } = await import(module.name);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const luminance = () => {
      const [r,g,b] = ctx.getImageData(0,0,1,1).data;
      const linear = (v: number) => v <= 10 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4;
      return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
    };
    const paint = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0,0,1,1);
    };
    const failures: string[] = [];
    const checks = [
      '.lists-graph-subject', '.lists-graph-author', '.lists-graph-date', '.lists-commit-hash',
      '.lists-header-col-msg span', '.lists-ref-tag', '.lists-ref-head', '.lists-ref-overflow',
      '.lists-header-count', '.lists-scope-btn', '.lists-file-name', '.file-stat-ins',
      '.file-stat-del', '.app-footer', '.sync-button', '.tab-title', '.files-mode-tab',
      '.path-label strong', '.mode-switch button', '.lists-search-input', '.history-expand',
    ];
    for (const theme of BUILTIN_THEMES) {
      applyTheme(theme);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (document.documentElement.dataset.theme !== theme.id) throw Error('Theme changed while sampling');
      for (const selector of checks) {
        for (const el of document.querySelectorAll<HTMLElement>(selector)) {
          if (!el.getBoundingClientRect().width || el.matches(':disabled')) continue;
          const ancestors: HTMLElement[] = [];
          for (let n: HTMLElement | null = el; n; n = n.parentElement) ancestors.unshift(n);
          for (const parent of ancestors) paint(getComputedStyle(parent).backgroundColor);
          const background = luminance();
          const fg = getComputedStyle(el, el.matches('input') ? '::placeholder' : null);
          paint(fg.color);
          const foreground = luminance();
          const ratio = (Math.max(background, foreground)+.05)/(Math.min(background, foreground)+.05);
          const threshold = el.querySelector('svg') && !el.innerText.trim() ? 3 : 4.5;
          if (ratio < threshold || ancestors.some(n => Number(getComputedStyle(n).opacity) < 1))
            failures.push(theme.id + ' ' + selector + ' ' + ratio.toFixed(2) + ' ' + fg.color);
        }
      }
    }
    return [...new Set(failures)];
  });
  expect(results).toEqual([]);
});
