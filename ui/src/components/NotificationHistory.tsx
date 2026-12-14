import { useEffect, useState } from 'react';
import { Bell, CheckCircle2, AlertCircle } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/app';

interface Entry {
  message: string;
  success: boolean;
  time: Date;
}

export function NotificationHistory() {
  const { t, language } = useI18n();
  const notice = useAppStore(state => state.notice);
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);

  // Keep short summaries in memory only. Git output can contain private paths.
  useEffect(() => {
    if (!notice) return;
    const entry = { message: notice.message, success: notice.category === 'success', time: new Date() };
    setEntries(previous => [entry, ...previous.slice(0, 29)]);
  }, [notice]);

  return (
    <>
      <button type="button" className="footer-help-btn" title={t('app.notifications')} popoverTarget="notifications">
        <Bell size={14} />
      </button>
      <section id="notifications" popover="auto" onToggle={e => setOpen(e.newState === 'open')} aria-label={t('app.notifications')}>
        <header>
          <strong>{t('app.notifications')}</strong>
          <button disabled={!entries.length} onClick={() => setEntries([])}>{t('home.clear')}</button>
        </header>
        {!entries.length && <p>{t('app.noNotifications')}</p>}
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
