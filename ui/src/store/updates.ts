import { create } from 'zustand';
import { APP_VERSION } from '../version';
import {
  getUpdaterAdapter,
  hasCustomUpdaterAdapter,
  isStableVersion,
  type AvailableUpdate,
} from '../lib/updater';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'installed'
  | 'error';

export const UPDATE_PREFS_KEY = 'Gitma:updates-v1';
export const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const RETRY_INTERVAL_MS = 60 * 60 * 1000;
export const SNOOZE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const TICK_INTERVAL_MS = 15 * 60 * 1000;
const PROGRESS_THROTTLE_MS = 80;

interface PersistedUpdatePrefs {
  autoCheck: boolean;
  lastCheckedAt: number | null;
  ignoredVersion: string | null;
  snoozedUntil: number | null;
  snoozedVersion: string | null;
  toastShownVersion: string | null;
}

const DEFAULT_PREFS: PersistedUpdatePrefs = {
  autoCheck: true,
  lastCheckedAt: null,
  ignoredVersion: null,
  snoozedUntil: null,
  snoozedVersion: null,
  toastShownVersion: null,
};

function loadPrefs(): PersistedUpdatePrefs {
  try {
    const raw = localStorage.getItem(UPDATE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<PersistedUpdatePrefs>;
    return {
      autoCheck: typeof parsed.autoCheck === 'boolean' ? parsed.autoCheck : true,
      lastCheckedAt: typeof parsed.lastCheckedAt === 'number' ? parsed.lastCheckedAt : null,
      ignoredVersion: typeof parsed.ignoredVersion === 'string' ? parsed.ignoredVersion : null,
      snoozedUntil: typeof parsed.snoozedUntil === 'number' ? parsed.snoozedUntil : null,
      snoozedVersion: typeof parsed.snoozedVersion === 'string' ? parsed.snoozedVersion : null,
      toastShownVersion: typeof parsed.toastShownVersion === 'string' ? parsed.toastShownVersion : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(prefs: PersistedUpdatePrefs): void {
  try {
    localStorage.setItem(UPDATE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors (e.g. private mode or quota exceeded)
  }
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  return 'Falha ao verificar ou instalar a atualização.';
}

let pendingUpdate: AvailableUpdate | null = null;

async function replacePendingUpdate(next: AvailableUpdate | null): Promise<void> {
  const previous = pendingUpdate;
  pendingUpdate = next;
  if (previous && previous !== next) {
    await previous.close?.().catch(() => undefined);
  }
}

export interface UpdatesState {
  status: UpdateStatus;
  currentVersion: string;
  availableVersion: string | null;
  releaseNotes: string | null;
  releaseDate: string | null;
  downloadedBytes: number;
  totalBytes: number | null;
  progressPercent: number | null;
  error: string | null;
  toastVisible: boolean;
  autoCheck: boolean;
  lastCheckedAt: number | null;
  ignoredVersion: string | null;
  snoozedUntil: number | null;
  snoozedVersion: string | null;
  toastShownVersion: string | null;
  nextRetryAt: number | null;

  checkForUpdates(options?: { manual?: boolean }): Promise<void>;
  installUpdate(): Promise<void>;
  relaunchApp(): Promise<void>;
  openReleaseNotes(): Promise<void>;
  dismissToast(): void;
  remindLater(): void;
  ignoreCurrentUpdate(): void;
  setAutoCheck(enabled: boolean): void;
  resetForTests(): void;
}

function extractPrefs(state: PersistedUpdatePrefs): PersistedUpdatePrefs {
  return {
    autoCheck: state.autoCheck,
    lastCheckedAt: state.lastCheckedAt,
    ignoredVersion: state.ignoredVersion,
    snoozedUntil: state.snoozedUntil,
    snoozedVersion: state.snoozedVersion,
    toastShownVersion: state.toastShownVersion,
  };
}

function createInitialState() {
  const prefs = loadPrefs();
  return {
    status: 'idle' as UpdateStatus,
    currentVersion: APP_VERSION,
    availableVersion: null as string | null,
    releaseNotes: null as string | null,
    releaseDate: null as string | null,
    downloadedBytes: 0,
    totalBytes: null as number | null,
    progressPercent: null as number | null,
    error: null as string | null,
    toastVisible: false,
    nextRetryAt: null as number | null,
    ...prefs,
  };
}

export const useUpdatesStore = create<UpdatesState>((set, get) => ({
  ...createInitialState(),

  async checkForUpdates(options) {
    const manual = options?.manual ?? false;
    const state = get();
    if (
      state.status === 'checking' ||
      state.status === 'downloading' ||
      state.status === 'installing'
    ) {
      return;
    }
    if (!manual && !state.autoCheck) {
      return;
    }

    const previousStatus = state.status;
    set({ status: 'checking', error: null });

    try {
      const update = await getUpdaterAdapter().check();
      const now = Date.now();

      if (!update || !isStableVersion(update.version)) {
        if (update) {
          await update.close?.().catch(() => undefined);
        }
        await replacePendingUpdate(null);
        const nextPrefs: PersistedUpdatePrefs = {
          autoCheck: get().autoCheck,
          lastCheckedAt: now,
          ignoredVersion: null,
          snoozedUntil: null,
          snoozedVersion: null,
          toastShownVersion: null,
        };
        savePrefs(nextPrefs);
        set({
          ...nextPrefs,
          status: manual ? 'up-to-date' : 'idle',
          availableVersion: null,
          releaseNotes: null,
          releaseDate: null,
          error: null,
          toastVisible: false,
          nextRetryAt: null,
        });
        return;
      }

      await replacePendingUpdate(update);

      const current = get();
      let ignoredVersion =
        current.ignoredVersion && current.ignoredVersion !== update.version
          ? null
          : current.ignoredVersion;
      let snoozedVersion =
        current.snoozedVersion && current.snoozedVersion !== update.version
          ? null
          : current.snoozedVersion;
      let snoozedUntil = snoozedVersion ? current.snoozedUntil : null;
      let toastShownVersion =
        current.toastShownVersion && current.toastShownVersion !== update.version
          ? null
          : current.toastShownVersion;

      if (manual) {
        ignoredVersion = null;
        snoozedVersion = null;
        snoozedUntil = null;
        toastShownVersion = update.version;
        const nextPrefs: PersistedUpdatePrefs = {
          autoCheck: current.autoCheck,
          lastCheckedAt: now,
          ignoredVersion,
          snoozedUntil,
          snoozedVersion,
          toastShownVersion,
        };
        savePrefs(nextPrefs);
        set({
          ...nextPrefs,
          status: 'available',
          currentVersion: update.currentVersion || APP_VERSION,
          availableVersion: update.version,
          releaseNotes: update.body ?? null,
          releaseDate: update.date ?? null,
          error: null,
          toastVisible: true,
          nextRetryAt: null,
        });
        return;
      }

      if (ignoredVersion === update.version) {
        const nextPrefs: PersistedUpdatePrefs = {
          autoCheck: current.autoCheck,
          lastCheckedAt: now,
          ignoredVersion,
          snoozedUntil,
          snoozedVersion,
          toastShownVersion,
        };
        savePrefs(nextPrefs);
        set({
          ...nextPrefs,
          status: 'idle',
          availableVersion: null,
          releaseNotes: null,
          releaseDate: null,
          error: null,
          toastVisible: false,
          nextRetryAt: null,
        });
        return;
      }

      let shouldShowToast = false;
      if (snoozedVersion === update.version && snoozedUntil !== null) {
        if (now >= snoozedUntil) {
          shouldShowToast = true;
          snoozedUntil = null;
          snoozedVersion = null;
          toastShownVersion = update.version;
        }
      } else if (toastShownVersion !== update.version) {
        shouldShowToast = true;
        toastShownVersion = update.version;
      }

      const nextPrefs: PersistedUpdatePrefs = {
        autoCheck: current.autoCheck,
        lastCheckedAt: now,
        ignoredVersion,
        snoozedUntil,
        snoozedVersion,
        toastShownVersion,
      };
      savePrefs(nextPrefs);
      set({
        ...nextPrefs,
        status: 'available',
        currentVersion: update.currentVersion || APP_VERSION,
        availableVersion: update.version,
        releaseNotes: update.body ?? null,
        releaseDate: update.date ?? null,
        error: null,
        toastVisible: shouldShowToast || current.toastVisible,
        nextRetryAt: null,
      });
    } catch (err) {
      if (manual) {
        set({
          status: 'error',
          error: formatError(err),
          toastVisible: false,
        });
      } else {
        set({
          status: previousStatus === 'available' && get().availableVersion ? 'available' : 'idle',
          error: null,
          nextRetryAt: Date.now() + RETRY_INTERVAL_MS,
        });
      }
    }
  },

  async installUpdate() {
    const state = get();
    if (
      !pendingUpdate ||
      state.status === 'downloading' ||
      state.status === 'installing'
    ) {
      return;
    }

    set({
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes: null,
      progressPercent: null,
      error: null,
      toastVisible: true,
    });

    let totalBytes: number | null = null;
    let downloadedBytes = 0;
    let lastEmitAt = 0;

    try {
      await pendingUpdate.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          totalBytes =
            typeof event.contentLength === 'number' && event.contentLength > 0
              ? event.contentLength
              : null;
          downloadedBytes = 0;
          lastEmitAt = Date.now();
          set({
            status: 'downloading',
            totalBytes,
            downloadedBytes: 0,
            progressPercent: totalBytes ? 0 : null,
          });
        } else if (event.event === 'Progress') {
          downloadedBytes += event.chunkLength ?? 0;
          const now = Date.now();
          if (now - lastEmitAt >= PROGRESS_THROTTLE_MS) {
            lastEmitAt = now;
            const progressPercent =
              totalBytes && totalBytes > 0
                ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
                : null;
            set({
              downloadedBytes,
              totalBytes,
              progressPercent,
            });
          }
        } else if (event.event === 'Finished') {
          set({
            status: 'installing',
            downloadedBytes: totalBytes ?? downloadedBytes,
            totalBytes,
            progressPercent: 100,
          });
        }
      });

      set({
        status: 'installed',
        downloadedBytes: totalBytes ?? downloadedBytes,
        totalBytes,
        progressPercent: 100,
        error: null,
        toastVisible: true,
      });

      try {
        await getUpdaterAdapter().relaunch();
      } catch {
        // Stay in 'installed' state so user can click "Restart now" manually
      }
    } catch (err) {
      set({
        status: 'error',
        error: formatError(err),
        toastVisible: true,
      });
    }
  },

  async relaunchApp() {
    try {
      await getUpdaterAdapter().relaunch();
    } catch (err) {
      set({
        status: 'error',
        error: formatError(err),
        toastVisible: true,
      });
    }
  },

  async openReleaseNotes() {
    try {
      await getUpdaterAdapter().openReleaseNotes(get().availableVersion ?? undefined);
    } catch (err) {
      set({
        error: formatError(err),
      });
    }
  },

  dismissToast() {
    set({ toastVisible: false });
  },

  remindLater() {
    const state = get();
    if (!state.availableVersion) {
      set({ toastVisible: false });
      return;
    }
    const snoozedUntil = Date.now() + SNOOZE_INTERVAL_MS;
    const nextPrefs: PersistedUpdatePrefs = {
      ...extractPrefs(state),
      snoozedUntil,
      snoozedVersion: state.availableVersion,
    };
    savePrefs(nextPrefs);
    set({
      ...nextPrefs,
      toastVisible: false,
    });
  },

  ignoreCurrentUpdate() {
    const state = get();
    const versionToIgnore = state.availableVersion;
    void replacePendingUpdate(null);
    const nextPrefs: PersistedUpdatePrefs = {
      ...extractPrefs(state),
      ignoredVersion: versionToIgnore,
      snoozedUntil: null,
      snoozedVersion: null,
    };
    savePrefs(nextPrefs);
    set({
      ...nextPrefs,
      status: 'idle',
      availableVersion: null,
      releaseNotes: null,
      releaseDate: null,
      toastVisible: false,
      error: null,
    });
  },

  setAutoCheck(enabled: boolean) {
    const state = get();
    const nextPrefs: PersistedUpdatePrefs = {
      ...extractPrefs(state),
      autoCheck: enabled,
    };
    savePrefs(nextPrefs);
    set({ autoCheck: enabled });
  },

  resetForTests() {
    pendingUpdate = null;
    set(createInitialState());
  },
}));

export function evaluateScheduledUpdateTick(now = Date.now()): void {
  const state = useUpdatesStore.getState();

  if (
    state.status === 'available' &&
    state.availableVersion &&
    state.snoozedVersion === state.availableVersion &&
    state.snoozedUntil !== null &&
    now >= state.snoozedUntil
  ) {
    const nextPrefs: PersistedUpdatePrefs = {
      ...extractPrefs(state),
      snoozedUntil: null,
      snoozedVersion: null,
      toastShownVersion: state.availableVersion,
    };
    savePrefs(nextPrefs);
    useUpdatesStore.setState({
      ...nextPrefs,
      toastVisible: true,
    });
  }

  if (!state.autoCheck) return;
  if (
    state.status === 'checking' ||
    state.status === 'downloading' ||
    state.status === 'installing' ||
    state.status === 'installed'
  ) {
    return;
  }
  if (state.nextRetryAt !== null && now < state.nextRetryAt) {
    return;
  }
  const isDue =
    state.lastCheckedAt === null || now - state.lastCheckedAt >= CHECK_INTERVAL_MS;
  if (isDue) {
    void state.checkForUpdates({ manual: false });
  }
}

export function startUpdateScheduler(): () => void {
  const initialDelay = hasCustomUpdaterAdapter() ? 0 : 3000;
  const startupTimer = window.setTimeout(() => {
    evaluateScheduledUpdateTick();
  }, initialDelay);

  const intervalId = window.setInterval(() => {
    evaluateScheduledUpdateTick();
  }, TICK_INTERVAL_MS);

  const handleResume = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      evaluateScheduledUpdateTick();
    }
  };

  window.addEventListener('focus', handleResume);
  document.addEventListener('visibilitychange', handleResume);

  return () => {
    window.clearTimeout(startupTimer);
    window.clearInterval(intervalId);
    window.removeEventListener('focus', handleResume);
    document.removeEventListener('visibilitychange', handleResume);
  };
}
