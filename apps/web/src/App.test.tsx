import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createInitialState } from '@backgammon/core';
import { reloadApp } from '@/lib/reload';
import { fetchRuntimeConfig } from '@/lib/runtimeConfig';
import { SAVED_GAME_STORAGE_KEY, SHARED_GAME_STORAGE_KEY } from '@/lib/savedGame';
import { App } from './App';

vi.mock('@/lib/appVersion', () => ({ APP_VERSION: 'v1.2.3' }));
vi.mock('@/lib/reload', () => ({ reloadApp: vi.fn() }));
vi.mock('@/lib/runtimeConfig', () => ({ fetchRuntimeConfig: vi.fn() }));

const fetchRuntimeConfigMock = vi.mocked(fetchRuntimeConfig);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fetchRuntimeConfigMock.mockResolvedValue({ appVersion: 'v1.2.3' });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('App', () => {
  it('renders the board and opening status', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /backgammon/i })).toBeDefined();
    expect(screen.getByText(/blanc doit lancer/i, { ignore: '.sr-only' })).toBeDefined();
    // 24 points are rendered.
    expect(screen.getAllByLabelText(/^flèche \d+,/)).toHaveLength(24);
  });

  it('rolls into the moving phase', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^lancer les dés( des blancs)?$/i }));
    expect(await screen.findByText(/doit jouer/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('switches between playing the AI and playing online', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /^en ligne$/i }));
    // Online opens on its room picker — no socket until a room is created or joined.
    expect(screen.getByLabelText('Code du salon')).toBeDefined();
    expect(screen.queryByRole('button', { name: /^lancer les dés( des blancs)?$/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^contre l'ia$/i }));
    expect(screen.getAllByLabelText(/^flèche \d+,/)).toHaveLength(24);
  });

  it('keeps the game against the AI across a trip online and back', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^lancer les dés( des blancs)?$/i }));
    await screen.findByText(/doit jouer/i, { ignore: '.sr-only' });
    const dice = screen.getByLabelText('dés').textContent;

    fireEvent.click(screen.getByRole('button', { name: /^en ligne$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^contre l'ia$/i }));

    expect(screen.getByText(/doit jouer/i, { ignore: '.sr-only' })).toBeDefined();
    expect(screen.getByLabelText('dés').textContent).toBe(dice);
  });

  it('opens again on the game two people were sharing', async () => {
    const first = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Local' }));
    fireEvent.click(screen.getByRole('button', { name: /^lancer les dés( des blancs)?$/i }));
    expect(await screen.findByText('Blanc doit jouer', { ignore: '.sr-only' })).toBeDefined();
    first.unmount();

    render(<App />);
    expect(screen.getByText('Blanc doit jouer', { ignore: '.sr-only' })).toBeDefined();

    // The game against the AI is its own, untouched by the one just played.
    fireEvent.click(screen.getByRole('button', { name: /^contre l'ia$/i }));
    expect(screen.getByText('Blanc doit lancer (vous)', { ignore: '.sr-only' })).toBeDefined();
  });

  it('shows the running version', () => {
    render(<App />);
    expect(screen.getByTestId('app-version').textContent).toBe('Version v1.2.3');
  });

  it('offers the update instead of reloading a local game away', async () => {
    fetchRuntimeConfigMock.mockResolvedValue({ appVersion: 'v1.3.0' });
    render(<App />);

    expect(await screen.findByTestId('update-banner')).toBeDefined();
    expect(reloadApp).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: /mettre à jour/i })[0]);
    expect(reloadApp).toHaveBeenCalledTimes(1);
  });

  it('takes the pending update when a new game is started', async () => {
    fetchRuntimeConfigMock.mockResolvedValue({ appVersion: 'v1.3.0' });
    render(<App />);
    await screen.findByTestId('update-banner');

    // "Nouvelle partie" lives behind the header menu now — see `HeaderMenu`.
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));

    // Two taps: the destructive button arms before it fires.
    const newGame = screen.getByRole('button', { name: /nouvelle partie/i });
    fireEvent.click(newGame);
    fireEvent.click(newGame);
    expect(reloadApp).toHaveBeenCalledTimes(1);
  });

  it.each(["Contre l'IA", 'Local'])('comes back from that update on a new game, not the old one: %s', async (mode) => {
    fetchRuntimeConfigMock.mockResolvedValue({ appVersion: 'v1.3.0' });
    const before = render(<App />);
    await screen.findByTestId('update-banner');
    fireEvent.click(screen.getByRole('button', { name: mode }));
    fireEvent.click(screen.getByRole('button', { name: /^lancer les dés( des blancs)?$/i }));
    await screen.findByText(/doit jouer/i, { ignore: '.sr-only' });

    // What is in storage as the reload starts is what it will restore.
    let saved: (string | null)[] = [];
    const keys = [SAVED_GAME_STORAGE_KEY, SHARED_GAME_STORAGE_KEY];
    vi.mocked(reloadApp).mockImplementationOnce(() => {
      saved = keys.map((key) => localStorage.getItem(key));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const newGame = screen.getByRole('button', { name: /nouvelle partie/i });
    fireEvent.click(newGame);
    fireEvent.click(newGame);
    before.unmount();

    const key = mode === 'Local' ? 1 : 0;
    expect(JSON.parse(saved[key] ?? 'null')).toEqual(createInitialState('white'));
  });

  it.each(["Contre l'IA", 'Local'])(
    'leaves the game another tab saved since for that update to bring back: %s',
    async (mode) => {
      fetchRuntimeConfigMock.mockResolvedValue({ appVersion: 'v1.3.0' });
      const before = render(<App />);
      await screen.findByTestId('update-banner');
      fireEvent.click(screen.getByRole('button', { name: mode }));

      // A second tab of the profile played on in the same mode and was closed; this
      // one still shows the opening, and the confirmation was about that.
      const key = mode === 'Local' ? SHARED_GAME_STORAGE_KEY : SAVED_GAME_STORAGE_KEY;
      const opening = createInitialState('white');
      const theirs = JSON.stringify({ ...opening, cube: { ...opening.cube, value: 4 } });
      localStorage.setItem(key, theirs);

      let saved: string | null = null;
      vi.mocked(reloadApp).mockImplementationOnce(() => {
        saved = localStorage.getItem(key);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      const newGame = screen.getByRole('button', { name: /nouvelle partie/i });
      fireEvent.click(newGame);
      fireEvent.click(newGame);
      before.unmount();

      expect(reloadApp).toHaveBeenCalledTimes(1);
      expect(saved).toBe(theirs);
    },
  );

  it('blocks play below the supported version floor', async () => {
    fetchRuntimeConfigMock.mockResolvedValue({ appVersion: 'v2.0.0', minimumSupportedVersion: 'v2.0.0' });
    render(<App />);

    const overlay = await screen.findByTestId('update-required-overlay');
    expect(overlay.textContent).toContain('Mise à jour requise');
    // A required update never offers the dismissible banner.
    expect(screen.queryByTestId('update-banner')).toBeNull();
    expect(reloadApp).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^recharger$/i }));
    expect(reloadApp).toHaveBeenCalledTimes(1);
  });

  it('confirms an up-to-date check from the footer', async () => {
    render(<App />);

    // The check fired on mount has to settle before the button is idle again.
    fireEvent.click(await screen.findByRole('button', { name: /rechercher une mise à jour/i }));
    await waitFor(() => expect(screen.getByText('À jour')).toBeDefined());
  });

  it('reports the version it just updated from', async () => {
    localStorage.setItem('backgammon:last-seen-version', 'v1.0.0');
    render(<App />);

    expect(screen.getByTestId('updated-notice').textContent).toContain('Mis à jour en v1.2.3');
    fireEvent.click(screen.getByRole('button', { name: /fermer/i }));
    expect(screen.queryByTestId('updated-notice')).toBeNull();
  });
});
