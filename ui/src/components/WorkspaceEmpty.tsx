import type { ReactNode } from 'react';
import { FileDiff, CheckCircle2, FolderOpen, GitCommitHorizontal, Maximize2, Minimize2 } from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/app';
import type { History, Snapshot } from '../lib/types';

export function headCommit(history: History | null, branch?: string | null) {
  return history?.rows.find(({ commit }) => commit.refs.some(ref =>
    ref === 'HEAD' || ref.startsWith('HEAD -> ') || ref === branch || ref === 'refs/heads/' + branch
  ))?.commit;
}

function EmptyState({ icon, title, description, children }: {
  icon: ReactNode; title: string; description: string; children?: ReactNode;
}) {
  return (
    <div className="workspace-empty">
      <div className="empty-content">
        {icon}
        <strong>{title}</strong>
        <p>{description}</p>
        {children && <div className="empty-actions">{children}</div>}
      </div>
    </div>
  );
}

export function CleanWorkspace() {
  const { t } = useI18n();
  const history = useAppStore(s => s.history);
  const branch = useAppStore(s => s.snapshot?.branch);
  const head = headCommit(history, branch);
  const empty = history && !history.rows.length;
  if (!history) return <div className="workspace-empty" role="status">{t('app.updating')}</div>;
  return (
    <EmptyState
      icon={empty ? <GitCommitHorizontal /> : <CheckCircle2 className="clean-icon" />}
      title={t(empty ? 'files.noCommits' : 'files.cleanTitle')}
      description={t(empty ? 'files.start' : 'files.cleanHint')}>
      {head && <button onClick={() => void useAppStore.getState().selectCommit(head.oid)}>
        <GitCommitHorizontal size={15} />{t('files.latest')}
      </button>}
      <button onClick={() => useAppStore.getState().setFilesTab('explorer')}>
        <FolderOpen size={15} />{t('files.browse')}
      </button>
    </EmptyState>
  );
}

function clean(snapshot: Snapshot | null) {
  return snapshot && !snapshot.conflicted && !snapshot.staged.length && !snapshot.unstaged.length;
}

export function EmptyDiff() {
  const { t } = useI18n();
  const expanded = useAppStore(s => s.expandedDiff);
  const setExpanded = useAppStore(s => s.setExpandedDiff);
  const guidance = useAppStore(s => {
    if (s.filesTab === 'explorer' || s.context.kind !== 'local' || !clean(s.snapshot)) return 'diff.selectFile';
    if (!s.history) return 'app.updating';
    return s.history.rows.length ? 'diff.selectCommit' : 'diff.emptyRepo';
  });
  return (
    <section className="diff-panel" aria-label="Diff">
      <header className="panel-header diff-header">
        <strong>{t('diff.title')}</strong>
        <div className="mode-switch">
          <button title={t(expanded ? 'diff.restoreDiff' : 'diff.expandDiff')} aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>
      <EmptyState icon={<FileDiff />}
        title={t(guidance === 'diff.selectFile' ? 'diff.noSelection' : 'diff.noPreview')}
        description={t(guidance)} />
    </section>
  );
}
