import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

interface Command {
  label: string;
  shortcut?: string;
  run: () => void;
}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = commands.filter(c => c.label.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  function execute(command: Command) {
    dialog.current?.close();
    onClose();
    command.run();
  }

  return (
    <dialog ref={dialog} className="command-palette" onCancel={onClose} aria-label={t('app.commands')}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div>
        <input type="search" role="combobox" aria-expanded="true" aria-controls="commands"
          aria-activedescendant={matches[index] ? 'command-' + index : undefined}
          aria-label={t('app.commands')} placeholder={t('app.commands')} value={query}
          onChange={e => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={e => {
            if (!matches.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            } else if (e.key === 'Enter' && matches[index]) {
              e.preventDefault();
              execute(matches[index]);
            }
          }} />
        <div id="commands" role="listbox" aria-label={t('app.commands')}>
          {matches.map((command, i) => (
            <button key={command.label} id={'command-' + i} role="option" tabIndex={-1}
              aria-selected={index === i} onClick={() => execute(command)}>
              {command.label}<kbd>{command.shortcut}</kbd>
            </button>
          ))}
        </div>
        {!matches.length && <p role="status">{t('app.noCommands')}</p>}
      </div>
    </dialog>
  );
}
