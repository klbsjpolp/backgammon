import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { allowedFor, createInitialState, type GameState } from '@backgammon/core';
import { HeaderSlotContext } from '@/headerSlot';
import type { LocalGame } from '@/useLocalGame';
import { useLocalGame } from '@/useLocalGame';
import { LocalPanel } from './LocalPanel';

vi.mock('@/useLocalGame', () => ({ useLocalGame: vi.fn() }));

const useLocalGameMock = vi.mocked(useLocalGame);

/**
 * The local game at `state`, allowed exactly what the referee allows the human.
 * The panel builds its controls from this with the real `useSeat`, so what the
 * buttons do is `useSeat`'s and `TurnControls`' to test; what is left here is
 * what only this panel says and where it puts it.
 */
const gameAt = (state: GameState = createInitialState('white')): LocalGame => ({
  seat: { state, you: 'white', allowed: allowedFor(state, 'white'), submit: vi.fn() },
  newGame: vi.fn(),
});

const renderPanel = (state?: GameState) => {
  const game = gameAt(state);
  useLocalGameMock.mockReturnValue(game);
  render(<LocalPanel />);
  return game;
};

beforeEach(() => {
  useLocalGameMock.mockReset();
});

describe('LocalPanel', () => {
  it('shows whose turn it is and the running cube and pip counts', () => {
    renderPanel();
    expect(screen.getByText(/blanc doit lancer \(vous\)/i, { ignore: '.sr-only' })).toBeDefined();
    expect(screen.getByText(/videau ×1 · pips B 167 \/ N 167/)).toBeDefined();
  });

  it('marks the AI turn', () => {
    renderPanel(createInitialState('black'));
    expect(screen.getByText(/noir doit lancer \(IA\)/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('draws the roll on the board, not in the block of buttons', () => {
    renderPanel({ ...createInitialState('white'), phase: 'moving', roll: [6, 5], remaining: [6, 5] });
    const controls = screen.getByRole('button', { name: /^défaire/i }).parentElement?.parentElement;
    const dice = screen.getByLabelText('dés');
    expect(controls?.contains(dice)).toBe(false);
    expect(dice.closest('.board-frame')).not.toBeNull();
  });

  it('starts a new game only after the tap is confirmed', () => {
    const game = renderPanel();
    const newGame = () => screen.getByRole('button', { name: /nouvelle partie/i });

    // A single (possibly stray) tap only arms the button.
    fireEvent.click(newGame());
    expect(game.newGame).not.toHaveBeenCalled();
    expect(newGame().textContent).toMatch(/recommencer \?/i);

    fireEvent.click(newGame());
    expect(game.newGame).toHaveBeenCalled();
    expect(newGame().textContent).toMatch(/nouvelle partie/i);
  });

  it('starts a new game on the first tap once the game is over', () => {
    const over: GameState = {
      ...createInitialState('white'),
      phase: 'gameOver',
      result: { winner: 'white', kind: 'single', points: 1, cubeValue: 1 },
    };
    const game = renderPanel(over);

    // Nothing is left to protect, so there is nothing to confirm.
    fireEvent.click(screen.getByRole('button', { name: /nouvelle partie/i }));
    expect(game.newGame).toHaveBeenCalled();
  });

  it('offers take and drop when the AI doubles, and reports the stake', () => {
    const offered: GameState = {
      ...createInitialState('black'),
      phase: 'doubleOffered',
      doubleOfferedBy: 'black',
      cube: { value: 2, owner: 'black' },
    };
    renderPanel(offered);

    expect(
      screen.getByText(/IA propose un doublement — prenez à ×4 ou refusez/i, { ignore: '.sr-only' }),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: /prendre/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /refuser/i })).toBeDefined();
  });

  it('does not offer take and drop for your own double', () => {
    const offered: GameState = { ...createInitialState('white'), phase: 'doubleOffered', doubleOfferedBy: 'white' };
    renderPanel(offered);

    // Your own offer: named as yours, and without the stake — you are not the
    // one deciding about it.
    expect(screen.getByText(/vous proposez un doublement$/i, { ignore: '.sr-only' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /prendre/i })).toBeNull();
  });

  it('announces the final result', () => {
    const won: GameState = {
      ...createInitialState('white'),
      phase: 'gameOver',
      result: { winner: 'white', kind: 'backgammon', points: 3, cubeValue: 1 },
    };
    renderPanel(won);
    // You are white, so the result is addressed to you rather than narrated.
    expect(screen.getByText(/vous gagnez un backgammon — 3 points/i, { ignore: '.sr-only' })).toBeDefined();
  });
});

describe('LocalPanel — a roll nobody could play', () => {
  const withNoPlay = (player: 'white' | 'black'): GameState => ({
    ...createInitialState(player === 'white' ? 'black' : 'white'),
    noPlay: { player, roll: [6, 5] },
  });

  it('says what the AI rolled when it could not move', () => {
    renderPanel(withNoPlay('black'));
    // The turn passed straight back, so this is the only trace of the roll.
    expect(screen.getByText(/IA a fait 6-5 et n'a pas pu jouer/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('says so about your own roll too', () => {
    renderPanel(withNoPlay('white'));
    expect(screen.getByText(/vous avez fait 6-5 et n'avez pas pu jouer/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('lets the line saying so truncate instead of widening the whole page', () => {
    renderPanel(withNoPlay('black'));
    const line = screen.getByText(/IA a fait 6-5/i, { ignore: '.sr-only' });

    // `truncate` is `white-space: nowrap`, and the automatic minimum size of a
    // grid item is its min-content — which for nowrap text is the whole
    // sentence. With nothing between them allowed to shrink, the column sized
    // itself to the longest thing the status could ever say: the page went 464px
    // wide inside a 390px phone and the board slid 53px sideways as the message
    // appeared, then back a turn later. The vertical half of that shift is what
    // the two-line reservation above already pays for.
    expect(line.className).toContain('truncate');
    expect(line.closest('.min-w-0')).not.toBeNull();
  });

  it('says nothing when the last roll was playable', () => {
    renderPanel();
    expect(screen.queryByText(/n'a pas pu jouer/i, { ignore: '.sr-only' })).toBeNull();
  });
});

describe('LocalPanel — the header menu', () => {
  const slotNode = document.createElement('div');

  beforeEach(() => {
    document.body.appendChild(slotNode);
  });

  afterEach(() => {
    slotNode.remove();
  });

  it('portals "Nouvelle partie" into the header slot when one is offered', () => {
    const game = gameAt();
    useLocalGameMock.mockReturnValue(game);
    render(
      <HeaderSlotContext.Provider value={{ node: slotNode, closeMenu: vi.fn() }}>
        <LocalPanel />
      </HeaderSlotContext.Provider>,
    );

    expect(slotNode.contains(screen.getByRole('button', { name: /nouvelle partie/i }))).toBe(true);
  });

  it('closes the menu once the new game actually starts', () => {
    const game = gameAt();
    useLocalGameMock.mockReturnValue(game);
    const closeMenu = vi.fn();
    render(
      <HeaderSlotContext.Provider value={{ node: slotNode, closeMenu }}>
        <LocalPanel />
      </HeaderSlotContext.Provider>,
    );

    const newGame = () => screen.getByRole('button', { name: /nouvelle partie/i });
    fireEvent.click(newGame()); // arms it
    expect(closeMenu).not.toHaveBeenCalled();

    fireEvent.click(newGame()); // confirms it
    expect(game.newGame).toHaveBeenCalled();
    expect(closeMenu).toHaveBeenCalled();
  });

  it('reports that the header menu has something to offer while the game is on', () => {
    const onHeaderActionChange = vi.fn();
    useLocalGameMock.mockReturnValue(gameAt());
    render(<LocalPanel onHeaderActionChange={onHeaderActionChange} />);
    expect(onHeaderActionChange).toHaveBeenCalledWith(true);
  });

  it('moves "Nouvelle partie" out of the header menu and next to the result once the game is over', () => {
    const onHeaderActionChange = vi.fn();
    const over: GameState = {
      ...createInitialState('white'),
      phase: 'gameOver',
      result: { winner: 'white', kind: 'single', points: 1, cubeValue: 1 },
    };
    const game = gameAt(over);
    useLocalGameMock.mockReturnValue(game);
    render(
      <HeaderSlotContext.Provider value={{ node: slotNode, closeMenu: vi.fn() }}>
        <LocalPanel onHeaderActionChange={onHeaderActionChange} />
      </HeaderSlotContext.Provider>,
    );

    // Nothing left for the menu to open on...
    expect(slotNode.contains(screen.queryByRole('button', { name: /nouvelle partie/i }))).toBe(false);
    expect(onHeaderActionChange).toHaveBeenCalledWith(false);
    // ...because the one copy in the tree now stands beside the result instead.
    const result = screen.getByText(/vous gagnez/i, { ignore: '.sr-only' });
    const newGame = screen.getByRole('button', { name: /nouvelle partie/i });
    expect(newGame.parentElement?.contains(result)).toBe(true);
  });
});
