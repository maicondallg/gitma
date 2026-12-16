import { useEffect, useState } from 'react';
import {
  Check,
  Code,
  Copy,
  Download,
  Edit2,
  FileUp,
  GitBranch,
  Globe,
  Info,
  Palette,
  Plus,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../store/app';
import { useUpdatesStore } from '../store/updates';
import { formatBytes } from './UpdateToast';
import { TERMINAL_PRESETS } from './TerminalButton';
import logoSvg from '../../logo.svg';
import { APP_VERSION } from '../version';
import type { SupportedLocale, ThemeColors, ThemeDefinition } from '../lib/types';
import {
  deleteCustomTheme,
  exportThemeJson,
  getActiveThemeId,
  getAllThemes,
  getThemeById,
  saveOrUpdateCustomTheme,
  setActiveThemeId,
  validateThemeJson,
} from '../lib/theme';

export interface EditorPreset {
  id: string;
  name: string;
  command: string;
}

export const EDITOR_PRESETS: EditorPreset[] = [
  { id: 'default', name: 'Auto-detectar / VS Code', command: 'code' },
  { id: 'code', name: 'Visual Studio Code', command: 'code' },
  { id: 'code-insiders', name: 'VS Code Insiders', command: 'code-insiders' },
  { id: 'cursor', name: 'Cursor', command: 'cursor' },
  { id: 'zed', name: 'Zed', command: 'zed' },
  { id: 'subl', name: 'Sublime Text', command: 'subl' },
  { id: 'idea', name: 'IntelliJ IDEA', command: 'idea' },
  { id: 'pycharm', name: 'PyCharm', command: 'pycharm' },
  { id: 'webstorm', name: 'WebStorm', command: 'webstorm' },
  { id: 'clion', name: 'CLion', command: 'clion' },
  { id: 'fleet', name: 'Fleet', command: 'fleet' },
  { id: 'custom', name: 'Personalizado', command: '' },
];

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type SettingsSection = 'appearance' | 'language' | 'git' | 'terminal' | 'editor' | 'about';

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  const { t, language, setLanguage, supportedLocales } = useI18n();

  const [activeSection, setActiveSection] = useState<SettingsSection>('appearance');
  const [themes, setThemes] = useState<ThemeDefinition[]>([]);
  const [currentThemeId, setCurrentThemeId] = useState<string>('gitma-dark');
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  // Theme Editor State
  const [editingTheme, setEditingTheme] = useState<ThemeDefinition | null>(null);
  const [editorMode, setEditorMode] = useState<'visual' | 'json'>('visual');
  const [editorJson, setEditorJson] = useState<string>('');
  const [editorError, setEditorError] = useState<string | null>(null);

  // Import Modal State
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const [defaultBranch, setDefaultBranch] = useState('main');
  const preferredTerminal = useAppStore((s) => s.preferredTerminal);
  const setPreferredTerminal = useAppStore((s) => s.setPreferredTerminal);
  const openTerminal = useAppStore((s) => s.openTerminal);
  const preferredEditor = useAppStore((s) => s.preferredEditor);
  const setPreferredEditor = useAppStore((s) => s.setPreferredEditor);
  const operation = useAppStore((s) => s.operation);
  const runOperation = useAppStore((s) => s.runOperation);
  const session = useAppStore((s) => s.session);
  const pullStrategy = useAppStore((s) => s.pullStrategy);
  const setPullStrategy = useAppStore((s) => s.setPullStrategy);
  const mergeStrategy = useAppStore((s) => s.mergeStrategy);
  const setMergeStrategy = useAppStore((s) => s.setMergeStrategy);
  const [customTerminalInput, setCustomTerminalInput] = useState('');
  const [customEditorInput, setCustomEditorInput] = useState('');
  const [, setRelativeTick] = useState(0);

  const updateStatus = useUpdatesStore((s) => s.status);
  const installedVersion = useUpdatesStore((s) => s.currentVersion);
  const availableVersion = useUpdatesStore((s) => s.availableVersion);
  const lastCheckedAt = useUpdatesStore((s) => s.lastCheckedAt);
  const autoCheck = useUpdatesStore((s) => s.autoCheck);
  const downloadedBytes = useUpdatesStore((s) => s.downloadedBytes);
  const totalBytes = useUpdatesStore((s) => s.totalBytes);
  const progressPercent = useUpdatesStore((s) => s.progressPercent);
  const updateError = useUpdatesStore((s) => s.error);
  const checkForUpdates = useUpdatesStore((s) => s.checkForUpdates);
  const installUpdate = useUpdatesStore((s) => s.installUpdate);
  const relaunchApp = useUpdatesStore((s) => s.relaunchApp);
  const openReleaseNotes = useUpdatesStore((s) => s.openReleaseNotes);
  const setAutoCheck = useUpdatesStore((s) => s.setAutoCheck);

  useEffect(() => {
    if (!isOpen || activeSection !== 'about') return;
    const id = window.setInterval(() => setRelativeTick((n) => n + 1), 30000);
    return () => window.clearInterval(id);
  }, [isOpen, activeSection]);

  const formatLastChecked = (timestamp: number | null): string => {
    if (!timestamp) return t('updates.neverChecked');
    const diffSeconds = Math.round((timestamp - Date.now()) / 1000);
    const absSeconds = Math.abs(diffSeconds);
    try {
      const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
      if (absSeconds < 60) return rtf.format(0, 'second');
      const diffMinutes = Math.round(diffSeconds / 60);
      if (Math.abs(diffMinutes) < 60) return rtf.format(diffMinutes, 'minute');
      const diffHours = Math.round(diffMinutes / 60);
      if (Math.abs(diffHours) < 24) return rtf.format(diffHours, 'hour');
      const diffDays = Math.round(diffHours / 24);
      return rtf.format(diffDays, 'day');
    } catch {
      return new Date(timestamp).toLocaleString(language);
    }
  };

  const refreshThemes = () => {
    setThemes(getAllThemes());
    setCurrentThemeId(getActiveThemeId());
  };

  useEffect(() => {
    if (isOpen) {
      refreshThemes();
      try {
        const saved = localStorage.getItem('Gitma:default-branch') || 'main';
        setDefaultBranch(saved);
      } catch {
        setDefaultBranch('main');
      }
      const isPreset = TERMINAL_PRESETS.some((p) => p.id === preferredTerminal && p.id !== 'custom');
      setCustomTerminalInput(isPreset ? '' : (preferredTerminal === 'custom' ? '' : preferredTerminal));
      const isEditorPreset = EDITOR_PRESETS.some((p) => p.id === preferredEditor && p.id !== 'custom');
      setCustomEditorInput(isEditorPreset ? '' : (preferredEditor === 'custom' ? '' : preferredEditor));
      setFeedbackNotice(null);
      setEditingTheme(null);
      setShowImportDialog(false);
    }
  }, [isOpen, preferredTerminal, preferredEditor]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape' && !editingTheme && !showImportDialog) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, editingTheme, showImportDialog, onClose]);

  const showToast = (msg: string) => {
    setFeedbackNotice(msg);
    setTimeout(() => setFeedbackNotice(null), 3000);
  };

  const handleSelectTheme = (id: string) => {
    setActiveThemeId(id);
    setCurrentThemeId(id);
  };

  const handleExportTheme = (theme: ThemeDefinition) => {
    const json = exportThemeJson(theme);
    void navigator.clipboard.writeText(json);
    showToast(t('settings.themeCopied'));
  };

  const handleDeleteTheme = (theme: ThemeDefinition) => {
    if (window.confirm(t('settings.deleteThemeConfirm', { name: theme.name }))) {
      deleteCustomTheme(theme.id);
      refreshThemes();
    }
  };

  const handleStartCreateTheme = () => {
    const active = getThemeById(currentThemeId);
    const newTheme: ThemeDefinition = {
      id: `theme-${Date.now()}`,
      name: `${active.name} (Cópia)`,
      author: 'Você',
      type: active.type,
      colors: { ...active.colors },
    };
    setEditingTheme(newTheme);
    setEditorJson(exportThemeJson(newTheme));
    setEditorMode('visual');
    setEditorError(null);
  };

  const handleStartEditTheme = (theme: ThemeDefinition) => {
    setEditingTheme({ ...theme, colors: { ...theme.colors } });
    setEditorJson(exportThemeJson(theme));
    setEditorMode('visual');
    setEditorError(null);
  };

  const handleSaveEditedTheme = () => {
    if (!editingTheme) return;

    if (editorMode === 'json') {
      const result = validateThemeJson(editorJson);
      if (!result.valid || !result.theme) {
        setEditorError(result.error || 'JSON inválido.');
        return;
      }
      saveOrUpdateCustomTheme(result.theme);
      setActiveThemeId(result.theme.id);
    } else {
      if (!editingTheme.name.trim()) {
        setEditorError('O nome do tema é obrigatório.');
        return;
      }
      saveOrUpdateCustomTheme(editingTheme);
      setActiveThemeId(editingTheme.id);
    }

    refreshThemes();
    setEditingTheme(null);
    showToast('Tema salvo com sucesso!');
  };

  const handleImportSubmit = () => {
    const result = validateThemeJson(importJsonText);
    if (!result.valid || !result.theme) {
      setImportError(result.error || 'JSON inválido.');
      return;
    }
    saveOrUpdateCustomTheme(result.theme);
    setActiveThemeId(result.theme.id);
    refreshThemes();
    setShowImportDialog(false);
    setImportJsonText('');
    setImportError(null);
    showToast(t('settings.themeImported'));
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = evt.target?.result;
      if (typeof content === 'string') {
        setImportJsonText(content);
        setImportError(null);
      }
    };
    reader.readAsText(file);
  };

  const handleSaveDefaultBranch = (branch: string) => {
    const clean = branch.trim() || 'main';
    setDefaultBranch(clean);
    try {
      localStorage.setItem('Gitma:default-branch', clean);
    } catch {}
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop settings-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="modal-card settings-modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header settings-header">
          <div className="modal-title-group">
            <h3 id="settings-title">{t('settings.title')}</h3>
          </div>
          {feedbackNotice && <div className="settings-toast-inline">{feedbackNotice}</div>}
          <button
            type="button"
            className="icon-button modal-close"
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={16} />
          </button>
        </header>

        <div className="settings-content-layout">
          {/* Menu Lateral de Navegação das Configurações */}
          <nav className="settings-sidebar" aria-label="Seções de configurações">
            <button
              type="button"
              className={`settings-nav-item ${activeSection === 'appearance' ? 'active' : ''}`}
              onClick={() => setActiveSection('appearance')}
            >
              <Palette size={16} />
              <span>{t('settings.appearance')}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${activeSection === 'language' ? 'active' : ''}`}
              onClick={() => setActiveSection('language')}
            >
              <Globe size={16} />
              <span>{t('settings.language')}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${activeSection === 'git' ? 'active' : ''}`}
              onClick={() => setActiveSection('git')}
            >
              <GitBranch size={16} />
              <span>{t('settings.git')}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${activeSection === 'terminal' ? 'active' : ''}`}
              onClick={() => setActiveSection('terminal')}
            >
              <Terminal size={16} />
              <span>{t('terminal.title')}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${activeSection === 'editor' ? 'active' : ''}`}
              onClick={() => setActiveSection('editor')}
            >
              <Code size={16} />
              <span>{t('editor.title')}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${activeSection === 'about' ? 'active' : ''}`}
              onClick={() => setActiveSection('about')}
            >
              <Info size={16} />
              <span>{t('settings.about')}</span>
            </button>
          </nav>

          {/* Área Principal de Configuração */}
          <main className="settings-panel-body">
            {/* SEÇÃO: APARÊNCIA & TEMAS */}
            {activeSection === 'appearance' && (
              <div className="settings-section">
                <div className="section-title-row">
                  <div>
                    <h4 className="settings-section-title">{t('settings.appearance')}</h4>
                    <p className="settings-section-desc">{t('settings.appearanceDesc')}</p>
                  </div>
                  <div className="section-actions-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowImportDialog(true)}
                      title={t('settings.importTheme')}
                    >
                      <FileUp size={13} />
                      <span>{t('settings.importTheme')}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleStartCreateTheme}
                      title={t('settings.newTheme')}
                    >
                      <Plus size={13} />
                      <span>{t('settings.newTheme')}</span>
                    </button>
                  </div>
                </div>

                {/* Lista / Grid de Temas */}
                <div className="theme-cards-grid">
                  {themes.map((th) => {
                    const isSelected = th.id === currentThemeId;
                    const isCustom = th.id.startsWith('theme-') || th.id.startsWith('custom-');

                    return (
                      <div
                        key={th.id}
                        className={`theme-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => handleSelectTheme(th.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            handleSelectTheme(th.id);
                          }
                        }}
                      >
                        <div className="theme-card-header">
                          <strong className="theme-name">{th.name}</strong>
                          {isSelected && <span className="theme-active-badge"><Check size={12} /></span>}
                        </div>

                        {th.author && <span className="theme-author">{th.author}</span>}

                        {/* Amostras de cores do tema */}
                        <div
                          className="theme-swatch-bar"
                          style={{ backgroundColor: th.colors.bg, borderColor: th.colors.border }}
                        >
                          <span
                            className="theme-dot"
                            style={{ backgroundColor: th.colors.surface }}
                            title="Surface"
                          />
                          <span
                            className="theme-dot"
                            style={{ backgroundColor: th.colors.accent }}
                            title="Accent"
                          />
                          <span
                            className="theme-dot"
                            style={{ backgroundColor: th.colors.green }}
                            title="Green"
                          />
                          <span
                            className="theme-dot"
                            style={{ backgroundColor: th.colors.red }}
                            title="Red"
                          />
                          <span
                            className="theme-dot"
                            style={{ backgroundColor: th.colors.text }}
                            title="Text"
                          />
                        </div>

                        {/* Ações do Cartão de Tema */}
                        <div className="theme-card-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="theme-action-btn"
                            onClick={() => handleExportTheme(th)}
                            title={t('settings.exportTheme')}
                          >
                            <Copy size={12} />
                          </button>

                          {isCustom && (
                            <>
                              <button
                                type="button"
                                className="theme-action-btn"
                                onClick={() => handleStartEditTheme(th)}
                                title={t('settings.editTheme')}
                              >
                                <Edit2 size={12} />
                              </button>
                              <button
                                type="button"
                                className="theme-action-btn theme-action-danger"
                                onClick={() => handleDeleteTheme(th)}
                                title={t('settings.deleteTheme')}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SEÇÃO: IDIOMA (i18n) */}
            {activeSection === 'language' && (
              <div className="settings-section">
                <h4 className="settings-section-title">{t('settings.language')}</h4>
                <p className="settings-section-desc">{t('settings.languageDesc')}</p>

                <div className="language-options-list">
                  {supportedLocales.map((loc) => {
                    const isSelected = loc.code === language;

                    return (
                      <div
                        key={loc.code}
                        className={`language-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => {
                          setLanguage(loc.code);
                          showToast(t('settings.languageChanged'));
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            setLanguage(loc.code);
                          }
                        }}
                      >
                        <span className="lang-flag">{loc.flag}</span>
                        <div className="lang-info">
                          <strong className="lang-native-name">{loc.nativeName}</strong>
                          <span className="lang-code-desc">{loc.name} ({loc.code})</span>
                        </div>
                        {isSelected && <Check size={16} className="lang-check-icon" />}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SEÇÃO: GIT & PREFERÊNCIAS */}
            {activeSection === 'git' && (
              <div className="settings-section">
                <h4 className="settings-section-title">{t('settings.git')}</h4>
                <p className="settings-section-desc">{t('settings.gitDesc')}</p>

                <div className="form-group settings-form-group">
                  <label htmlFor="settings-default-branch">
                    {t('settings.defaultBranch')}
                  </label>
                  <input
                    id="settings-default-branch"
                    type="text"
                    className="modal-input"
                    value={defaultBranch}
                    onChange={(e) => handleSaveDefaultBranch(e.target.value)}
                    placeholder="main"
                  />
                  <small className="form-help-text">
                    {t('settings.defaultBranchHelp')}
                  </small>
                </div>

                <div className="form-group settings-form-group">
                  <label htmlFor="settings-pull-strategy">
                    {t('settings.pullStrategy')}
                  </label>
                  <select
                    id="settings-pull-strategy"
                    className="modal-input modal-select"
                    value={pullStrategy}
                    onChange={(e) => setPullStrategy(e.target.value)}
                  >
                    <option value="ff-only">{t('settings.pullFfOnly')}</option>
                    <option value="rebase">{t('settings.pullRebase')}</option>
                    <option value="merge">{t('settings.pullMerge')}</option>
                    <option value="default">{t('settings.pullDefault')}</option>
                  </select>
                  <small className="form-help-text">
                    {t('settings.pullStrategyHelp')}
                  </small>
                </div>

                <div className="form-group settings-form-group">
                  <label htmlFor="settings-merge-strategy">
                    {t('settings.mergeStrategy')}
                  </label>
                  <select
                    id="settings-merge-strategy"
                    className="modal-input modal-select"
                    value={mergeStrategy}
                    onChange={(e) => setMergeStrategy(e.target.value)}
                  >
                    <option value="default">{t('settings.mergeDefault')}</option>
                    <option value="no-ff">{t('settings.mergeNoFf')}</option>
                    <option value="ff-only">{t('settings.mergeFfOnly')}</option>
                  </select>
                  <small className="form-help-text">
                    {t('settings.mergeStrategyHelp')}
                  </small>
                </div>

                {session && (
                  <div className="form-group settings-form-group">
                    <button type="button" className="btn btn-secondary" disabled={!!operation}
                      onClick={() => { onClose(); void runOperation('optimizeHistory'); }}>
                      {t('settings.optimizeHistory')}
                    </button>
                    <small className="form-help-text">
                      {t('settings.optimizeHistoryHelp', { repo: session.name })}
                    </small>
                  </div>
                )}
              </div>
            )}

            {/* SEÇÃO: TERMINAL */}
            {activeSection === 'terminal' && (
              <div className="settings-section">
                <div className="section-title-row">
                  <div className="section-title-info">
                    <h4 className="settings-section-title">{t('terminal.settingsTitle')}</h4>
                    <p className="settings-section-desc">{t('terminal.settingsDesc')}</p>
                  </div>
                  {session && (
                    <div className="section-actions-row">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void openTerminal()}
                        title={t('terminal.testTerminal')}
                      >
                        <Terminal size={13} />
                        <span>{t('terminal.testTerminal')}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="terminal-settings-grid">
                  {TERMINAL_PRESETS.map((preset) => {
                    const isSelected =
                      preset.id === 'custom'
                        ? preferredTerminal === 'custom' || !TERMINAL_PRESETS.some((p) => p.id !== 'custom' && p.id === preferredTerminal)
                        : preferredTerminal === preset.id;
                    const label =
                      preset.id === 'default'
                        ? t('terminal.defaultSystem')
                        : preset.id === 'custom'
                        ? t('terminal.custom')
                        : preset.name;

                    const handleSelect = () => {
                      if (preset.id === 'custom') {
                        const val = customTerminalInput.trim() || 'custom';
                        setPreferredTerminal(val);
                        document.getElementById('settings-custom-terminal')?.focus();
                        showToast(t('terminal.terminalChanged', { name: label }));
                      } else {
                        setPreferredTerminal(preset.id);
                        showToast(t('terminal.terminalChanged', { name: label }));
                      }
                    };

                    return (
                      <div
                        key={preset.id}
                        className={`terminal-preset-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={handleSelect}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            handleSelect();
                          }
                        }}
                      >
                        <div className="terminal-card-info">
                          <Terminal size={15} className="terminal-card-icon" />
                          <strong className="terminal-card-name">{label}</strong>
                        </div>
                        {isSelected && <Check size={16} className="terminal-check-icon" />}
                      </div>
                    );
                  })}
                </div>

                {/* Opção / Comando personalizado */}
                <div className="form-group settings-form-group" style={{ marginTop: '20px' }}>
                  <label htmlFor="settings-custom-terminal">
                    {t('terminal.customCommand')}
                  </label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      id="settings-custom-terminal"
                      type="text"
                      className="modal-input"
                      value={customTerminalInput}
                      onChange={(e) => setCustomTerminalInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && customTerminalInput.trim()) {
                          setPreferredTerminal(customTerminalInput.trim());
                          showToast(t('terminal.terminalChanged', { name: customTerminalInput.trim() }));
                        }
                      }}
                      placeholder={t('terminal.customPlaceholder')}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!customTerminalInput.trim() || customTerminalInput.trim() === preferredTerminal}
                      onClick={() => {
                        if (customTerminalInput.trim()) {
                          setPreferredTerminal(customTerminalInput.trim());
                          showToast(t('terminal.terminalChanged', { name: customTerminalInput.trim() }));
                        }
                      }}
                    >
                      {t('terminal.save')}
                    </button>
                  </div>
                  <small className="form-help-text">
                    {t('terminal.customPrompt')}
                  </small>
                </div>
              </div>
            )}

            {/* SEÇÃO: EDITOR DE CÓDIGO */}
            {activeSection === 'editor' && (
              <div className="settings-section">
                <div className="section-title-row">
                  <div className="section-title-info">
                    <h4 className="settings-section-title">{t('editor.settingsTitle')}</h4>
                    <p className="settings-section-desc">{t('editor.settingsDesc')}</p>
                  </div>
                  {session && (
                    <div className="section-actions-row">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          void runOperation('openEditor', [], session.root);
                          showToast(t('editor.testOpened'));
                        }}
                        title={t('editor.testEditor')}
                      >
                        <Code size={13} />
                        <span>{t('editor.testEditor')}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="terminal-settings-grid">
                  {EDITOR_PRESETS.map((preset) => {
                    const isSelected =
                      preset.id === 'custom'
                        ? preferredEditor === 'custom' || !EDITOR_PRESETS.some((p) => p.id !== 'custom' && p.id === preferredEditor)
                        : preferredEditor === preset.id;
                    const label =
                      preset.id === 'default'
                        ? t('editor.defaultSystem')
                        : preset.id === 'custom'
                        ? t('editor.custom')
                        : preset.name;

                    const handleSelect = () => {
                      if (preset.id === 'custom') {
                        const val = customEditorInput.trim() || 'custom';
                        setPreferredEditor(val);
                        document.getElementById('settings-custom-editor')?.focus();
                        showToast(t('editor.editorChanged', { name: label }));
                      } else {
                        setPreferredEditor(preset.id);
                        showToast(t('editor.editorChanged', { name: label }));
                      }
                    };

                    return (
                      <div
                        key={preset.id}
                        className={`terminal-preset-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={handleSelect}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            handleSelect();
                          }
                        }}
                      >
                        <div className="terminal-card-info">
                          <Code size={15} className="terminal-card-icon" />
                          <strong className="terminal-card-name">{label}</strong>
                        </div>
                        {isSelected && <Check size={16} className="terminal-check-icon" />}
                      </div>
                    );
                  })}
                </div>

                {/* Opção / Comando personalizado */}
                <div className="form-group settings-form-group" style={{ marginTop: '20px' }}>
                  <label htmlFor="settings-custom-editor">
                    {t('editor.customCommand')}
                  </label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      id="settings-custom-editor"
                      type="text"
                      className="modal-input"
                      value={customEditorInput}
                      onChange={(e) => setCustomEditorInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && customEditorInput.trim()) {
                          setPreferredEditor(customEditorInput.trim());
                          showToast(t('editor.editorChanged', { name: customEditorInput.trim() }));
                        }
                      }}
                      placeholder={t('editor.customPlaceholder')}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!customEditorInput.trim() || customEditorInput.trim() === preferredEditor}
                      onClick={() => {
                        if (customEditorInput.trim()) {
                          setPreferredEditor(customEditorInput.trim());
                          showToast(t('editor.editorChanged', { name: customEditorInput.trim() }));
                        }
                      }}
                    >
                      {t('editor.save')}
                    </button>
                  </div>
                  <small className="form-help-text">
                    {t('editor.customPrompt')}
                  </small>
                </div>
              </div>
            )}

            {/* SEÇÃO: SOBRE */}
            {activeSection === 'about' && (
              <div className="settings-section about-section">
                <div className="about-hero">
                  <img src={logoSvg} alt="Gitma" className="about-hero-logo" />
                  <h3>Gitma Desktop</h3>
                  <span className="about-version">v{APP_VERSION} • Tauri v2 + Rust</span>
                </div>

                <p className="about-desc">{t('settings.aboutText')}</p>

                <div className="about-meta-list">
                  <div className="about-meta-item">
                    <span>{t('settings.repository')}:</span>
                    <a
                      href="https://github.com/maicondallg/Gitma"
                      target="_blank"
                      rel="noreferrer"
                      className="about-link"
                    >
                      github.com/maicondallg/Gitma
                    </a>
                  </div>
                  <div className="about-meta-item">
                    <span>{t('settings.author')}:</span>
                    <strong>Maicon Dall'Agnol</strong>
                  </div>
                </div>

                <div className="about-updates-card">
                  <h4 className="about-updates-title">{t('updates.sectionTitle')}</h4>

                  <div className="about-updates-rows">
                    <div className="about-meta-item">
                      <span>{t('updates.installedVersion')}</span>
                      <strong>v{installedVersion}</strong>
                    </div>
                    <div className="about-meta-item">
                      <span>{t('updates.availableVersion')}</span>
                      <strong className={availableVersion ? 'about-updates-available-ver' : ''}>
                        {availableVersion
                          ? `v${availableVersion}`
                          : updateStatus === 'checking'
                          ? t('updates.checking')
                          : t('updates.upToDate')}
                      </strong>
                    </div>
                    <div className="about-meta-item">
                      <span>{t('updates.lastChecked')}</span>
                      <span>{formatLastChecked(lastCheckedAt)}</span>
                    </div>
                  </div>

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
                          {updateStatus === 'installing'
                            ? t('updates.installingTitle', { version: availableVersion ?? '' })
                            : totalBytes && totalBytes > 0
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

                  {updateError && <div className="form-error">{updateError}</div>}

                  <label className="about-updates-checkbox">
                    <input
                      type="checkbox"
                      checked={autoCheck}
                      onChange={(e) => setAutoCheck(e.target.checked)}
                    />
                    <span>{t('updates.autoCheck')}</span>
                  </label>

                  <div className="about-updates-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={
                        updateStatus === 'checking' ||
                        updateStatus === 'downloading' ||
                        updateStatus === 'installing'
                      }
                      onClick={() => void checkForUpdates({ manual: true })}
                    >
                      {updateStatus === 'checking' ? t('updates.checking') : t('updates.checkNow')}
                    </button>

                    {updateStatus === 'available' && availableVersion && (
                      <>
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
                      </>
                    )}

                    {updateStatus === 'installed' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void relaunchApp()}
                      >
                        {t('updates.relaunchNow')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>

        {/* SUBMODAL: IMPORTAR TEMA JSON */}
        {showImportDialog && (
          <div className="modal-backdrop submodal-backdrop" onClick={() => setShowImportDialog(false)}>
            <div className="modal-card submodal-card" onClick={(e) => e.stopPropagation()}>
              <header className="modal-header">
                <div className="modal-title-group">
                  <FileUp size={16} />
                  <h4>{t('settings.importTheme')}</h4>
                </div>
                <button
                  type="button"
                  className="icon-button modal-close"
                  onClick={() => setShowImportDialog(false)}
                >
                  <X size={14} />
                </button>
              </header>

              <div className="modal-form">
                <div className="file-upload-row">
                  <label className="btn btn-secondary file-upload-btn">
                    <Download size={13} />
                    <span>Carregar arquivo .json</span>
                    <input type="file" accept=".json" onChange={handleFileUpload} />
                  </label>
                  <span className="file-upload-hint">ou cole o JSON abaixo:</span>
                </div>

                <textarea
                  className="modal-textarea json-textarea"
                  rows={10}
                  value={importJsonText}
                  onChange={(e) => {
                    setImportJsonText(e.target.value);
                    if (importError) setImportError(null);
                  }}
                  placeholder='{\n  "name": "Meu Tema",\n  "type": "dark",\n  "colors": {\n    "bg": "#111315", ...\n  }\n}'
                />

                {importError && <div className="form-error">{importError}</div>}

                <footer className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setShowImportDialog(false)}
                  >
                    {t('settings.themeEditorCancel')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!importJsonText.trim()}
                    onClick={handleImportSubmit}
                  >
                    Importar e Ativar
                  </button>
                </footer>
              </div>
            </div>
          </div>
        )}

        {/* SUBMODAL: EDITOR DE TEMA (VISUAL / JSON) */}
        {editingTheme && (
          <div className="modal-backdrop submodal-backdrop" onClick={() => setEditingTheme(null)}>
            <div className="modal-card submodal-card theme-editor-card" onClick={(e) => e.stopPropagation()}>
              <header className="modal-header">
                <div className="modal-title-group">
                  <Edit2 size={16} />
                  <h4>{t('settings.themeEditorTitle')}</h4>
                </div>
                <div className="editor-mode-toggle">
                  <button
                    type="button"
                    className={`btn btn-xs ${editorMode === 'visual' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => {
                      setEditorMode('visual');
                      try {
                        const parsed = JSON.parse(editorJson);
                        setEditingTheme(parsed);
                      } catch {}
                    }}
                  >
                    Visual
                  </button>
                  <button
                    type="button"
                    className={`btn btn-xs ${editorMode === 'json' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => {
                      setEditorMode('json');
                      setEditorJson(exportThemeJson(editingTheme));
                    }}
                  >
                    <Code size={12} />
                    <span>JSON</span>
                  </button>
                </div>
                <button
                  type="button"
                  className="icon-button modal-close"
                  onClick={() => setEditingTheme(null)}
                >
                  <X size={14} />
                </button>
              </header>

              <div className="modal-form theme-editor-form">
                {editorMode === 'visual' ? (
                  <>
                    <div className="form-row-2">
                      <div className="form-group">
                        <label>{t('settings.themeName')}</label>
                        <input
                          type="text"
                          className="modal-input"
                          value={editingTheme.name}
                          onChange={(e) =>
                            setEditingTheme({ ...editingTheme, name: e.target.value })
                          }
                        />
                      </div>
                      <div className="form-group">
                        <label>{t('settings.themeType')}</label>
                        <select
                          className="modal-input modal-select"
                          value={editingTheme.type}
                          onChange={(e) =>
                            setEditingTheme({
                              ...editingTheme,
                              type: e.target.value as 'dark' | 'light',
                            })
                          }
                        >
                          <option value="dark">{t('settings.dark')}</option>
                          <option value="light">{t('settings.light')}</option>
                        </select>
                      </div>
                    </div>

                    <div className="theme-color-fields-grid">
                      {(
                        [
                          ['bg', 'Fundo Geral'],
                          ['surface', 'Painéis e Superfícies'],
                          ['raised', 'Elementos Elevados'],
                          ['border', 'Bordas e Linhas'],
                          ['text', 'Texto Principal'],
                          ['muted', 'Texto Suave'],
                          ['accent', 'Cor de Destaque'],
                          ['green', 'Verde / Adições'],
                          ['red', 'Vermelho / Remoções'],
                          ['selected', 'Fundo de Seleção'],
                        ] as [keyof ThemeColors, string][]
                      ).map(([key, label]) => (
                        <div key={key} className="color-field-item">
                          <label>{label}</label>
                          <div className="color-input-wrapper">
                            <input
                              type="color"
                              className="color-picker-input"
                              value={editingTheme.colors[key] || '#000000'}
                              onChange={(e) =>
                                setEditingTheme({
                                  ...editingTheme,
                                  colors: { ...editingTheme.colors, [key]: e.target.value },
                                })
                              }
                            />
                            <input
                              type="text"
                              className="modal-input color-hex-input"
                              value={editingTheme.colors[key] || ''}
                              onChange={(e) =>
                                setEditingTheme({
                                  ...editingTheme,
                                  colors: { ...editingTheme.colors, [key]: e.target.value },
                                })
                              }
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <textarea
                    className="modal-textarea json-textarea"
                    rows={14}
                    value={editorJson}
                    onChange={(e) => {
                      setEditorJson(e.target.value);
                      if (editorError) setEditorError(null);
                    }}
                  />
                )}

                {editorError && <div className="form-error">{editorError}</div>}

                <footer className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setEditingTheme(null)}
                  >
                    {t('settings.themeEditorCancel')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleSaveEditedTheme}
                  >
                    {t('settings.themeEditorSave')}
                  </button>
                </footer>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
