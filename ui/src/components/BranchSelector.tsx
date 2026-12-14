import {
  ArrowLeft, Check, ChevronDown, Cloud, Copy, GitBranch, GitBranchPlus,
  History, ListChecks, Scissors, Server, Tags, Trash2, Undo2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { confirmDialog, getBridge, type BranchRefs } from '../lib/bridge';
import { useAppStore } from '../store/app';

const LOCAL = 'refs/heads/';
const REMOTE = 'refs/remotes/';

type SelectorProps = { sessionId: string; branch: string | null; create: () => void };

export function BranchSelector({ sessionId, branch, create }: SelectorProps) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);

  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div className="branch-selector" ref={root} onKeyDown={e => {
      if (open && e.key === 'Escape') {
        e.stopPropagation();
        dismiss();
      }
    }}>
      <button ref={trigger} className="branch-badge" title={branch ?? t('toolbar.detachedHead')}
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <GitBranch size={16} /><span>{branch ?? `HEAD (${t('toolbar.detached')})`}</span><ChevronDown size={16} />
      </button>
      {open && <BranchOptions sessionId={sessionId} branch={branch} create={create} dismiss={dismiss} />}
    </div>
  );
}

function BranchOptions({ sessionId, branch, create, dismiss }: SelectorProps & { dismiss: () => void }) {
  const { t } = useI18n();
  const busy = useAppStore(s => !!s.operation);
  const [refs, setRefs] = useState<BranchRefs | 'error' | null>(null);
  const [tools, setTools] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let active = true;
    getBridge().getBranches(sessionId).then(
      result => { if (active) setRefs(result); },
      () => { if (active) setRefs('error'); },
    );
    return () => { active = false; };
  }, [sessionId]);

  if (tools) {
    return <BranchTools sessionId={sessionId} branch={branch} dismiss={dismiss} back={() => setTools(false)}
      refs={refs} />;
  }

  const search = query.trim().toLowerCase();
  const current = branch ? LOCAL + branch : null;
  const local: string[] = current ? [current] : [];
  const remote: string[] = [];
  if (refs && refs !== 'error') {
    for (const ref of refs.refs) {
      if (ref.startsWith(REMOTE)) remote.push(ref);
      else if (ref.startsWith(LOCAL) && ref !== current) local.push(ref);
    }
  }

  const group = (items: string[], prefix: string, title: string) => {
    const matches = items.filter(ref => ref.slice(prefix.length).toLowerCase().includes(search));
    if (!matches.length) return null;
    const Icon = prefix === REMOTE ? Cloud : GitBranch;
    return (
      <div role="group" aria-label={title}>
        <strong>{title}</strong>
        {matches.map(ref => {
          const name = ref.slice(prefix.length);
          return (
            <button key={ref} title={name} aria-current={ref === current} disabled={busy}
              onClick={() => {
                dismiss();
                const store = useAppStore.getState();
                if (ref !== current && store.session?.sessionId === sessionId) {
                  void store.runOperation('switchBranch', [], ref);
                }
              }}>
              {ref === current ? <Check size={14} /> : <Icon size={14} />}
              <span>{name}</span>
            </button>
          );
        })}
      </div>
    );
  };
  const locals = group(local, LOCAL, t('refPopover.localBranches'));
  const remotes = group(remote, REMOTE, t('refPopover.remoteBranches'));
  return (
    <div className="branch-options" role="group" aria-label={t('app.branches')}>
      <input autoFocus type="search" className="lists-search-input" aria-label={t('app.searchBranches')}
        placeholder={t('app.searchBranches')} value={query} onChange={e => setQuery(e.target.value)} />
      <div className="branch-results">
        {refs === null ? <strong role="status">{t('app.loadingBranches')}</strong>
          : refs === 'error' ? <strong role="alert">{t('app.branchLoadError')}</strong>
          : locals || remotes ? <>{locals}{remotes}</>
          : <strong role="status">{t('app.noBranches')}</strong>}
      </div>
      <div className="branch-footer">
        <button disabled={busy} onClick={() => { dismiss(); create(); }}>
          <GitBranchPlus size={14} />{t('toolbar.newBranch')}
        </button>
        <button onClick={() => setTools(true)} title={t('branches.tools')}>
          <ListChecks size={15} />{t('branches.actions')}
        </button>
      </div>
    </div>
  );
}

function BranchTools({ sessionId, branch, dismiss, back, refs }: Omit<SelectorProps, 'create'> & {
  dismiss: () => void;
  back: () => void;
  refs: BranchRefs | 'error' | null;
}) {
  const { t } = useI18n();
  const busy = useAppStore(s => !!s.operation);
  const [hasRemotes, setHasRemotes] = useState(true);
  useEffect(() => {
    let active = true;
    getBridge().getRemotes?.(sessionId, Date.now()).then(
      result => { if (active) setHasRemotes(result.remotes.length > 0); },
      () => { /* Leave Fetch available when the remote list could not be read. */ },
    );
    return () => { active = false; };
  }, [sessionId]);
  const [copyStatus, setCopyStatus] = useState('');
  const gone = refs && refs !== 'error' ? Object.entries(refs.gone) : [];
  const run = (operation: 'fetchPrune' | 'fetchTags' | 'switchPrevious' | 'deleteGoneBranch', name = '') => {
    const state = useAppStore.getState();
    if (state.session?.sessionId !== sessionId || state.operation) return;
    dismiss();
    void state.runOperation(operation, [], name);
  };
  const remove = async (name: string, upstream: string) => {
    if (await confirmDialog(t('branches.removeConfirm', { name, upstream }), t('branches.remove', { name }))) {
      run('deleteGoneBranch', name);
    }
  };

  return (
    <div className="branch-options branch-tools" role="group" aria-label={t('branches.tools')}>
      <button autoFocus onClick={back} aria-label={t('app.branches')}>
        <ArrowLeft size={14} />{t('branches.tools')}
      </button>
      <div className="branch-results">
        <button disabled={busy || !hasRemotes} title="git fetch --prune --all" onClick={() => run('fetchPrune')}>
          <Scissors size={15} />{t('branches.prune')}
        </button>
        <p>{t(hasRemotes ? 'branches.pruneHint' : 'remotes.empty')}</p>
        <button disabled={busy || !hasRemotes} title="git fetch --all --tags" onClick={() => run('fetchTags')}>
          <Tags size={15} />{t('branches.tags')}
        </button>
        <button disabled={busy} title="git switch -" onClick={() => run('switchPrevious')}>
          <Undo2 size={15} />{t('branches.previous')}
        </button>
        {branch && <button title={branch} onClick={async () => {
          try {
            await navigator.clipboard.writeText(branch);
            setCopyStatus(t('history.copied'));
          } catch { setCopyStatus(t('branches.copyError')); }
        }}>
          <Copy size={15} /><span aria-live="polite">{copyStatus || t('branches.copy')}</span>
        </button>}
        <button onClick={() => { dismiss(); useAppStore.getState().openRemotesModal(); }}>
          <Server size={15} />{t('remotes.title')}
        </button>
        <button onClick={() => { dismiss(); useAppStore.getState().openReflog(); }}>
          <History size={15} />{t('reflog.button')}
        </button>
        <strong>{t('branches.gone')}</strong>
        {refs === null ? <p role="status">{t('app.loadingBranches')}</p>
          : refs === 'error' ? <p role="alert">{t('app.branchLoadError')}</p>
          : gone.length === 0 ? <p>{t('branches.noneGone')}</p>
          : gone.map(([name, upstream]) => (
            <div className="branch-gone" key={name}>
              <div title={name + ' → ' + upstream}><span>{name}</span><small>{upstream}</small></div>
              {name === branch ? <small>{t('scope.currentBranchShort')}</small> :
                <button disabled={busy} title={t('branches.remove', { name })} aria-label={t('branches.remove', { name })}
                  onClick={() => void remove(name, upstream)}><Trash2 size={14} /></button>}
            </div>
          ))}
      </div>
    </div>
  );
}
