import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createInitialState, type Allowed, type GameState } from '@backgammon/core';
import { HeaderSlotContext } from '@/headerSlot';
import type { LocalGame } from '@/useLocalGame';
import { useLocalGame } from '@/useLocalGame';
import { LocalPanel } from './LocalPanel';

vi.mock('@/useLocalGame', () => ({ useLocalGame: vi.fn() }));

const useLocalGameMock = vi.mocked(useLocalGame);

const may = (allowed: Partial<Allowed> = {}): Allowed => ({
  roll: false,
  double: false,
  undo: false,
  respond: false,
  moves: [],
  ...allowed,
});

const baseGame = (): LocalGame => ({
  state: createInitialState('white'),
  you: 'white',
  legalMoves: [],
  selectableFroms: [],
  selectedFrom: null,
  targets: [],
  isHumanTurn: true,
  allowed: may({ roll: true, double: true }),
  autoRoll: false,
  setAutoRoll: vi.fn(),
  newGame: vi.fn(),
  rollDice: vi.fn(),
  clickPoint: vi.fn(),
  playOnlyMove: vi.fn(),
  targetsFrom: () => [],
  selectFrom: vi.fn(),
  moveChecker: vi.fn(),
  clearSelection: vi.fn(),
  double: vi.fn(),
  undo: vi.fn(),
  respond: vi.fn(),
});

const renderPanel = (overrides: Partial<LocalGame> = {}) => {
  const game = { ...baseGame(), ...overrides };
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
    renderPanel({ state: createInitialState('black'), isHumanTurn: false });
    expect(screen.getByText(/noir doit lancer \(IA\)/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('rolls on demand', () => {
    const game = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /^lancer$/i }));
    expect(game.rollDice).toHaveBeenCalled();
  });

  it('draws the roll on the board, not in the block of buttons', () => {
    renderPanel({ state: { ...createInitialState('white'), phase: 'moving', roll: [6, 5], remaining: [6, 5] } });
    const controls = screen.getByRole('button', { name: /^lancer$/i }).parentElement?.parentElement;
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
    const game = renderPanel({ state: over });

    // Nothing is left to protect, so there is nothing to confirm.
    fireEvent.click(screen.getByRole('button', { name: /nouvelle partie/i }));
    expect(game.newGame).toHaveBeenCalled();
  });

  it('disables roll when it is not your turn', () => {
    renderPanel({ state: createInitialState('black'), isHumanTurn: false, allowed: may() });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^lancer$/i }).disabled).toBe(true);
  });

  it('disables double when the cube is not yours to turn', () => {
    renderPanel({ allowed: may({ roll: true }) });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^doubler$/i }).disabled).toBe(true);
  });

  it('offers take and drop when the AI doubles, and reports the stake', () => {
    const offered: GameState = {
      ...createInitialState('black'),
      phase: 'doubleOffered',
      doubleOfferedBy: 'black',
      cube: { value: 2, owner: 'black' },
    };
    const game = renderPanel({ state: offered, allowed: may({ respond: true }), isHumanTurn: false });

    expect(
      screen.getByText(/IA propose un doublement — prenez à ×4 ou refusez/i, { ignore: '.sr-only' }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /prendre/i }));
    expect(game.respond).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: /refuser/i }));
    expect(game.respond).toHaveBeenCalledWith(false);
  });

  it('does not offer take and drop for your own double', () => {
    const offered: GameState = { ...createInitialState('white'), phase: 'doubleOffered', doubleOfferedBy: 'white' };
    renderPanel({ state: offered, allowed: may() });

    // Your own offer: named as yours, and without the stake — you are not the
    // one deciding about it.
    expect(screen.getByText(/vous proposez un doublement$/i, { ignore: '.sr-only' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /prendre/i })).toBeNull();
  });

  it('hides the clear-selection button while no checker is picked up', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: /^annuler/i })).toBeNull();
  });

  it('clears a held selection', () => {
    const game = renderPanel({ selectedFrom: 23 });
    fireEvent.click(screen.getByRole('button', { name: /^annuler/i }));
    expect(game.clearSelection).toHaveBeenCalled();
  });

  it('announces the final result', () => {
    const won: GameState = {
      ...createInitialState('white'),
      phase: 'gameOver',
      result: { winner: 'white', kind: 'backgammon', points: 3, cubeValue: 1 },
    };
    renderPanel({ state: won });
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
    renderPanel({ state: withNoPlay('black'), isHumanTurn: true });
    // The turn passed straight back, so this is the only trace of the roll.
    expect(screen.getByText(/IA a fait 6-5 et n'a pas pu jouer/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('says so about your own roll too', () => {
    renderPanel({ state: withNoPlay('white'), isHumanTurn: false });
    expect(screen.getByText(/vous avez fait 6-5 et n'avez pas pu jouer/i, { ignore: '.sr-only' })).toBeDefined();
  });

  it('lets the line saying so truncate instead of widening the whole page', () => {
    renderPanel({ state: withNoPlay('black'), isHumanTurn: true });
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
    const game = { ...baseGame() };
    useLocalGameMock.mockReturnValue(game);
    render(
      <HeaderSlotContext.Provider value={{ node: slotNode, closeMenu: vi.fn() }}>
        <LocalPanel />
      </HeaderSlotContext.Provider>,
    );

    expect(slotNode.contains(screen.getByRole('button', { name: /nouvelle partie/i }))).toBe(true);
  });

  it('closes the menu once the new game actually starts', () => {
    const game = { ...baseGame() };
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
    useLocalGameMock.mockReturnValue(baseGame());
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
    const game = { ...baseGame(), state: over };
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
