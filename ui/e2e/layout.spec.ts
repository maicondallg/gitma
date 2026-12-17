import { expect, test } from '@playwright/test';

test('split, focus and file collapse preserve independent layouts', async ({ page }) => {
  await page.goto('/?fixture=history');
  const panels = page.locator('.workspace [data-panel-id]');
  const widths = () => panels.evaluateAll(nodes => nodes.map(node => node.clientWidth));
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  const initial = await widths();
  expect(initial[2]).toBeGreaterThan(630);
  await page.getByTitle('Lado a lado', { exact: true }).click();
  await expect.poll(async () => (await widths())[2]).toBeGreaterThan(initial[2] + 60);
  const split = await widths();
  await page.getByTitle('Expandir diff em tela cheia').click();
  await expect.poll(widths).toEqual([0, split[1], 1439 - split[1]]);
  await page.locator('.lists-file-select').filter({ hasText: 'theme.css' }).click();
  await expect(page.locator('.path-label')).toContainText('theme.css');
  await page.keyboard.press('Escape');
  await expect.poll(widths).toEqual(split);
  await page.getByTitle('Unificado', { exact: true }).click();
  await expect.poll(widths).toEqual(initial);
  await page.getByTitle('Recolher painel de arquivos').click();
  await expect.poll(async () => (await widths())[1]).toBe(0);
  const collapsed = await widths();
  await page.getByTitle('Expandir diff em tela cheia').click();
  await expect.poll(async () => (await widths())[1]).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect.poll(widths).toEqual(collapsed);
  await page.getByTitle('Mostrar painel de arquivos').click();
  await expect.poll(widths).toEqual(initial);
});

test('history references, columns, file filter and density controls', async ({ page }) => {
  await page.goto('/?fixture=history');
  await expect(page.locator('.lists-ref-head')).toHaveText('main');
  await page.locator('.lists-ref-overflow').first().click();
  await expect(page.locator('.custom-ref-popover')).toContainText('origin/main');
  await page.keyboard.press('Escape');
  await page.getByTitle('Colunas do histórico').click();
  await page.getByRole('checkbox', { name: 'Hash' }).check();
  await expect(page.locator('.lists-commit-hash').first()).toBeVisible();
  await page.getByTitle('Buscar arquivo por nome ou caminho...').click();
  await page.getByPlaceholder('Buscar arquivo por nome ou caminho...').fill('theme');
  await expect(page.locator('.lists-file-select')).toHaveCount(1);
  await expect(page.locator('.lists-file-select')).toContainText('theme.css');
  await page.keyboard.press('Escape');
  await expect(page.locator('.lists-file-select')).toHaveCount(2);
  await page.keyboard.press('Control+Shift+p');
  await page.getByRole('combobox', { name: 'Paleta de comandos' }).fill('confortável');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lists-graph-row').first()).toHaveCSS('height', '32px');
  await page.reload();
  await expect(page.locator('.lists-graph-row').first()).toHaveCSS('height', '32px');
  await expect(page.locator('.lists-commit-hash').first()).toBeVisible();
});

test('diff options and translated folds work with the Monaco editor', async ({ page }) => {
  await page.goto('/?fixture=history');
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  await page.evaluate(async () => {
    const module = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname === '/src/store/app.ts');
    if (!module) throw Error('Store not loaded');
    const { useAppStore } = await import(module.name);
    const preview = useAppStore.getState().preview;
    const shared = Array.from({ length: 32 }, (_, i) => 'const n' + i + ' = ' + i + ';').join('\n');
    useAppStore.setState({ preview: { ...preview, version: 'folds',
      original: shared + '\nconst version = "1.0.1";',
      modified: shared + '\nconst version = "1.1.0";' } });
  });
  await expect(page.locator('.diff-hidden-lines-widget').filter({ hasText: 'linhas ocultas' }).first()).toBeVisible();
  await page.getByTitle('Quebrar linhas').click();
  await page.getByTitle('Ignorar espaços no início e no fim das linhas').click();
  await page.reload();
  await expect(page.getByTitle('Quebrar linhas')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTitle('Ignorar espaços no início e no fim das linhas')).toHaveAttribute('aria-pressed', 'true');
});

test('filters restrict bulk actions and do not change the repository selection', async ({ page }) => {
  await page.goto('/?fixture=local');
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  await page.getByTitle('Buscar arquivo por nome ou caminho...').click();
  await page.getByPlaceholder('Buscar arquivo por nome ou caminho...').fill('prisma');
  await expect(page.locator('.lists-file-select')).toHaveCount(1);
  await expect(page.locator('.lists-group-header-actions')).toHaveCount(0);
  await expect(page.locator('.path-label')).toHaveText('src/app.ts');
  await page.keyboard.press('Escape');
  await expect(page.locator('.lists-group-header-actions')).toHaveCount(2);
});

test('saving a resized layout and toggling focus keeps the chosen widths across reloads', async ({ page }) => {
  await page.goto('/?fixture=history');
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  const panels = page.locator('.workspace [data-panel-id]');
  const widths = () => panels.evaluateAll(nodes => nodes.map(node => node.clientWidth));
  const initial = await widths();
  const handle = page.locator('.resize-handle').first();
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await widths())[0]).toBeLessThan(initial[0]);
  const resized = await widths();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('Gitma:panel-layout-v2') ?? '[]')[0] ?? 100)).toBeLessThan(36);
  await page.getByTitle('Expandir diff em tela cheia').click();
  await page.reload();
  await expect.poll(widths).toEqual(resized);
});

test('notifications are available after dismissal and can be cleared', async ({ page }) => {
  await page.goto('/?fixture=error');
  await page.getByRole('button', { name: 'Fechar aviso' }).click();
  await page.getByTitle('Notificações').click();
  const history = page.locator('#notifications');
  await expect(history).toBeVisible();
  await expect(history).toContainText('Push rejeitado');
  await history.getByRole('button', { name: 'Limpar' }).click();
  await expect(history).not.toContainText('Push rejeitado');
});

test('both editors wrap long lines when switching from unified to split', async ({ page }) => {
  await page.goto('/?fixture=history');
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  await page.evaluate(async () => {
    const module = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname === '/src/store/app.ts');
    if (!module) throw Error('Store not loaded');
    const { useAppStore } = await import(module.name);
    const preview = useAppStore.getState().preview;
    const long = 'name + '.repeat(20);
    useAppStore.setState({ preview: { ...preview, version: 'wrap',
      original: long + 'original', modified: long + 'modified' } });
  });
  await page.getByTitle('Lado a lado', { exact: true }).click();
  await page.getByTitle('Quebrar linhas').click();
  for (const side of ['original', 'modified']) {
    const lines = page.locator('.' + side + '-in-monaco-diff-editor .view-line');
    await expect.poll(() => lines.count()).toBeGreaterThan(2);
  }
});

test('clean workspace keeps selection explicit and preserves the draft across explorer and history', async ({ page }) => {
  await page.goto('/?fixture=clean');
  await expect(page.locator('.lists-files-panel').getByText('Nenhuma alteração local')).toBeVisible();
  await expect(page.locator('.commit-files-toolbar')).toHaveCount(0);
  await expect(page.locator('.diff-header')).toHaveText('Diferenças');
  await page.locator('#commit-message').fill('Rascunho\n\nDetalhes');
  await page.getByTitle('Expandir mensagem').click();
  await expect(page.locator('#commit-message')).toHaveAttribute('rows', '8');
  await page.getByText('Explorar arquivos', { exact: true }).click();
  await page.locator('.files-mode-tab').first().click();
  await expect(page.locator('#commit-message')).toHaveValue('Rascunho\n\nDetalhes');
  await page.getByText('Ver último commit').click();
  await expect(page.locator('.lists-graph-row[aria-current=true]')).toContainText('Refine repository');
  await page.locator('.lists-uncommitted-row').click();
  await expect(page.locator('#commit-message')).toHaveValue('Rascunho\n\nDetalhes');
  await expect(page.locator('.diff-header:visible')).toHaveText('Diferenças');
});

test('history focus restores custom widths and double-click restores defaults', async ({ page }) => {
  await page.goto('/?fixture=clean');
  const widths = () => page.locator('.workspace [data-panel-id]').evaluateAll(nodes => nodes.map(node => node.clientWidth));
  await expect(page.locator('.clean-icon')).toBeVisible();
  const initial = await widths();
  const handle = page.locator('.resize-handle').first();
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(widths).not.toEqual(initial);
  const resized = await widths();
  await page.getByTitle('Ampliar histórico').click();
  await expect.poll(widths).toEqual([1440, 0, 0]);
  await page.keyboard.press('Escape');
  await expect.poll(widths).toEqual(resized);
  await handle.dblclick();
  await expect.poll(widths).toEqual(initial);
});

test('branch menu includes remote refs outside history and cancelling publication does not run an operation', async ({ page }) => {
  await page.goto('/?fixture=clean');
  await page.locator('.branch-badge').click();
  await expect(page.locator('.branch-options')).toContainText('feature/diff');
  await page.locator('.branch-options input').fill('search');
  await expect(page.locator('.branch-results button')).toHaveText('origin/feature/search');
  await page.keyboard.press('Escape');
  await expect(page.locator('.branch-options')).toHaveCount(0);
  await page.evaluate(async () => {
    const module = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname === '/src/store/app.ts');
    if (!module) throw Error('Store not loaded');
    const { useAppStore } = await import(module.name);
    const { snapshot } = useAppStore.getState();
    useAppStore.setState({ snapshot: { ...snapshot, upstream: null }, runOperation: () => { throw Error('Unexpected operation'); } });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const dialog = page.waitForEvent('dialog').then(async d => { await d.dismiss(); return d.message(); });
  await page.getByText('Publicar branch').click();
  expect(await dialog).toContain('main');
  expect(errors).toEqual([]);
});

test('an unborn branch and a history search with no matches have distinct messages', async ({ page }) => {
  await page.goto('/?fixture=clean');
  await page.locator('.lists-history-search input').fill('abcd123missing');
  await expect(page.locator('.history-empty')).toHaveText('Nenhum commit encontrado');
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const module = performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname === '/src/store/app.ts');
    if (!module) throw Error('Store not loaded');
    const { useAppStore } = await import(module.name);
    useAppStore.setState({ history: { ...useAppStore.getState().history, rows: [] } });
  });
  await expect(page.locator('.lists-files-panel')).toContainText('Ainda não há commits');
  await expect(page.locator('.diff-panel')).toContainText('As diferenças aparecerão');
  await expect(page.getByText('Ver último commit')).toHaveCount(0);
});

test('a constrained window preserves preferred widths and keyboard access to truncated content', async ({ page }) => {
  await page.setViewportSize({ width: 911, height: 512 });
  await page.addInitScript(() => localStorage.setItem('Gitma:panel-layout-v2', '[36,20,44]'));
  await page.goto('/?fixture=clean');
  await expect(page.locator('.clean-icon')).toBeVisible();
  const row = page.locator('.lists-graph-row').nth(1);
  await row.focus();
  await expect(page.locator('.keyboard-tooltip')).toContainText('Refine repository workspace');
  expect(await page.evaluate(() => localStorage.getItem('Gitma:panel-layout-v2'))).toBe('[36,20,44]');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => page.locator('.workspace [data-panel-id]').nth(1).evaluate(node => node.clientWidth)).toBe(288);
});

test('dragging the splitter persists the user layout', async ({ page }) => {
  await page.goto('/?fixture=clean');
  const handle = page.locator('.resize-handle').first();
  const rect = (await handle.boundingBox())!;
  await page.mouse.move(rect.x + 0.5, rect.y + 90);
  await page.mouse.down();
  await page.mouse.move(rect.x - 45, rect.y + 90, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('Gitma:panel-layout-v2') || '[100]')[0])).toBeLessThan(35);
});

test('dragging either splitter past the file panel limit keeps files accessible', async ({ page }) => {
  await page.goto('/?fixture=history');
  const files = page.locator('.workspace [data-panel-id]').nth(1);
  for (const [index, target] of [[1, 80], [0, 1350]]) {
    const rect = (await page.locator('.resize-handle').nth(index).boundingBox())!;
    await page.mouse.move(rect.x + 0.5, rect.y + 90);
    await page.mouse.down();
    await page.mouse.move(target, rect.y + 90, { steps: 5 });
    await page.mouse.up();
    expect(await files.evaluate(panel => panel.clientWidth)).toBeGreaterThanOrEqual(238);
    await expect(files.locator('.lists-file-select').first()).toBeVisible();
  }
});

test('home tab has no horizontal overflow with long recent paths', async ({ page }) => {
  const longRecents = Array.from({ length: 8 }, (_, index) => ({
    path: `/home/maicon/Documentos/Doutorado/marca-packages/very-long-repository-path-name-for-overflow-check-project-${index}`,
    name: `very-long-repository-name-for-overflow-check-${index}`,
    lastOpened: Date.now() - index * 60_000,
  }));
  await page.addInitScript((recents) => {
    localStorage.setItem('Gitma:recent-repos', JSON.stringify(recents));
  }, longRecents);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 900, height: 700 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/?fixture=welcome');
    const home = page.locator('.home-tab-container');
    await expect(home).toBeVisible();
    await expect(page.locator('.recent-item').first()).toBeVisible();
    const homeOverflow = await home.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(homeOverflow).toBeLessThanOrEqual(0);
    const recentsOverflow = await page.locator('.recents-card').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(recentsOverflow).toBeLessThanOrEqual(0);
  }
});
