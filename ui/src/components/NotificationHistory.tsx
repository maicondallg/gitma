import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  Bell,
  CheckCircle2,
  Download,
  RefreshCw,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/app';
import { useUpdatesStore } from '../store/updates';
import { formatBytes } from './UpdateToast';

interface Entry {
  message: string;
  success: boolean;
  time: Date;
}

export function NotificationHistory() {
  const { t, language } = useI18n();
  const notice = useAppStore(state => state.notice);
  const updateStatus = useUpdatesStore(state => state.status);
  const availableVersion = useUpdatesStore(state => state.availableVersion);
  const downloadedBytes = useUpdatesStore(state => state.downloadedBytes);
  const totalBytes = useUpdatesStore(state => state.totalBytes);
  const progressPercent = useUpdatesStore(state => state.progressPercent);
  const installUpdate = useUpdatesStore(state => state.installUpdate);
  const relaunchApp = useUpdatesStore(state => state.relaunchApp);
  const openReleaseNotes = useUpdatesStore(state => state.openReleaseNotes);
  const remindLater = useUpdatesStore(state => state.remindLater);
  const ignoreCurrentUpdate = useUpdatesStore(state => state.ignoreCurrentUpdate);

  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);

  const hasActiveUpdate =
    updateStatus === 'available' ||
    updateStatus === 'downloading' ||
    updateStatus === 'installing' ||
    updateStatus === 'installed';

  // Keep short summaries in memory only. Git output can contain private paths.
  useEffect(() => {
    if (!notice) return;
    const entry = { message: notice.message, success: notice.category === 'success', time: new Date() };
    setEntries(previous => [entry, ...previous.slice(0, 29)]);
  }, [notice]);

  const versionLabel = availableVersion ?? '';

  return (
    <>
      <button
        type="button"
        className={`footer-help-btn notification-bell-btn${hasActiveUpdate ? ' has-update-indicator' : ''}`}
        title={hasActiveUpdate ? `${t('app.notifications')} — ${t('updates.badgeLabel')}` : t('app.notifications')}
        popoverTarget="notifications"
      >
        <Bell size={14} />
        {hasActiveUpdate && <span className="notification-update-dot" aria-hidden="true" />}
      </button>
      <section id="notifications" popover="auto" onToggle={e => setOpen(e.newState === 'open')} aria-label={t('app.notifications')}>
        <header>
          <strong>{t('app.notifications')}</strong>
          <button type="button" disabled={!entries.length} onClick={() => setEntries([])}>{t('home.clear')}</button>
        </header>

        {hasActiveUpdate && (
          <div className="notification-update-card">
            <div className="notification-update-head">
              {updateStatus === 'available' && <ArrowUpCircle size={15} className="update-icon-accent" />}
              {updateStatus === 'downloading' && <Download size={15} className="update-icon-accent" />}
              {updateStatus === 'installing' && <RefreshCw size={15} className="update-icon-accent spin" />}
              {updateStatus === 'installed' && <CheckCircle2 size={15} className="notice-icon-success" />}
              <strong>
                {updateStatus === 'available' && t('updates.availableSummary', { version: versionLabel })}
                {updateStatus === 'downloading' && t('updates.downloadingTitle', { version: versionLabel })}
                {updateStatus === 'installing' && t('updates.installingTitle', { version: versionLabel })}
                {updateStatus === 'installed' && t('updates.installedTitle', { version: versionLabel })}
              </strong>
            </div>

            {updateStatus === 'available' && (
              <div className="notification-update-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => void installUpdate()}
                >
                  {t('updates.updateNow')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => void openReleaseNotes()}
                >
                  {t('updates.viewReleaseNotes')}
                </button>
                <button
                  type="button"
                  className="notification-update-link"
                  onClick={remindLater}
                >
                  {t('updates.remindLater')}
                </button>
                <button
                  type="button"
                  className="notification-update-link"
                  onClick={ignoreCurrentUpdate}
                >
                  {t('updates.ignoreVersion')}
                </button>
              </div>
            )}

            {(updateStatus === 'downloading' || updateStatus === 'installing') && (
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

            {updateStatus === 'installed' && (
              <div className="notification-update-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => void relaunchApp()}
                >
                  {t('updates.relaunchNow')}
                </button>
              </div>
            )}
          </div>
        )}

        {!entries.length && !hasActiveUpdate && <p>{t('app.noNotifications')}</p>}
        {open && entries.map(({ success, message, time }, index) => (
          <p key={index}>
            {success ? <CheckCircle2 className="notice-icon-success" size={14} />
              : <AlertCircle className="notice-icon-error" size={14} />}
            <span>{message}</span>
            <time dateTime={time.toISOString()}>{time.toLocaleTimeString(language, { timeStyle: 'short' })}</time>
          </p>
        ))}
      </section>
    </>
  );
}
