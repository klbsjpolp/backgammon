import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { allowedFor, BAR, createInitialState, OFF, type GameState, type Player } from '@backgammon/core';
import { NOTHING_ALLOWED } from '@/seat';
import { Board, type BoardControls } from './Board';

const bearingOffState = (turn: Player): GameState => {
  const points = new Array<number>(24).fill(0);
  // Both sides down to their last checkers, each in its own home board.
  points[2] = 3; // white home is 0..5
  points[21] = -3; // black home is 18..23
  return {
    ...createInitialState(turn),
    board: { points, bar: { white: 0, black: 0 }, off: { white: 12, black: 12 } },
    phase: 'moving',
    roll: [6, 5],
    remaining: [6, 5],
  };
};

const controlsFor = (you: Player, overrides: Partial<BoardControls> = {}): BoardControls => ({
  state: bearingOffState(you),
  you,
  allowed: NOTHING_ALLOWED,
  rollDice: vi.fn(),
  selectableFroms: [you === 'white' ? 2 : 21],
  selectedFrom: you === 'white' ? 2 : 21,
  targets: [OFF],
  clickPoint: vi.fn(),
  playOnlyMove: vi.fn(),
  targetsFrom: () => [OFF],
  selectFrom: vi.fn(),
  moveChecker: vi.fn(),
  ...overrides,
});

/** Point indices in DOM order — the board reads left-to-right, top row then bottom. */
const renderedPoints = () =>
  screen.getAllByLabelText(/^flèche \d+,/).map((el) => Number((el as HTMLElement).dataset.point));

describe('Board', () => {
  it('renders all 24 points for either side', () => {
    render(<Board controls={controlsFor('white')} />);
    expect(renderedPoints()).toHaveLength(24);
  });

  it('puts each player home board in the bottom-right, next to their tray', () => {
    const { unmount } = render(<Board controls={controlsFor('white')} />);
    // White bears off past index 0, so its ace point is the last one drawn.
    expect(renderedPoints().at(-1)).toBe(0);
    unmount();

    render(<Board controls={controlsFor('black')} />);
    // Black is the mirror: it bears off past index 23.
    expect(renderedPoints().at(-1)).toBe(23);
  });

  it('throws the dice into the half of the board on the roller’s right', () => {
    // Your right is the right half; the player across the table has theirs on
    // the left from where you sit. Which half says whose roll it is.
    const halfOf = () => {
      const dice = screen.getByLabelText('dés');
      const half = dice.closest('.board-frame > *');
      return Array.from(half?.parentElement?.children ?? []).indexOf(half as Element);
    };
    const yours = render(<Board controls={controlsFor('white')} />);
    const yourHalf = halfOf();
    yours.unmount();

    render(<Board controls={controlsFor('white', { state: bearingOffState('black') })} />);
    const theirHalf = halfOf();
    // Frame children: left half, bar, right half, trays.
    expect([yourHalf, theirHalf]).toEqual([2, 0]);
  });

  it('leaves the last throw on the table, spent, until the next one lands', () => {
    // Black has just played its last checker: the turn is white's to roll and
    // `roll` is cleared. Without the kept throw, what black played was gone.
    const theirs: GameState = { ...bearingOffState('black'), roll: [4, 2], remaining: [2] };
    const { rerender } = render(<Board controls={controlsFor('white', { state: theirs })} />);
    rerender(
      <Board
        controls={controlsFor('white', {
          state: { ...theirs, turn: 'white', phase: 'rolling', roll: null, remaining: [] },
        })}
      />,
    );

    const spent = screen.getByLabelText('dés du dernier lancer');
    expect(spent.textContent).toContain('4-2');
    expect(spent.querySelectorAll('svg[data-played="true"]')).toHaveLength(2);
    // Still in the half of the player who threw it.
    expect(spent.closest('.board-frame > *')).toBe(spent.closest('.board-frame')?.children[0]);
  });

  it('forgets the last throw once a new game is set up', () => {
    const { rerender } = render(<Board controls={controlsFor('white')} />);
    rerender(<Board controls={controlsFor('white', { state: createInitialState('white') })} />);
    expect(screen.queryByRole('group', { name: /dés/ })).toBeNull();
  });

  it('keeps the dice out of the way of a checker under them', () => {
    render(<Board controls={controlsFor('white')} />);
    expect(screen.getByLabelText('dés').closest('.pointer-events-none')).not.toBeNull();
  });

  it('lets white bear off by clicking its own tray', () => {
    const clickPoint = vi.fn();
    render(<Board controls={controlsFor('white', { clickPoint })} />);

    fireEvent.click(screen.getByRole('button', { name: /blancs sortis/i }));
    expect(clickPoint).toHaveBeenCalledWith(OFF);
  });

  it('lets black bear off by clicking its own tray', () => {
    const clickPoint = vi.fn();
    render(<Board controls={controlsFor('black', { clickPoint })} />);

    fireEvent.click(screen.getByRole('button', { name: /noirs sortis/i }));
    expect(clickPoint).toHaveBeenCalledWith(OFF);
  });

  it('leaves the opponent tray inert', () => {
    const clickPoint = vi.fn();
    render(<Board controls={controlsFor('black', { clickPoint })} />);

    const opponentTray = screen.getByRole<HTMLButtonElement>('button', { name: /blancs sortis/i });
    expect(opponentTray.disabled).toBe(true);
    fireEvent.click(opponentTray);
    expect(clickPoint).not.toHaveBeenCalled();
  });

  it('names your tray as a destination while bearing off is one, and only then', () => {
    const { rerender } = render(<Board controls={controlsFor('white')} />);

    const tray = screen.getByRole('button', { name: /blancs sortis/i });
    expect(tray.getAttribute('aria-label')).toMatch(/destination possible du pion tenu$/);
    expect(tray.getAttribute('aria-disabled')).toBeNull();
    expect(tray.getAttribute('tabindex')).toBeNull();

    rerender(<Board controls={controlsFor('white', { targets: [] })} />);
    expect(tray.getAttribute('aria-label')).not.toMatch(/destination/);
    expect(tray.getAttribute('aria-disabled')).toBe('true');
    expect(tray.getAttribute('tabindex')).toBe('-1');
  });

  it('shows the bar and forwards clicks on it', () => {
    const clickPoint = vi.fn();
    const state = bearingOffState('black');
    render(
      <Board
        controls={controlsFor('black', {
          clickPoint,
          state: { ...state, board: { ...state.board, bar: { white: 1, black: 2 } } },
        })}
      />,
    );

    fireEvent.click(screen.getByLabelText(/^barre,/));
    expect(clickPoint).toHaveBeenCalledWith(-1); // BAR
  });

  it('plays a point only move on a double click', () => {
    const playOnlyMove = vi.fn();
    render(<Board controls={controlsFor('white', { playOnlyMove })} />);

    const point = screen.getByLabelText(/^flèche 3,/);
    // The clicks a double click is made of arrive first, and select as they always do.
    fireEvent.click(point);
    fireEvent.click(point);
    fireEvent.dblClick(point);

    expect(playOnlyMove).toHaveBeenCalledWith(2);
  });

  it('takes a double click on the bar the same way', () => {
    const playOnlyMove = vi.fn();
    const state = bearingOffState('white');
    render(
      <Board
        controls={controlsFor('white', {
          playOnlyMove,
          state: { ...state, board: { ...state.board, bar: { white: 1, black: 0 } } },
        })}
      />,
    );

    const bar = screen.getByLabelText(/^barre,/);
    fireEvent.click(bar);
    fireEvent.click(bar);
    fireEvent.dblClick(bar);

    expect(playOnlyMove).toHaveBeenCalledWith(-1); // BAR
  });

  it('ignores a double click whose first click already moved a checker', () => {
    const playOnlyMove = vi.fn();
    const state = bearingOffState('white');
    const { rerender } = render(<Board controls={controlsFor('white', { playOnlyMove, state })} />);

    // Clicking a source and then double-clicking the destination: the first of
    // those two clicks lands the checker, and the shortcut must not spend a
    // second die on it.
    fireEvent.click(screen.getByLabelText(/^flèche 3,/));
    const landed = { ...state, board: { ...state.board, points: state.board.points.map((c, i) => (i === 2 ? 4 : c)) } };
    rerender(<Board controls={controlsFor('white', { playOnlyMove, state: landed })} />);
    fireEvent.click(screen.getByLabelText(/^flèche 3,/));
    fireEvent.dblClick(screen.getByLabelText(/^flèche 3,/));

    expect(playOnlyMove).not.toHaveBeenCalled();
  });

  it('sizes the overflow count on a stacked point', () => {
    const state = bearingOffState('white');
    const points = [...state.board.points];
    points[2] = 8; // more than the five checkers a point draws, so the count shows
    render(<Board controls={controlsFor('white', { state: { ...state, board: { ...state.board, points } } })} />);

    // The size has to survive `cn()` — merged next to the checker's text colour it
    // was being classified as a colour and dropped, leaving the count at body size.
    const count = within(screen.getByLabelText(/^flèche 3,/)).getByText('8');
    expect(count.closest('div')?.className).toMatch(/text-board-checker/);
  });

  it('marks how deep a stack is, so the overlap does not have to be counted in CSS', () => {
    const state = bearingOffState('white');
    const points = [...state.board.points];
    points[2] = 2;
    points[4] = 5;
    points[5] = 9; // deeper than five, which is where the old cap used to kick in
    render(<Board controls={controlsFor('white', { state: { ...state, board: { ...state.board, points } } })} />);

    const depthOn = (point: number) =>
      screen
        .getByLabelText(new RegExp(`^flèche ${point},`))
        .querySelector('.board-stack')
        ?.getAttribute('data-stack');

    // Counting the children in CSS instead (`:has(> :nth-child(5))`) is what let
    // a growing stack keep the flat spacing and spill past its point on WebKit
    // until a rotation forced a recalc.
    expect(depthOn(3)).toBe('2');
    expect(depthOn(5)).toBe('5');
    expect(depthOn(6)).toBe('9');
  });

  it('marks which end of a point is its tip, so the shading knows which way to run', () => {
    // A point darkens towards its tip and the bottom row is drawn upside down, so
    // the direction cannot be a constant in the stylesheet. Same as `data-stack`:
    // the component writes what it already knows rather than leaving CSS to infer
    // it. Both views are checked because the rows are mirrored for black and the
    // orientation is a property of the *row*, not of the index in it.
    for (const you of ['white', 'black'] as const) {
      const { unmount } = render(<Board controls={controlsFor(you)} />);
      const orientationOf = (point: number) =>
        screen.getByLabelText(new RegExp(`^flèche ${point},`)).dataset.orientation;

      // Both players number from their own home, so the 13 point is on the top
      // row and the ace point on the bottom one whichever colour is looking.
      expect(orientationOf(13)).toBe('top');
      expect(orientationOf(1)).toBe('bottom');
      unmount();
    }
  });
});

describe('Board — the doubling cube', () => {
  const cubeFor = (you: Player, cube: GameState['cube']) => {
    render(<Board controls={controlsFor(you, { state: { ...bearingOffState(you), cube } })} />);
    return screen.getByRole('img', { name: /^videau/ });
  };

  it('shows 1 while nobody has doubled, the stake the status line names', () => {
    const cube = cubeFor('white', { value: 1, owner: null });
    expect(cube.textContent).toBe('1');
    expect(cube.getAttribute('aria-label')).toBe('videau ×1');
  });

  it('shows the stake once doubled, and turns to face whoever owns it', () => {
    const mine = cubeFor('white', { value: 4, owner: 'white' });
    expect(mine.textContent).toBe('4');
    expect(mine.getAttribute('aria-label')).toBe('videau ×4, à vous');
    expect(mine.className).not.toMatch(/rotate-180/);
  });

  it('reads upside down from here when the other side owns it', () => {
    const theirs = cubeFor('white', { value: 2, owner: 'black' });
    expect(theirs.getAttribute('aria-label')).toBe('videau ×2, à l’adversaire');
    expect(theirs.className).toMatch(/rotate-180/);
  });
});

describe('Board — what it says out loud', () => {
  it('numbers the points the way the player counts them, from either side', () => {
    // The engine's array index is 0..23 in white's direction; a player counts
    // 1..24 from their own home, so the two sides disagree on every point.
    const { unmount } = render(<Board controls={controlsFor('white')} />);
    // White's ace point is index 0 — the one it bears off from.
    expect(screen.getByLabelText(/^flèche 1,/).dataset.point).toBe('0');
    expect(screen.getByLabelText(/^flèche 24,/).dataset.point).toBe('23');
    unmount();

    render(<Board controls={controlsFor('black')} />);
    // Black bears off past index 23, so that is *its* ace point.
    expect(screen.getByLabelText(/^flèche 1,/).dataset.point).toBe('23');
    expect(screen.getByLabelText(/^flèche 24,/).dataset.point).toBe('0');
  });

  it('reads out who is standing on a point and how many', () => {
    render(<Board controls={controlsFor('white')} />);
    expect(screen.getByLabelText(/^flèche 3, 3 pions blancs/)).toBeDefined();
    expect(screen.getByLabelText(/^flèche 22, 3 pions noirs/)).toBeDefined();
    expect(screen.getByLabelText(/^flèche 2, vide/)).toBeDefined();
  });

  it('says which points are in play and leaves the rest out of the tab order', () => {
    render(<Board controls={controlsFor('white')} />);

    const held = screen.getByLabelText(/^flèche 3, .*vous tenez le pion à déplacer/);
    expect(held.getAttribute('aria-pressed')).toBe('true');
    expect(held.getAttribute('tabindex')).toBeNull();

    // An empty point is still readable, but tabbing past 24 of them to reach the
    // two you can play is not a keyboard story.
    const idle = screen.getByLabelText(/^flèche 2, vide/);
    expect(idle.getAttribute('aria-disabled')).toBe('true');
    expect(idle.getAttribute('tabindex')).toBe('-1');
  });

  it('puts the checkers borne off away in the tray rather than counting them', () => {
    const state = bearingOffState('white');
    const { container } = render(<Board controls={controlsFor('white', { state })} />);

    const tray = screen.getByRole('button', { name: /blancs sortis, 12 sur 15/i });
    expect(tray.querySelectorAll('[data-pile="off-white"] > *')).toHaveLength(12);
    expect(container.querySelectorAll('[data-pile="off-black"] > *')).toHaveLength(state.board.off.black);
    expect(tray.textContent).toBe('');
  });

  it('counts the bar and the trays in their names', () => {
    const state = bearingOffState('white');
    render(
      <Board
        controls={controlsFor('white', {
          state: { ...state, board: { ...state.board, bar: { white: 2, black: 1 } } },
        })}
      />,
    );

    expect(screen.getByLabelText(/^barre, 2 de vos pions, 1 des siens/)).toBeDefined();
    expect(screen.getByRole('button', { name: /blancs sortis, 12 sur 15/i })).toBeDefined();
  });

  it('says the bar holds the checker being played, not merely that it can be', () => {
    // Entering is the whole turn while a checker sits there, so the bar has to
    // say which of the two states it is in rather than leaving it to the ring.
    const state = bearingOffState('white');
    render(
      <Board
        controls={controlsFor('white', {
          state: { ...state, board: { ...state.board, bar: { white: 1, black: 0 } } },
          selectableFroms: [BAR],
          selectedFrom: BAR,
        })}
      />,
    );

    expect(screen.getByLabelText(/^barre,.*vous tenez le pion à faire entrer/)).toBeDefined();
  });
});

describe('the roll, made on the dice', () => {
  afterEach(() => vi.useRealTimers());

  /** The controls of a seat with nothing in hand, allowed what the referee allows it. */
  const seatControls = (state: GameState, you: Player, overrides: Partial<BoardControls> = {}) =>
    controlsFor(you, {
      state,
      allowed: allowedFor(state, you),
      selectableFroms: [],
      selectedFrom: null,
      targets: [],
      ...overrides,
    });
  const toRoll = createInitialState('white');
  const rolled: GameState = { ...toRoll, phase: 'moving', roll: [3, 1], remaining: [3, 1] };
  const button = () => screen.getByRole('button', { name: 'Lancer les dés' });
  const columnOf = (el: HTMLElement) =>
    Array.from(document.querySelector('.board-frame')?.children ?? []).findIndex((column) => column.contains(el));

  it('throws the blank dice lying in your half', () => {
    const rollDice = vi.fn();
    render(<Board controls={seatControls(toRoll, 'white', { rollDice })} />);

    expect(button().querySelectorAll('[data-face="blank"]')).toHaveLength(2);
    expect(columnOf(button())).toBe(2);
    fireEvent.click(button());
    expect(rollDice).toHaveBeenCalledTimes(1);
  });

  it('leaves the last throw of the other player on the table while yours waits', () => {
    const theirs: GameState = { ...bearingOffState('black'), roll: [4, 2], remaining: [2] };
    const { rerender } = render(<Board controls={seatControls(theirs, 'white')} />);
    const yours: GameState = { ...theirs, turn: 'white', phase: 'rolling', roll: null, remaining: [] };
    rerender(<Board controls={seatControls(yours, 'white')} />);

    expect(columnOf(screen.getByLabelText('dés du dernier lancer'))).toBe(0);
    expect(columnOf(button())).toBe(2);
    expect(button().getAttribute('aria-disabled')).toBeNull();
  });

  it('is out of play, and does nothing, when the roll is not yours', () => {
    const rollDice = vi.fn();
    render(<Board controls={seatControls(toRoll, 'black', { rollDice })} />);

    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().tabIndex).toBe(-1);
    fireEvent.click(button());
    expect(rollDice).not.toHaveBeenCalled();
  });

  it('keeps the focus through the roll, so the next one is the same key', () => {
    const { rerender } = render(<Board controls={seatControls(toRoll, 'white')} />);
    const before = button();
    before.focus();
    rerender(<Board controls={seatControls(rolled, 'white')} />);
    expect(document.activeElement).toBe(before);
  });

  it('takes the second half of a double tap, then lets go of the points under it', () => {
    vi.useFakeTimers();
    const { rerender } = render(<Board controls={seatControls(toRoll, 'white')} />);
    fireEvent.click(button());
    rerender(<Board controls={seatControls(rolled, 'white')} />);
    expect(button().classList.contains('pointer-events-auto')).toBe(true);

    act(() => void vi.advanceTimersByTime(500));
    expect(button().classList.contains('pointer-events-auto')).toBe(false);
  });

  it('gives each player of a shared seat the dice on their own side', () => {
    const playable = () =>
      screen
        .getAllByRole('button', { name: /^lancer les dés des (blancs|noirs)$/i })
        .filter((b) => b.getAttribute('aria-disabled') === null)
        .map(columnOf);
    const { rerender } = render(<Board controls={seatControls(toRoll, 'white', { shared: true })} />);
    expect(playable()).toEqual([2]);
    rerender(<Board controls={seatControls(createInitialState('black'), 'black', { shared: true })} />);
    expect(playable()).toEqual([0]);
  });
});
