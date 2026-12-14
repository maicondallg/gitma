import { FormEvent, KeyboardEvent, memo, startTransition, useEffect, useRef, useState } from 'react'
import { headCommit } from './WorkspaceEmpty'
import { ChevronDown, ChevronUp, ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import { useAppStore } from '../store/app'
import { useI18n } from '../i18n'
import { getBridge } from '../lib/bridge'
import './Lists.css'

export const CommitForm = memo(function CommitForm() {
  const { t } = useI18n()
  const storeMessage = useAppStore((state) => state.commitMessage)
  const setMessage = useAppStore((state) => state.setCommitMessage)
  const runOperation = useAppStore((state) => state.runOperation)
  const stagedCount = useAppStore((state) => state.snapshot?.staged?.length ?? 0)
  const conflicted = useAppStore((state) => Boolean(state.snapshot?.conflicted))
  const isLocal = useAppStore((state) => state.context.kind === 'local')
  const operation = useAppStore((state) => state.operation)

  const clean = useAppStore(s => !s.snapshot?.unstaged.length && !s.snapshot?.staged.length)
  const [folded, setFolded] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const editVersion = useRef(0)
  useEffect(() => () => { editVersion.current++ }, [])
  const [value, setValue] = useState(storeMessage ?? '')
  const [isAmend, setIsAmend] = useState(false)
  const [draftMessage, setDraftMessage] = useState('')

  useEffect(() => {
    setValue(storeMessage ?? '')
  }, [storeMessage])

  if (!isLocal) return null

  const handleChange = (nextValue: string) => {
    editVersion.current++
    setValue(nextValue)
    startTransition(() => {
      setMessage(nextValue)
    })
  }

  const handleToggleAmend = (nextAmend: boolean) => {
    const version = ++editVersion.current
    setIsAmend(nextAmend)
    if (nextAmend) {
      setDraftMessage(value)
      // Se a mensagem atual estiver vazia, preenche com a mensagem completa do último commit (subject + body)
      const { history, snapshot } = useAppStore.getState()
      const lastCommit = headCommit(history, snapshot?.branch)
      if (lastCommit?.oid && !value.trim()) {
        if (lastCommit.subject) {
          setValue(lastCommit.subject)
          setMessage(lastCommit.subject)
        }
        const session = useAppStore.getState().session
        if (session) {
          void getBridge().getCommitFiles(session.sessionId, Date.now(), lastCommit.oid).then((res) => {
            const state = useAppStore.getState()
            if (editVersion.current !== version || state.session?.sessionId !== session.sessionId ||
                state.commitMessage !== lastCommit.subject) return
            if (res.details?.body?.trim()) {
              const fullMsg = `${res.details.subject}\n\n${res.details.body.trim()}`
              setValue(fullMsg)
              setMessage(fullMsg)
            }
          }).catch(() => {})
        }
      }
    } else {
      if (draftMessage !== undefined) {
        setValue(draftMessage)
        setMessage(draftMessage)
      }
    }
  }

  // Se for amend: pode submeter se tiver arquivos no stage OU se tiver mensagem
  // Se for commit normal: precisa de arquivos no stage E mensagem
  const disabled =
    Boolean(operation) ||
    conflicted ||
    (isAmend
      ? stagedCount === 0 && !value.trim()
      : !value.trim() || stagedCount === 0)

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!disabled) {
      if (useAppStore.getState().commitMessage !== value) {
        setMessage(value)
      }
      await runOperation(isAmend ? 'commitAmend' : 'commit')
      if (isAmend) setIsAmend(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      submit()
    }
  }

  const canFold = clean && !isAmend && !conflicted
  const collapsed = canFold && folded
  const subjectLength = Array.from(value.split('\n', 1)[0]).length
  const guide = t('commit.guide', { count: subjectLength })

  return (
    <form className="lists-commit-form" data-collapsed={collapsed} onSubmit={submit} aria-label={isAmend ? t('commit.buttonAmend') : t('commit.buttonCommit')}>
      <div className="lists-commit-header">
        {canFold && <button type="button" className="commit-fold" aria-expanded={!collapsed}
          title={t(collapsed ? 'commit.showForm' : 'commit.collapseForm')}
          onClick={() => setFolded(!collapsed)}>
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>}
        <label htmlFor="commit-message" onClick={() => setFolded(false)} title={t('commit.label')}>
          <span>{t('commit.label')}</span><span>Commit</span>
        </label>
        <label
          className={`lists-amend-toggle ${isAmend ? 'active' : ''}`}
          title={t('commit.amendToggle')}
        >
          <input
            type="checkbox"
            checked={isAmend}
            onChange={(e) => { setFolded(false); handleToggleAmend(e.target.checked) }}
            disabled={Boolean(operation) || conflicted}
            aria-label={t('commit.amendAriaLabel')}
          />
          <span>{t('commit.amendLabel')}</span>
        </label>
        {!collapsed && <button className="commit-expand" type="button" aria-expanded={expanded}
          title={t(expanded ? 'commit.shrink' : 'commit.expand')}
          onClick={() => {
            if (textarea.current) textarea.current.style.height = ''
            setExpanded(!expanded)
            textarea.current?.focus()
          }}>
          {expanded ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
        </button>}
      </div>

      <textarea
        id="commit-message"
        aria-label={t('commit.label')}
        value={value}
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={isAmend ? t('commit.placeholderAmend') : t('commit.placeholder')}
        ref={textarea}
        title={guide}
        rows={expanded ? 8 : clean && !isAmend && !value ? 1 : 3}
      />

      <div className="lists-commit-footer">
        <span className="lists-character-count" data-long={subjectLength > 72} title={guide}>
          <span className="lists-character-count-full">{subjectLength} {t('commit.characters')}</span>
          <span className="lists-character-count-short" aria-hidden="true">{subjectLength} {t('commit.charactersShort')}</span>
          <span className="lists-character-count-num" aria-hidden="true">{subjectLength}</span>
        </span>
        <button
          type="submit"
          disabled={disabled}
          className={isAmend ? 'btn-amend' : ''}
          aria-label={isAmend ? t('commit.buttonAmend') : t('commit.buttonCommit')}
          title={
            conflicted
              ? t('commit.conflictNotice')
              : stagedCount === 0 && !isAmend
              ? t('commit.noFilesNotice')
              : `${isAmend ? t('commit.buttonAmend') : t('commit.buttonCommit')} (Ctrl+Enter)`
          }
        >
          <span className="lists-commit-btn-label-full">{isAmend ? t('commit.buttonAmend') : t('commit.buttonCommit')}</span>
          <span className="lists-commit-btn-label-short" aria-hidden="true">{isAmend ? t('commit.buttonAmendShort') : t('commit.buttonCommitShort')}</span>
        </button>
        <kbd className="lists-commit-shortcut" aria-hidden="true">Ctrl ↵</kbd>
      </div>
    </form>
  )
})

