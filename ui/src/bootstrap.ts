import { getBridge } from './lib/bridge';
import { applyTheme, getActiveThemeId, getThemeById } from './lib/theme';
import { getLanguage, setLanguage } from './i18n';
import { useAppStore } from './store/app';
import { useUpdatesStore } from './store/updates';

export function initializeAppearance() {
  try {
    applyTheme(getThemeById(getActiveThemeId()));
    setLanguage(getLanguage());
  } catch {}
}

export async function initializeApplication() {
  // Ensure saved theme and language are applied
  initializeAppearance();
  const params = new URLSearchParams(window.location.search);
  let repo = params.get('repo');
  let fixture = params.get('fixture');
  if (!repo && !fixture) {
    const options = await getBridge().startupOptions?.().catch(() => null);
    repo = options?.repo ?? null;
    fixture = options?.fixture ?? null;
  }
  if (fixture) {
    const { installFixtureAdapter, installUpdateDemoAdapter } = await import('./lib/fixtures');
    installFixtureAdapter(fixture);
    if (fixture === 'update-available' || params.get('updateDemo') === '1') {
      installUpdateDemoAdapter();
      void useUpdatesStore.getState().checkForUpdates({ manual: false });
    }
    if (fixture === 'welcome') return;
    await useAppStore.getState().openRepository('/home/demo/projects/Gitma');
    if (fixture === 'history') await useAppStore.getState().selectCommit('a91cf08032a');
    const state = useAppStore.getState();
    const file = fixture === 'history' ? state.commitFiles[0] : state.snapshot?.unstaged[0];
    if (file) await state.selectFile(file);
    if (fixture === 'split') state.setDiffMode('split');
    if (fixture !== 'clean' && fixture !== 'history') state.setCommitMessage('Refine repository workspace\n\nPreserve selections during background updates.');
    if (fixture === 'error') useAppStore.setState({ notice: { category: 'diverged', message: 'Push rejeitado: o remoto contém commits novos.', details: 'Fetch and review remote history before pushing.' } });
  } else if (repo) {
    await useAppStore.getState().openRepository(repo);
  } else {
    await useAppStore.getState().restoreSavedTabs();
  }
}
