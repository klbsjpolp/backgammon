import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, type GameState, type Player } from '@backgammon/core';
import { NOTHING_ALLOWED } from '@/seat';
import { BOARD_FLIP_STORAGE_KEY, BoardFlipContext, useStoredBoardFlip, type BoardFlip } from '@/boardFlip';
import { Board, type BoardControls } from '@/components/Board';
import { BoardFlipOptions } from '@/components/BoardFlipOptions';

const controlsFor = (state: GameState, you: Player = 'white'): BoardControls => ({
  state,
  you,
  allowed: NOTHING_ALLOWED,
  rollDice: vi.fn(),
  selectableFroms: [],
  selectedFrom: null,
  targets: [],
  clickPoint: vi.fn(),
  playOnlyMove: vi.fn(),
  targetsFrom: () => [],
  selectFrom: vi.fn(),
  moveChecker: vi.fn(),
});

const renderBoard = (flip: BoardFlip, state = createInitialState('white'), you: Player = 'white') =>
  render(
    <BoardFlipContext.Provider value={{ flip, setFlip: vi.fn() }}>
      <Board controls={controlsFor(state, you)} />
    </BoardFlipContext.Provider>,
  );

const frame = () => document.querySelector('.board-frame') as HTMLElement;
/** The points of one row as they read across the screen, both halves together. */
const row = (orientation: 'top' | 'bottom') =>
  [...document.querySelectorAll<HTMLElement>(`[data-point][data-orientation="${orientation}"]`)].map((el) =>
    Number(el.dataset.point),
  );
const trayColumn = () => document.querySelector('[data-tray]')?.parentElement as HTMLElement;
const trays = () => [...document.querySelectorAll<HTMLElement>('[data-tray]')].map((el) => el.dataset.tray);
const range = (from: number, to: number) =>
  Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + (to > from ? i : -i));

describe('a flipped board', () => {
  it('is drawn home bottom-right when nothing was asked', () => {
    renderBoard({ x: false, y: false });
    expect(row('bottom')).toEqual(range(11, 0));
    expect(row('top')).toEqual(range(12, 23));
    expect(frame().lastElementChild).toBe(trayColumn());
    expect(trays()).toEqual(['black', 'white']);
  });

  it('takes the trays and the cube to the other end along its long side', () => {
    renderBoard({ x: true, y: false });
    expect(row('bottom')).toEqual(range(0, 11));
    expect(row('top')).toEqual(range(23, 12));
    expect(frame().firstElementChild).toBe(trayColumn());
    expect(trayColumn().querySelector('[data-cube]')).not.toBeNull();
    expect(trays()).toEqual(['black', 'white']);
  });

  it('swaps the rows and the trays with them across its short side', () => {
    renderBoard({ x: false, y: true });
    expect(row('top')).toEqual(range(11, 0));
    expect(row('bottom')).toEqual(range(12, 23));
    expect(frame().lastElementChild).toBe(trayColumn());
    expect(trays()).toEqual(['white', 'black']);
  });

  it('flips black’s own view, not white’s', () => {
    renderBoard({ x: true, y: true }, createInitialState('black'), 'black');
    // Black bears off past 23, which is now top-left.
    expect(row('top')).toEqual(range(23, 12));
    expect(trays()).toEqual(['black', 'white']);
  });

  it.each([
    [false, 'white', 'items-end'],
    [false, 'black', 'items-start'],
    [true, 'white', 'items-start'],
    [true, 'black', 'items-end'],
  ] as const)('puts an owned cube by its owner’s tray (rows flipped: %s, owner: %s)', (y, owner, end) => {
    const state = createInitialState('white');
    renderBoard({ x: false, y }, { ...state, cube: { ...state.cube, value: 2, owner } });
    const cube = document.querySelector('[data-cube]') as HTMLElement;
    expect(cube.parentElement?.classList.contains(end)).toBe(true);
    // Facing its owner is about where they sit, and nobody changed places.
    expect(cube.classList.contains('rotate-180')).toBe(owner === 'black');
  });

  it('keeps each side’s bar checkers on the side of their tray', () => {
    const state = createInitialState('white');
    renderBoard({ x: false, y: true }, { ...state, board: { ...state.board, bar: { white: 1, black: 1 } } });
    const piles = [...document.querySelectorAll<HTMLElement>('button.board-bar [data-pile]')].map(
      (el) => el.querySelector('.bg-checker-light') !== null,
    );
    expect(piles).toEqual([true, false]);
  });
});

describe('the two options', () => {
  let turned = false;
  let listeners: (() => void)[] = [];

  const Harness = () => (
    <BoardFlipContext.Provider value={useStoredBoardFlip()}>
      <BoardFlipOptions />
    </BoardFlipContext.Provider>
  );
  const horizontal = () => screen.getByRole('button', { name: /horizontale/ });
  const vertical = () => screen.getByRole('button', { name: /verticale/ });
  const isOn = (toggle: HTMLElement) => toggle.getAttribute('aria-pressed') === 'true';
  const stored = (): unknown => JSON.parse(localStorage.getItem(BOARD_FLIP_STORAGE_KEY) ?? 'null');

  beforeEach(() => {
    localStorage.clear();
    turned = false;
    listeners = [];
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return turned;
      },
      addEventListener: (_: string, listener: () => void) => listeners.push(listener),
      removeEventListener: (_: string, listener: () => void) => {
        listeners = listeners.filter((l) => l !== listener);
      },
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('drives the frame’s own axes where the board lies flat', () => {
    render(<Harness />);
    fireEvent.click(horizontal());
    expect(stored()).toEqual({ x: true, y: false });
    fireEvent.click(vertical());
    expect(stored()).toEqual({ x: true, y: true });
  });

  it('drives the other axis on a portrait phone, where the board is turned', () => {
    turned = true;
    render(<Harness />);
    fireEvent.click(horizontal());
    expect(stored()).toEqual({ x: false, y: true });
  });

  it('lights the other arrow when the phone is rotated', () => {
    render(<Harness />);
    fireEvent.click(horizontal());

    act(() => {
      turned = true;
      listeners.forEach((listener) => listener());
    });
    expect([isOn(horizontal()), isOn(vertical())]).toEqual([false, true]);
  });

  it('comes back as it was left', () => {
    const first = render(<Harness />);
    fireEvent.click(vertical());
    first.unmount();
    render(<Harness />);
    expect([isOn(horizontal()), isOn(vertical())]).toEqual([false, true]);
  });

  it.each(['nonsense', '3', '{"x":"yes"}'])('ignores a saved value it cannot read: %s', (saved) => {
    localStorage.setItem(BOARD_FLIP_STORAGE_KEY, saved);
    render(<Harness />);
    expect([isOn(horizontal()), isOn(vertical())]).toEqual([false, false]);
  });
});
