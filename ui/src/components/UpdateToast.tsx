import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  RefreshCw,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useUpdatesStore } from '../store/updates';

export function formatBytes(bytes: number, locale: string): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toLocaleString(locale, { maximumFractionDigits: 1 })} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

export function UpdateToast() {
  const { t, language } = useI18n();
  const status = useUpdatesStore((s) => s.status);
  const currentVersion = useUpdatesStore((s) => s.currentVersion);
  const availableVersion = useUpdatesStore((s) => s.availableVersion);
  const downloadedBytes = useUpdatesStore((s) => s.downloadedBytes);
  const totalBytes = useUpdatesStore((s) => s.totalBytes);
  const progressPercent = useUpdatesStore((s) => s.progressPercent);
  const error = useUpdatesStore((s) => s.error);
  const toastVisible = useUpdatesStore((s) => s.toastVisible);
  const installUpdate = useUpdatesStore((s) => s.installUpdate);
  const relaunchApp = useUpdatesStore((s) => s.relaunchApp);
  const openReleaseNotes = useUpdatesStore((s) => s.openReleaseNotes);
  const dismissToast = useUpdatesStore((s) => s.dismissToast);
  const checkForUpdates = useUpdatesStore((s) => s.checkForUpdates);

  if (!toastVisible) return null;
  if (
    status !== 'available' &&
    status !== 'downloading' &&
    status !== 'installing' &&
    status !== 'installed' &&
    status !== 'error'
  ) {
    return null;
  }

  const versionLabel = availableVersion ?? '';

  return (
    <aside
      className={`update-toast update-toast-${status}`}
      role={status === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div className="update-toast-header">
        <div className="update-toast-title-row">
          {status === 'available' && <ArrowUpCircle size={16} className="update-icon-accent" />}
          {status === 'downloading' && <Download size={16} className="update-icon-accent" />}
          {status === 'installing' && <RefreshCw size={16} className="update-icon-accent spin" />}
          {status === 'installed' && <CheckCircle2 size={16} className="notice-icon-success" />}
          {status === 'error' && <AlertCircle size={16} className="notice-icon-error" />}
          <strong className="update-toast-title">
            {status === 'available' && t('updates.availableTitle')}
            {status === 'downloading' && t('updates.downloadingTitle', { version: versionLabel })}
            {status === 'installing' && t('updates.installingTitle', { version: versionLabel })}
            {status === 'installed' && t('updates.installedTitle', { version: versionLabel })}
            {status === 'error' && t('updates.errorTitle')}
          </strong>
        </div>
        <button
          type="button"
          className="notice-close"
          onClick={dismissToast}
          aria-label={t('updates.dismiss')}
        >
          <X size={14} />
        </button>
      </div>

      {status === 'available' && (
        <>
          <div className="update-toast-body">
            <p className="update-toast-summary">
              {t('updates.availableSummary', { version: versionLabel })}
            </p>
            <p className="update-toast-meta">
              {t('updates.currentVersionInfo', { version: currentVersion })}
            </p>
          </div>
          <div className="update-toast-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void openReleaseNotes()}
            >
              {t('updates.viewReleaseNotes')}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void installUpdate()}
            >
              {t('updates.updateNow')}
            </button>
          </div>
        </>
      )}

      {(status === 'downloading' || status === 'installing') && (
        <div className="update-toast-progress">
          <div
            className="update-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent ?? undefined}
          >
            <div
              className={`update-progress-fill ${progressPercent === null ? 'is-indeterminate' : ''}`}
              style={progressPercent !== null ? { width: `${progressPercent}%` } : undefined}
            />
          </div>
          <div className="update-progress-meta">
            <span>
              {totalBytes && totalBytes > 0
                ? t('updates.progressBytes', {
                    downloaded: formatBytes(downloadedBytes, language),
                    total: formatBytes(totalBytes, language),
                  })
                : t('updates.downloadingIndeterminate')}
            </span>
            {progressPercent !== null && <strong>{progressPercent}%</strong>}
          </div>
        </div>
      )}

      {status === 'installed' && (
        <div className="update-toast-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void relaunchApp()}
          >
            {t('updates.relaunchNow')}
          </button>
        </div>
      )}

      {status === 'error' && (
        <>
          {error && <p className="update-toast-error-msg">{error}</p>}
          <div className="update-toast-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void openReleaseNotes()}
            >
              {t('updates.openGithub')}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() =>
                void (availableVersion ? installUpdate() : checkForUpdates({ manual: true }))
              }
            >
              {t('updates.retry')}
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
