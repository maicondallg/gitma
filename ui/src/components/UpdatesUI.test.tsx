import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UpdateToast } from './UpdateToast';
import { NotificationHistory } from './NotificationHistory';
import { SettingsModal } from './SettingsModal';
import { useAppStore } from '../store/app';
import { useUpdatesStore } from '../store/updates';
import { setUpdaterAdapter } from '../lib/updater';

describe('Updates UI components', () => {
  beforeEach(() => {
    localStorage.clear();
    setUpdaterAdapter(null);
    useUpdatesStore.getState().resetForTests();
    useAppStore.setState({ notice: null });
  });

  afterEach(() => {
    cleanup();
    setUpdaterAdapter(null);
    vi.restoreAllMocks();
  });

  it('renders UpdateToast for available, downloading, installed, and error states', () => {
    const installSpy = vi.fn(async () => undefined);
    const notesSpy = vi.fn(async () => undefined);
    const relaunchSpy = vi.fn(async () => undefined);

    useUpdatesStore.setState({
      status: 'available',
      currentVersion: '0.1.16',
      availableVersion: '0.1.18',
      toastVisible: true,
      installUpdate: installSpy,
      openReleaseNotes: notesSpy,
      relaunchApp: relaunchSpy,
    });

    const { rerender } = render(<UpdateToast />);
    expect(screen.getByText('Nova versão disponível')).toBeInTheDocument();
    expect(screen.getByText('Gitma 0.1.18 disponível')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ver novidades' }));
    expect(notesSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }));
    expect(installSpy).toHaveBeenCalledTimes(1);

    useUpdatesStore.setState({
      status: 'downloading',
      downloadedBytes: 4_800_000,
      totalBytes: 7_500_000,
      progressPercent: 64,
    });
    rerender(<UpdateToast />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '64');
    expect(screen.getByText('64%')).toBeInTheDocument();

    useUpdatesStore.setState({ status: 'installed' });
    rerender(<UpdateToast />);
    fireEvent.click(screen.getByRole('button', { name: 'Reiniciar agora' }));
    expect(relaunchSpy).toHaveBeenCalledTimes(1);

    useUpdatesStore.setState({ status: 'error', error: 'Falha de rede' });
    rerender(<UpdateToast />);
    expect(screen.getByRole('alert')).toHaveTextContent('Falha de rede');
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });

  it('renders bell badge and dedicated update card in NotificationHistory without losing it on Clear', () => {
    useUpdatesStore.setState({
      status: 'available',
      availableVersion: '0.1.18',
      toastVisible: false,
    });
    useAppStore.setState({
      notice: { category: 'success', message: 'Push concluído' },
    });

    const { container } = render(<NotificationHistory />);
    expect(container.querySelector('.notification-update-dot')).toBeInTheDocument();
    expect(screen.getByText('Gitma 0.1.18 disponível')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar agora' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lembrar em 24h' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ignorar esta versão' })).toBeInTheDocument();

    const clearBtn = screen.getByRole('button', { name: 'Limpar' });
    expect(clearBtn).not.toBeDisabled();
    fireEvent.click(clearBtn);

    // Update card remains after clearing Git notifications
    expect(screen.getByText('Gitma 0.1.18 disponível')).toBeInTheDocument();
    expect(clearBtn).toBeDisabled();
  });

  it('renders Updates section inside SettingsModal About tab', () => {
    const checkSpy = vi.fn(async () => undefined);
    const installSpy = vi.fn(async () => undefined);

    useUpdatesStore.setState({
      status: 'available',
      currentVersion: '0.1.16',
      availableVersion: '0.1.18',
      autoCheck: true,
      checkForUpdates: checkSpy,
      installUpdate: installSpy,
    });

    render(<SettingsModal isOpen={true} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sobre' }));

    expect(screen.getByText('Atualizações')).toBeInTheDocument();
    expect(screen.getByText('v0.1.16')).toBeInTheDocument();
    expect(screen.getByText('v0.1.18')).toBeInTheDocument();

    const checkbox = screen.getByRole('checkbox', {
      name: 'Verificar atualizações automaticamente',
    });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(useUpdatesStore.getState().autoCheck).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Verificar agora' }));
    expect(checkSpy).toHaveBeenCalledWith({ manual: true });

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }));
    expect(installSpy).toHaveBeenCalledTimes(1);
  });
});
