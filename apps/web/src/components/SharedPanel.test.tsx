import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createInitialState, OFF, type GameState } from '@backgammon/core';
import { saveGame, SHARED_GAME_STORAGE_KEY } from '@/lib/savedGame';
import { HANDOVER_MS } from '@/useSharedGame';
import { SharedPanel } from './LocalPanel';

const renderAt = (state: GameState) => {
  saveGame(state, SHARED_GAME_STORAGE_KEY);
  const view = render(<SharedPanel />);
  // A restored game rests before anybody may play.
  act(() => vi.advanceTimersByTime(HANDOVER_MS));
  return view;
};

const shown = { ignore: '.sr-only' };
const firstPoint = (root: HTMLElement) => root.querySelector('[data-point]')?.getAttribute('data-point');

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('SharedPanel', () => {
  it('names the player on turn and says "vous" to nobody', () => {
    renderAt(createInitialState('black'));
    expect(screen.getByText('Noir doit lancer', shown)).toBeDefined();
    expect(screen.queryByText(/vous jouez/i)).toBeNull();
  });

  it('keeps the board the same way round for both players', () => {
    const white = renderAt(createInitialState('white'));
    const drawn = firstPoint(white.container);
    white.unmount();
    expect(firstPoint(renderAt(createInitialState('black')).container)).toBe(drawn);
  });

  it('names who offers a double, and asks the other', () => {
    renderAt({ ...createInitialState('white'), phase: 'doubleOffered', doubleOfferedBy: 'white' });
    expect(screen.getByText('Blanc propose un doublement — prenez à ×2 ou refusez', shown)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Refuser' }));
    expect(screen.getByText(/^Blanc gagne une partie simple/, shown)).toBeDefined();
  });

  it('names the owner of the cube', () => {
    renderAt({ ...createInitialState('white'), cube: { value: 2, owner: 'black' } });
    expect(screen.getByRole('img', { name: 'videau ×2, aux noirs' })).toBeDefined();
  });

  it('lets black enter from the far end of the bar', () => {
    const base = createInitialState('black');
    const points = [...base.board.points];
    points[0] = -1;
    renderAt({
      ...base,
      board: { ...base.board, points, bar: { white: 0, black: 1 } },
      phase: 'moving',
      roll: [3, 2],
      remaining: [3, 2],
    });
    fireEvent.click(screen.getByRole('button', { name: /^barre, pions blancs : 0, pions noirs : 1, vous devez/ }));
    fireEvent.click(screen.getByRole('button', { name: /^flèche 3,.*destination possible/ }));
    expect(screen.getByRole('button', { name: /^flèche 3, 1 pion noir/ })).toBeDefined();
  });

  it('lets black bear off into the far tray', () => {
    const base = createInitialState('black');
    const points = Array.from({ length: 24 }, () => 0);
    points[23] = -2;
    points[0] = 2;
    const { container } = renderAt({
      ...base,
      board: { points, bar: { white: 0, black: 0 }, off: { white: 13, black: 13 } },
      phase: 'moving',
      roll: [2, 1],
      remaining: [2, 1],
    });
    fireEvent.click(screen.getByRole('button', { name: /^flèche 24,/ }));
    const tray = screen.getByRole('button', { name: /^noirs sortis, 13 sur 15, destination/ });
    expect(tray.dataset.dropZone).toBe(String(OFF));
    fireEvent.click(tray);
    expect(container.querySelector('[data-tray="black"]')?.getAttribute('aria-label')).toMatch(/14 sur 15/);
  });
});
