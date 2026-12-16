import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isStableVersion,
  setUpdaterAdapter,
  type AvailableUpdate,
  type UpdaterAdapter,
} from '../lib/updater';
import {
  SNOOZE_INTERVAL_MS,
  UPDATE_PREFS_KEY,
  evaluateScheduledUpdateTick,
  useUpdatesStore,
} from './updates';

function makeUpdate(
  version: string,
  overrides: Partial<AvailableUpdate> = {},
): AvailableUpdate {
  return {
    version,
    currentVersion: '0.1.16',
    date: '2026-12-16T12:00:00Z',
    body: `Release notes for ${version}`,
    downloadAndInstall: vi.fn(async (onProgress) => {
      onProgress({ event: 'Started', contentLength: 1000 });
      onProgress({ event: 'Progress', chunkLength: 500 });
      onProgress({ event: 'Finished' });
    }),
    close: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('useUpdatesStore', () => {
  beforeEach(() => {
    localStorage.clear();
    setUpdaterAdapter(null);
    useUpdatesStore.getState().resetForTests();
  });

  afterEach(() => {
    setUpdaterAdapter(null);
    vi.restoreAllMocks();
  });

  it('shows toast once per version on auto-check and persists preferences', async () => {
    const adapter: UpdaterAdapter = {
      check: vi.fn(async () => makeUpdate('0.1.18')),
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    };
    setUpdaterAdapter(adapter);

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    let state = useUpdatesStore.getState();
    expect(state.status).toBe('available');
    expect(state.availableVersion).toBe('0.1.18');
    expect(state.toastVisible).toBe(true);
    expect(state.lastCheckedAt).not.toBeNull();

    const saved = JSON.parse(localStorage.getItem(UPDATE_PREFS_KEY) ?? '{}');
    expect(saved.toastShownVersion).toBe('0.1.18');

    // Dismissing and re-running auto-check should not re-show the toast for the same version
    state.dismissToast();
    expect(useUpdatesStore.getState().toastVisible).toBe(false);

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    state = useUpdatesStore.getState();
    expect(state.status).toBe('available');
    expect(state.toastVisible).toBe(false);
  });

  it('ignores version on auto-check but recovers it on manual check', async () => {
    const adapter: UpdaterAdapter = {
      check: vi.fn(async () => makeUpdate('0.1.18')),
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    };
    setUpdaterAdapter(adapter);

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    useUpdatesStore.getState().ignoreCurrentUpdate();
    expect(useUpdatesStore.getState().status).toBe('idle');
    expect(useUpdatesStore.getState().ignoredVersion).toBe('0.1.18');

    // Auto-check stays quiet for ignored version
    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    expect(useUpdatesStore.getState().status).toBe('idle');
    expect(useUpdatesStore.getState().toastVisible).toBe(false);

    // Manual check recovers the ignored version
    await useUpdatesStore.getState().checkForUpdates({ manual: true });
    expect(useUpdatesStore.getState().status).toBe('available');
    expect(useUpdatesStore.getState().ignoredVersion).toBeNull();
    expect(useUpdatesStore.getState().toastVisible).toBe(true);
  });

  it('snoozes toast for 24h and re-shows when reminder expires', async () => {
    const adapter: UpdaterAdapter = {
      check: vi.fn(async () => makeUpdate('0.1.18')),
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    };
    setUpdaterAdapter(adapter);

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    useUpdatesStore.getState().setAutoCheck(false);
    useUpdatesStore.getState().remindLater();
    expect(useUpdatesStore.getState().toastVisible).toBe(false);
    const snoozedUntil = useUpdatesStore.getState().snoozedUntil!;
    expect(snoozedUntil).toBeGreaterThan(Date.now());

    // Before 24h expires, tick does not re-show toast
    evaluateScheduledUpdateTick(snoozedUntil - 1000);
    expect(useUpdatesStore.getState().toastVisible).toBe(false);

    // Once 24h elapses, tick re-shows toast
    evaluateScheduledUpdateTick(snoozedUntil + SNOOZE_INTERVAL_MS);
    expect(useUpdatesStore.getState().toastVisible).toBe(true);
    expect(useUpdatesStore.getState().snoozedUntil).toBeNull();
  });

  it('clears previous ignored version when a newer release arrives', async () => {
    const check = vi
      .fn<() => Promise<AvailableUpdate | null>>()
      .mockResolvedValueOnce(makeUpdate('0.1.18'))
      .mockResolvedValueOnce(makeUpdate('0.1.19'));
    setUpdaterAdapter({
      check,
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    });

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    useUpdatesStore.getState().ignoreCurrentUpdate();
    expect(useUpdatesStore.getState().ignoredVersion).toBe('0.1.18');

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    const state = useUpdatesStore.getState();
    expect(state.status).toBe('available');
    expect(state.availableVersion).toBe('0.1.19');
    expect(state.ignoredVersion).toBeNull();
    expect(state.toastVisible).toBe(true);
  });

  it('handles auto-check error silently with 1h retry and surfaces manual check errors', async () => {
    setUpdaterAdapter({
      check: vi.fn(async () => {
        throw new Error('Network offline');
      }),
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    });

    await useUpdatesStore.getState().checkForUpdates({ manual: false });
    let state = useUpdatesStore.getState();
    expect(state.status).toBe('idle');
    expect(state.error).toBeNull();
    expect(state.nextRetryAt).not.toBeNull();

    await useUpdatesStore.getState().checkForUpdates({ manual: true });
    state = useUpdatesStore.getState();
    expect(state.status).toBe('error');
    expect(state.error).toContain('Network offline');
  });

  it('streams download progress, installs, and relaunches', async () => {
    const relaunch = vi.fn(async () => undefined);
    setUpdaterAdapter({
      check: vi.fn(async () => makeUpdate('0.1.18')),
      relaunch,
      openReleaseNotes: vi.fn(async () => undefined),
    });

    await useUpdatesStore.getState().checkForUpdates({ manual: true });
    await useUpdatesStore.getState().installUpdate();

    const state = useUpdatesStore.getState();
    expect(state.status).toBe('installed');
    expect(state.progressPercent).toBe(100);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it('surfaces error when downloadAndInstall fails', async () => {
    setUpdaterAdapter({
      check: vi.fn(async () =>
        makeUpdate('0.1.18', {
          downloadAndInstall: vi.fn(async () => {
            throw new Error('Signature verification failed');
          }),
        }),
      ),
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    });

    await useUpdatesStore.getState().checkForUpdates({ manual: true });
    await useUpdatesStore.getState().installUpdate();

    const state = useUpdatesStore.getState();
    expect(state.status).toBe('error');
    expect(state.error).toContain('Signature verification failed');
    expect(state.toastVisible).toBe(true);
  });

  it('ignores prerelease versions as defense in depth', async () => {
    expect(isStableVersion('0.1.18')).toBe(true);
    expect(isStableVersion('v0.1.18')).toBe(true);
    expect(isStableVersion('0.2.0-beta.1')).toBe(false);

    const prerelease = makeUpdate('0.2.0-beta.1');
    setUpdaterAdapter({
      check: vi.fn(async () => prerelease),
      relaunch: vi.fn(async () => undefined),
      openReleaseNotes: vi.fn(async () => undefined),
    });

    await useUpdatesStore.getState().checkForUpdates({ manual: true });
    expect(useUpdatesStore.getState().status).toBe('up-to-date');
    expect(useUpdatesStore.getState().availableVersion).toBeNull();
    expect(prerelease.close).toHaveBeenCalledTimes(1);
  });
});
