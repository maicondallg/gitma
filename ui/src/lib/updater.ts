import { invoke, isTauri } from '@tauri-apps/api/core';
import { relaunch as relaunchNative } from '@tauri-apps/plugin-process';
import { check as checkNative } from '@tauri-apps/plugin-updater';

export interface UpdateDownloadProgress {
  event: 'Started' | 'Progress' | 'Finished';
  contentLength?: number;
  chunkLength?: number;
}

export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  downloadAndInstall(onProgress: (event: UpdateDownloadProgress) => void): Promise<void>;
  close?(): Promise<void>;
}

export interface UpdaterAdapter {
  check(): Promise<AvailableUpdate | null>;
  relaunch(): Promise<void>;
  openReleaseNotes(version?: string): Promise<void>;
}

export function isStableVersion(version: string): boolean {
  const clean = version.trim().replace(/^[vV]/, '');
  return clean.length > 0 && !clean.includes('-');
}

export function buildReleaseNotesUrl(version?: string): string {
  if (version) {
    const clean = version.trim().replace(/^[vV]/, '');
    if (clean.length > 0 && /^[0-9A-Za-z._-]+$/.test(clean)) {
      return `https://github.com/maicondallg/gitma/releases/tag/v${clean}`;
    }
  }
  return 'https://github.com/maicondallg/gitma/releases/latest';
}

const nativeUpdaterAdapter: UpdaterAdapter = {
  async check(): Promise<AvailableUpdate | null> {
    if (!isTauri()) return null;
    const update = await checkNative();
    if (!update) return null;

    if (!isStableVersion(update.version)) {
      await update.close().catch(() => undefined);
      return null;
    }

    return {
      version: update.version,
      currentVersion: update.currentVersion,
      date: update.date,
      body: update.body,
      async downloadAndInstall(onProgress) {
        await update.downloadAndInstall((event) => {
          if (event.event === 'Started') {
            onProgress({ event: 'Started', contentLength: event.data.contentLength });
          } else if (event.event === 'Progress') {
            onProgress({ event: 'Progress', chunkLength: event.data.chunkLength });
          } else if (event.event === 'Finished') {
            onProgress({ event: 'Finished' });
          }
        });
      },
      async close() {
        await update.close();
      },
    };
  },

  async relaunch(): Promise<void> {
    if (!isTauri()) return;
    await relaunchNative();
  },

  async openReleaseNotes(version?: string): Promise<void> {
    if (isTauri()) {
      await invoke('open_release_notes', { version: version ?? null });
      return;
    }
    const url = buildReleaseNotesUrl(version);
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },
};

let customAdapter: UpdaterAdapter | null = null;

export function setUpdaterAdapter(adapter: UpdaterAdapter | null): void {
  customAdapter = adapter;
}

export function getUpdaterAdapter(): UpdaterAdapter {
  return customAdapter ?? nativeUpdaterAdapter;
}

export function hasCustomUpdaterAdapter(): boolean {
  return customAdapter !== null;
}
