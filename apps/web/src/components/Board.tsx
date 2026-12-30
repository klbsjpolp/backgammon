import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  BAR,
  CHECKERS_PER_SIDE,
  createInitialState,
  OFF,
  POINT_COUNT,
  opponent,
  type Board as BoardState,
  type GameState,
  type Player,
} from '@backgammon/core';
import { cn } from '@/lib/cn';
import type { SideNames } from '@/lib/french';
import { useSideNames } from '@/theme/context';
import { barPile, describeMotions, offPile, pointPile, type PileId } from '@/lib/boardDiff';
import { outerChecker } from '@/lib/checkerStack';
import { centreOf, flyChecker, FLIGHT_MS, HIT_DELAY_MS, HIT_FLIGHT_MS, type StopFlight } from '@/lib/checkerFlight';
import { useBoardBand } from '@/boardBand';
import { useBoardFlip, type BoardFlip } from '@/boardFlip';
import { BlankDice, Dice, type Throw } from '@/components/Dice';
import { pendingNoPlay } from '@/lib/noPlay';
import { useCheckerDrag, type CheckerDrag, type DragRelease } from '@/useCheckerDrag';
import type { SeatControls } from '@/useSeat';

/**
 * What the board reads off a seat's controls: the game as this player sees it,
 * the checker in hand, and the roll. The cube and undo are `TurnControls`'.
 */
export type BoardControls = Pick<
  SeatControls,
  | 'state'
  | 'you'
  | 'allowed'
  | 'rollDice'
  | 'shared'
  | 'selectableFroms'
  | 'selectedFrom'
  | 'targets'
  | 'clickPoint'
  | 'playOnlyMove'
  | 'targetsFrom'
  | 'selectFrom'
  | 'moveChecker'
>;

// Rows as white sees them: its home board (0..5) ends up bottom-right, next to
// the bear-off tray.
const TOP_ROW = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
const BOTTOM_ROW = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];

/**
 * Black's view is white's mirrored across the middle, so home is bottom-right for
 * both — until the player asks for the board the other way round. The flip is made
 * here, in the order the points are written, and not with a CSS mirror: the numbers
 * and the cube would come out backwards, and the reading order would no longer be
 * the one on screen.
 */
const rowsFor = (you: Player, flip: BoardFlip): { top: number[]; bottom: number[] } => {
  const arrange = (row: number[]) => {
    const seen = you === 'white' ? row : row.map((i) => 23 - i);
    return flip.x ? [...seen].reverse() : seen;
  };
  const [far, near] = [arrange(TOP_ROW), arrange(BOTTOM_ROW)];
  return flip.y ? { top: near, bottom: far } : { top: far, bottom: near };
};

/** Signed checker count (as {@link Checkers} wants it) for one player's off-board pile. */
const signedFor = (player: Player, count: number): number => (player === 'white' ? count : -count);

/**
 * The number a player counts this point by: 1 is the point you bear off from,
 * 24 the one furthest away. Each player numbers from their own home, so the two
 * disagree on every point — which is what the board is for.
 *
 * The array index underneath (0..23, white's direction) is the engine's, and
 * showing it was a leak: no backgammon board has a 0-point, and half of them
 * were counting the wrong way for whoever was reading.
 */
const pointNumber = (you: Player, index: number): number => (you === 'white' ? index + 1 : POINT_COUNT - index);

/** How a point reads out loud: who is standing on it, and how many. */
const describeOccupancy = (count: number, sides: SideNames): string => {
  if (count === 0) return 'vide';
  const n = Math.abs(count);
  const side = count > 0 ? sides.white : sides.black;
  return n === 1 ? `1 pion ${side.one}` : `${n} pions ${side.many}`;
};

/**
 * Both colours carry a rim: on a light theme a pale checker on a pale point is
 * otherwise only an edgeless smudge.
 */
/**
 * A square answers the finger as it comes down, not when it lifts: on a touch
 * screen there is no hover, and a point that waits for the `click` looks, for the
 * whole length of the press, like a point that did not notice it. Instant on the
 * way in, because the press is the cause.
 *
 * It goes no brighter than hover. At 150% a mouse click was a second, harsher
 * step on top of the hover's 125%, flashing in and easing out on every press, so
 * sweeping across the board and clicking (or double-clicking) strobed. At the
 * hover level a pointer sees nothing new, and a finger, which never hovered,
 * still gets the whole step.
 *
 * `--lift` rather than a `brightness-*` utility: the filter has to reach the
 * wood without its checkers, and index.css says why.
 */
const LIFT = '[--lift:1.25]';
const HOVER_LIFT = 'hover:[--lift:1.25]';
const PRESSED = 'active:[--lift:1.25] active:before:duration-0';

const checkerColor = (player: Player): string =>
  player === 'white'
    ? 'bg-checker-light text-checker-light-fg ring-checker-light-line'
    : 'bg-checker-dark text-checker-dark-fg ring-checker-dark-line';

interface CheckersProps {
  count: number; // signed: + white, - black
  /** Which pile this stack is, so a move can be flown from it and onto it. */
  pile: PileId;
  /**
   * Which end of the stack a checker arrives on. A pile is pinned at its point's
   * base and grows away from it, so the free slot is at the far end — but the
   * stack is always drawn top-down while the *point* is what gets reversed along
   * the bottom row. React appends, so on a bottom-row point the appended node is
   * the one at the base and every checker already there shifts up a slot. The
   * checker that arrived is then the first child, not the last.
   */
  arrivesAt?: 'first' | 'last';
  /**
   * The checker on the free end of this pile is in the player's hand. It keeps its
   * slot — the stack must not resettle under a drag that may yet be abandoned —
   * and only stops being drawn, because what the player is looking at is the ghost
   * following their pointer.
   */
  lifted?: boolean;
}

const Checkers = ({ count, pile, arrivesAt = 'last', lifted = false }: CheckersProps) => {
  const n = Math.abs(count);
  if (n === 0) return null;
  const color = checkerColor(count > 0 ? 'white' : 'black');
  const shown = n;
  const outer = arrivesAt === 'first' ? 0 : shown - 1;
  return (
    // `board-stack` is what lets the deepest stacks overlap, and `data-stack` is
    // how deep — the CSS picks the overlap off it rather than counting the
    // children itself, so a stack that grows cannot be left at the flat spacing
    // it had one checker ago. See index.css.
    <div
      className="board-stack flex flex-col items-center gap-board-stack"
      data-stack={shown}
      data-pile={pile}
      data-arrives={arrivesAt}
    >
      {Array.from({ length: shown }).map((_, i) => (
        <div
          key={i}
          className={cn(
            'board-checker flex size-board-checker items-center justify-center rounded-full',
            'text-board-checker leading-none font-bold ring-1',
            color,
            lifted && i === outer && 'invisible',
          )}
        >
          <span className="board-label">{i === shown - 1 && n > 5 ? n : ''}</span>
        </div>
      ))}
    </div>
  );
};

interface PointProps {
  index: number;
  /** The point's number in the viewer's own numbering — what is drawn and read. */
  number: number;
  count: number;
  orientation: 'top' | 'bottom';
  selectable: boolean;
  selected: boolean;
  target: boolean;
  /** A dragged checker is over this point right now, and would land here. */
  over: boolean;
  /** The checker on the free end of this point is the one being dragged. */
  lifted: boolean;
  onClick: () => void;
  onDoubleClick: () => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * The ring colours say selectable / held / reachable to anyone who can see them.
 * Everything below is the same three states said out loud, plus the occupancy a
 * sighted player reads off the checkers themselves — without it a point
 * announced as "flèche 13, bouton" and nothing else, which is not a board.
 *
 * Under a drag there is nothing new to say: the point being dragged from is the
 * held one and the point under the pointer is a destination, both of which the
 * click flow already announces. `over` only sharpens the ring the drag is aiming
 * at, which is a thing you can only be told by seeing it.
 */
const Point = ({
  index,
  number,
  count,
  orientation,
  selectable,
  selected,
  target,
  over,
  lifted,
  onClick,
  onDoubleClick,
  onPointerDown,
}: PointProps) => {
  const sides = useSideNames();
  const playable = selectable || selected || target;
  const role = selected
    ? ', vous tenez le pion à déplacer'
    : selectable
      ? ', porte un pion que vous pouvez déplacer'
      : target
        ? ', destination possible du pion tenu'
        : '';

  return (
    <button
      type="button"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      aria-label={`flèche ${number}, ${describeOccupancy(count, sides)}${role}`}
      aria-pressed={selectable || selected ? selected : undefined}
      // Not `disabled`: the point still has to be readable, and a disabled
      // button drops out of the accessible tree in some readers. This keeps it
      // reachable to a screen reader while a Tab lands only on the points that
      // can actually be played.
      aria-disabled={playable ? undefined : true}
      tabIndex={playable ? undefined : -1}
      data-point={index}
      // Which end of the point is its tip, which is the end a real point darkens
      // towards — the bottom row is drawn upside down, so it cannot be a constant.
      data-orientation={orientation}
      data-drop-zone={index}
      data-drag-source={selectable || selected ? '' : undefined}
      className={cn(
        'board-point flex h-board-depth w-board-point flex-col items-center gap-board-stack rounded-md',
        'px-px py-board-point-pad transition',
        orientation === 'bottom' && 'flex-col-reverse justify-start',
        selectable && ['cursor-grab', HOVER_LIFT, PRESSED],
        selected && [LIFT, PRESSED],
        target && ['cursor-pointer', HOVER_LIFT, PRESSED],
        over && LIFT,
      )}
    >
      {/*
       * The triangle is drawn behind the button rather than being its shape: the
       * button stays the whole column, so a checker stacked past the narrowing
       * tip, or a tap beside it, still lands on the point it belongs to. A
       * `clip-path` on the button would have cut its hit area down to the tip.
       *
       * The state is said by the triangle's own edge, where it used to be a ring
       * around the column. A ring is a `box-shadow`, so it can only draw a
       * rectangle, and a rectangle round a triangle points at the felt either
       * side of it. The edge is an SVG stroke so it keeps one width down the
       * slanted sides, which an inset second triangle cannot — its sides come out
       * a fraction of the base's thickness.
       */}
      <span aria-hidden className={cn('board-point-fill', index % 2 === 0 ? 'bg-point-even' : 'bg-point-odd')} />
      <svg aria-hidden className="board-point-edge" viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon
          points={orientation === 'top' ? '0,0 100,0 50,100' : '0,100 100,100 50,0'}
          vectorEffect="non-scaling-stroke"
          className={cn(
            'fill-none stroke-point-line stroke-1',
            selectable && 'stroke-pick stroke-2',
            selected && 'stroke-pick-strong stroke-2',
            target && 'stroke-move stroke-2',
            over && 'stroke-move stroke-[4]',
          )}
        />
      </svg>
      <span aria-hidden className="board-label text-board-label leading-none text-point-label">
        {number}
      </span>
      <Checkers
        count={count}
        pile={pointPile(index)}
        arrivesAt={orientation === 'bottom' ? 'first' : 'last'}
        lifted={lifted}
      />
    </button>
  );
};

interface TrayProps {
  label: string;
  /** Whose tray, so a checker borne off knows which one to fly to. */
  owner: Player;
  value: number;
  /** Which end of the board the tray sits at: its checkers are stacked from the frame's edge inwards. */
  orientation: 'top' | 'bottom';
  active?: boolean;
  /** A dragged checker is over this tray and would bear off here. */
  over?: boolean;
  onClick?: () => void;
}

/**
 * Checkers borne off are put away, not counted: they stand on edge in the tray the
 * way they do in a real board's, each one a slice as wide as a checker. On edge is
 * the only way fifteen fit in a tray a point wide — and a tray that
 * fills up says how close the race is at a glance, which a number never did.
 *
 * The stack is a pile like any point's (`data-pile`, `data-arrives`), so a checker
 * borne off has a real one to land on, and it grows from the frame's edge inwards
 * for the same reason a point's does.
 */
const Tray = ({ label, owner, value, orientation, active, over, onClick }: TrayProps) => {
  const arrivesAt = orientation === 'bottom' ? 'first' : 'last';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      data-tray={owner}
      // The opponent's tray is a square of the board a drag can be let go over, and
      // one nothing can ever land on. Saying so is what stops a release there from
      // reaching past it to the nearest point that *is* a destination.
      data-drop-zone={onClick ? OFF : 'none'}
      // The slices are only paint: the name is what says how many are out and what
      // is left to bear off.
      //
      // Your own tray is a destination exactly when bearing off is, and it has to
      // say so the way the points do: a screen reader holding a checker otherwise
      // hears "destination possible" on every point but the one it is looking for,
      // and a Tab walk reaches the tray on every turn of the game whether or not
      // anything can land there.
      aria-label={`${label}, ${value} sur ${CHECKERS_PER_SIDE}${active ? ', destination possible du pion tenu' : ''}`}
      aria-disabled={onClick && !active ? true : undefined}
      tabIndex={onClick && !active ? -1 : undefined}
      className={cn(
        'board-tray flex h-board-tray-depth w-full flex-col items-center',
        'rounded-md border border-tray-line bg-tray py-board-tray-pad shadow-tray',
        orientation === 'bottom' && 'flex-col-reverse',
        active && ['cursor-pointer ring-2 ring-move', HOVER_LIFT, PRESSED],
        over && ['ring-4 ring-move', LIFT],
      )}
    >
      <div
        aria-hidden
        className="flex flex-col items-center gap-board-stack"
        data-pile={offPile(owner)}
        data-arrives={arrivesAt}
      >
        {Array.from({ length: value }).map((_, i) => (
          <div
            key={i}
            className={cn('board-slice h-board-slice w-board-checker rounded-sm ring-1', checkerColor(owner))}
          />
        ))}
      </div>
    </button>
  );
};

/**
 * The doubling cube, in the middle of the trays' column — off the playing
 * surface, where a real one waits beside the board.
 *
 * It shows the stake as it stands, 1 included. A real cube starts on 64 because
 * it has no 1, but on screen the 64 read as a stake nobody was playing for, and
 * the status line beside it says ×1. Once someone owns it, it moves to that
 * player's end of the column and turns to face them — the far side's cube reads
 * upside down from here, which is how a player tells at a glance whose it is
 * without reading anything.
 *
 * It is a picture of what the status line already says, so it says it once more
 * as an image rather than as a control: there is nothing to press here, doubling
 * is a button.
 */
const Cube = ({
  cube,
  near,
  top,
  shared,
}: {
  cube: GameState['cube'];
  near: Player;
  /** Whose tray is at the top of the column, which is the end their cube goes to. */
  top: Player;
  shared: boolean;
}) => {
  const sides = useSideNames();
  const owner =
    cube.owner && (shared ? `aux ${sides[cube.owner].many}` : cube.owner === near ? 'à vous' : 'à l’adversaire');
  const label = `videau ×${cube.value}${owner ? `, ${owner}` : ''}`;
  return (
    <div
      className={cn(
        'flex flex-1 items-center justify-center py-board-gutter',
        cube.owner && (cube.owner === top ? 'items-start' : 'items-end'),
      )}
    >
      <div
        role="img"
        aria-label={label}
        data-cube={cube.value}
        data-cube-owner={cube.owner ?? 'none'}
        className={cn(
          'board-cube flex size-board-cube items-center justify-center rounded-sm ring-1',
          'bg-checker-light text-board-cube leading-none font-bold text-checker-light-fg ring-checker-light-line',
          cube.owner && cube.owner !== near && 'rotate-180',
        )}
      >
        <span aria-hidden className="board-label">
          {cube.value}
        </span>
      </div>
    </div>
  );
};

interface BarProps {
  /** The players at the far and near ends of the bar. */
  far: Player;
  near: Player;
  /** Whose checkers stand in the upper half of the bar: the far player's, unless the rows are flipped. */
  top: Player;
  counts: Record<Player, number>;
  /** Whose checkers can be picked up — the near player's, except on a shared seat. */
  you: Player;
  shared: boolean;
  selectable: boolean;
  selected: boolean;
  /** The checker on the free end of `you`'s side of the bar is the one being dragged. */
  lifted: boolean;
  onClick: () => void;
  onDoubleClick: () => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

const Bar = ({
  far,
  near,
  top,
  counts,
  you,
  shared,
  selectable,
  selected,
  lifted,
  onClick,
  onDoubleClick,
  onPointerDown,
}: BarProps) => {
  const sides = useSideNames();
  const renderSide = (player: Player) => (
    <Checkers count={signedFor(player, counts[player])} pile={barPile(player)} lifted={lifted && you === player} />
  );
  const occupancy = shared
    ? `pions ${sides[near].many} : ${counts[near]}, pions ${sides[far].many} : ${counts[far]}`
    : `${counts[near]} de vos pions, ${counts[far]} des siens`;
  return (
    <button
      type="button"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      aria-label={
        // Being on the bar decides the whole turn — nothing else may move until it
        // is entered — so the count belongs in the name, not just in the pips.
        `barre, ${occupancy}` +
        (selected ? ', vous tenez le pion à faire entrer' : selectable ? ', vous devez entrer depuis la barre' : '')
      }
      aria-pressed={selectable || selected ? selected : undefined}
      aria-disabled={selectable || selected ? undefined : true}
      tabIndex={selectable || selected ? undefined : -1}
      // Nothing is ever moved *to* the bar — a hit puts the blot there without
      // anyone aiming at it — so the bar is a zone with no index of its own.
      data-drop-zone="none"
      data-drag-source={selectable || selected ? '' : undefined}
      className={cn(
        'board-bar flex w-board-bar flex-col items-center justify-center gap-board-bar-gap self-stretch',
        'rounded-md border border-bar-line bg-bar py-board-bar-pad',
        (selectable || selected) && ['cursor-grab ring-2 ring-pick-strong', PRESSED],
      )}
    >
      {renderSide(top)}
      <span className="board-label text-board-label leading-none text-bar-label uppercase">barre</span>
      {renderSide(opponent(top))}
    </button>
  );
};

/** Where the outermost checker of every pile stands, as of this commit. */
const measurePiles = (root: HTMLElement): Map<PileId, DOMRect> => {
  const outer = new Map<PileId, DOMRect>();
  for (const stack of root.querySelectorAll<HTMLElement>('[data-pile]')) {
    const id = stack.dataset.pile;
    const checker = outerChecker(stack);
    if (id && checker) outer.set(id, checker.getBoundingClientRect());
  }
  return outer;
};

/** The checker that just arrived on a pile: the one now standing on its free end. */
const arrivalOn = (root: HTMLElement, pile: PileId): HTMLElement | null => {
  const stack = root.querySelector<HTMLElement>(`[data-pile="${pile}"]`);
  return stack ? outerChecker(stack) : null;
};

/**
 * The checker in the player's hand, drawn on the page rather than in the board.
 *
 * `position: fixed` on the body for the same reason a flight is: a portrait phone
 * turns the whole board a quarter turn, and screen coordinates applied inside that
 * frame come out at right angles to the finger that produced them. Outside the
 * rotation, one set of coordinates is right in both orientations — and the ghost is
 * above every point it crosses, which a checker inside its own point can never be.
 */
const DragGhost = ({ drag }: { drag: CheckerDrag }) =>
  createPortal(
    <div
      aria-hidden
      className={cn(
        'board-checker checker-ghost pointer-events-none fixed top-0 left-0 z-40 rounded-full ring-1',
        checkerColor(drag.player),
      )}
      style={{
        width: `${drag.width}px`,
        height: `${drag.height}px`,
        // Held where it was picked up, not centred on the pointer: centring it
        // jumped the checker by the grip on the first frame of every drag. The
        // lift itself — the scale and the shadow — is `.checker-ghost`'s, and it
        // rides on `scale`, which applies before this and so does not scale the
        // offset along with the checker.
        translate: `calc(${drag.pointer.x - drag.grip.x}px - 50%) calc(${drag.pointer.y - drag.grip.y}px - 50%)`,
      }}
    />,
    document.body,
  );

/**
 * What actually crosses the screen. A copy of the checker that landed is exact —
 * same size, same rim, same count label if the stack is a deep one. A checker
 * borne off lands as a slice on edge, which is no shape to fly a checker in, so it
 * gets one drawn from scratch that turns onto its edge as it drops into the tray.
 */
const standInFor = (player: Player, arrival: HTMLElement, pile: PileId): HTMLElement => {
  if (pile !== offPile(player)) {
    const copy = arrival.cloneNode(true) as HTMLElement;
    // The checker going home after a drag is still marked lifted when it is copied.
    copy.classList.remove('invisible');
    // Every length on the board is a multiple of `--pt`, which lives on the board
    // and not on the page the stand-in flies across. Width and height are set from
    // the measured rect; the count a deep stack carries would otherwise come out at
    // the page's own font size.
    copy.style.fontSize = getComputedStyle(arrival).fontSize;
    return copy;
  }
  const drawn = document.createElement('div');
  drawn.className = cn('board-checker rounded-full ring-1', checkerColor(player));
  return drawn;
};

/** Rects taken one commit ago only mean anything if the board is still where it was. */
const stillThere = (before: DOMRect, now: DOMRect): boolean =>
  Math.abs(before.left - now.left) < 1 &&
  Math.abs(before.top - now.top) < 1 &&
  Math.abs(before.width - now.width) < 1 &&
  Math.abs(before.height - now.height) < 1;

/**
 * Draw the checker going where it went.
 *
 * The origin cannot be read off the board once the move is on screen: the checker
 * that left is no longer standing there. So every commit records where the top of
 * each pile was, and the next one flies against that — the board's own history is
 * the only place the starting point still exists.
 *
 * A layout effect is what makes it seamless. It runs after React has written the
 * new board and before the browser paints it, so the checker that landed is hidden
 * and its stand-in launched within the same frame; there is no paint in which the
 * checker is visible at both ends of the move.
 *
 * A move played by dragging starts somewhere the board has no record of — where
 * the player let go — which is why `release` is read here. Flying such a move from
 * the point instead would snap the checker back out of the player's hand and then
 * fly it to where they had already put it.
 */
const useCheckerFlights = (
  rootRef: RefObject<HTMLDivElement | null>,
  board: BoardState,
  releaseRef: RefObject<DragRelease | null>,
  flip: BoardFlip,
) => {
  const previous = useRef<{ board: BoardState; tops: Map<PileId, DOMRect>; frame: DOMRect } | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    // Taken whether or not it is used: a release that outlived its own commit
    // would send some later move off from a place no checker has been since.
    const released = releaseRef.current;
    releaseRef.current = null;

    const frame = root.getBoundingClientRect();
    const before = previous.current;
    // Recorded before anything below may bail out: the *next* move is measured
    // against this commit whether or not this one produced any motion.
    previous.current = { board, tops: measurePiles(root), frame };

    // Nothing to come from on the first paint; and a board that was resized or
    // turned between the two commits left every rect pointing somewhere it isn't.
    if (!before || !stillThere(before.frame, frame)) return;

    const flying: StopFlight[] = [];
    for (const motion of describeMotions(before.board, board)) {
      // Only the checker the player was holding starts from their hand. A blot
      // this move knocked to the bar leaves from where it was standing.
      const origin =
        released && motion.kind === 'move' && motion.from === released.pile
          ? released.rect
          : before.tops.get(motion.from);
      if (!origin) continue;

      const arrival = arrivalOn(root, motion.to);
      if (!arrival) continue;
      const landing = arrival.getBoundingClientRect();

      const stop = flyChecker(standInFor(motion.player, arrival, motion.to), {
        from: origin,
        to: centreOf(landing),
        arrival,
        ...(motion.to === offPile(motion.player) && { landsAs: landing }),
        ...(motion.kind === 'hit' ? { duration: HIT_FLIGHT_MS, delay: HIT_DELAY_MS } : { duration: FLIGHT_MS }),
      });
      if (stop) flying.push(stop);
    }

    // A move that lands while one is still in the air supersedes it. Stopping puts
    // the board back on the spot, which matters because the effect that replaces
    // this one runs immediately after and reads the DOM it leaves behind.
    return () => flying.forEach((stop) => stop());
    // `releaseRef` and `rootRef` are refs, and re-running this for anything but a new
    // board is what would fly a move twice. A flip is the exception: it leaves the
    // frame where it was and moves every pile inside it, so without a fresh
    // measurement the next checker would leave from where its point used to be. The
    // board is the same one on both sides of it, so it has no motion to fly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, flip]);
};

/**
 * A checker put down over nothing goes back the way it came.
 *
 * The board does not change, so {@link useCheckerFlights} has nothing to fly —
 * and without this the ghost vanished from under the finger and the checker
 * reappeared on its point, which reads as the drag having been refused rather
 * than as the checker being set back where it was. The checker stays selected
 * either way; this is only the paint.
 *
 * A return still in the air is settled by anything that could move the checker
 * it is heading for: a new press (which may pick it straight back up, or play it
 * by tapping a destination), any new board, and the board being turned round.
 */
const useReturnFlight = (
  rootRef: RefObject<HTMLDivElement | null>,
  board: BoardState,
  you: Player,
  flip: BoardFlip,
) => {
  const returning = useRef<StopFlight | null>(null);

  const settle = useCallback(() => {
    returning.current?.();
    returning.current = null;
  }, []);

  const putBack = useCallback(
    ({ pile, rect }: DragRelease) => {
      settle();
      const root = rootRef.current;
      const home = root && arrivalOn(root, pile);
      if (!home) return;
      returning.current = flyChecker(standInFor(you, home, pile), {
        from: rect,
        to: centreOf(home.getBoundingClientRect()),
        arrival: home,
      });
    },
    [rootRef, settle, you],
  );

  useLayoutEffect(() => settle, [board, flip, settle]);

  return { putBack, settle };
};

/**
 * Clicks and double clicks on their way to the seat.
 *
 * A double click on a point with only one move to play plays it — the two clicks
 * it stands in for, run together. What it must not do is play a *third* click's
 * worth. Clicking a source and then double-clicking the destination delivers a
 * click that lands the checker, a click that selects the point it landed on, and
 * then the double click, which would spend another die on the checker that just
 * arrived — and if that was the last die, the turn is over and not even
 * `Défaire` can take it back.
 *
 * Refusing every double click whose first half moved something is what separates
 * the two, and the board object is the witness: `playMove` returns a new one and
 * selecting a point does not, so a pair of clicks with one board under both of
 * them is a pair that only selected.
 */
const useBoardClicks = (controls: BoardControls, board: BoardState) => {
  const pair = useRef<{ index: number; board: BoardState }[]>([]);

  const click = (index: number) => {
    pair.current = [...pair.current.slice(-1), { index, board }];
    controls.clickPoint(index);
  };

  const doubleClick = (index: number) => {
    const clicks = pair.current;
    if (clicks.length === 2 && clicks.every((c) => c.index === index && c.board === board)) {
      controls.playOnlyMove(index);
    }
  };

  return { click, doubleClick };
};

/**
 * The dice, on the felt of one half of the board. A player throws into the table
 * on their right: from this side of the board that is the right half for you and
 * the left half for the player across from you, so which half the dice land in
 * says whose roll it is before any text does. That is about where the players sit,
 * which a flipped board does not change, so the dice stay on their side of it.
 *
 * Centred on the band between the point rows, which opens wherever the screen
 * has height the board would not otherwise use (`--board-band` in `index.css`).
 * Where it has none the dice lie over the points instead, so the overlay takes
 * no pointer events: a checker under a die is still a checker you can pick up.
 *
 * Fullscreen draws the status and the buttons across that same middle (see
 * `FullscreenBand`), so there the dice and the panel under them are stacked as
 * one unit centred in the band: the dice lift by half the panel and half the gap,
 * the band drops by half a die and half the gap. Both on the half's centre line.
 */
const BoardDice = ({ state, previous }: { state: GameState; previous: Throw | null }) => (
  <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center fullscreen:-translate-y-board-die-lift">
    <Dice state={state} previous={previous} className="board-dice gap-[0.18em] drop-shadow-md" />
  </div>
);

/**
 * How long the roll button goes on taking taps after a roll, once it has nothing left
 * to do with them. The dice lie over the points, so the second half of a double tap
 * would otherwise land on the checker underneath and pick it up. A double tap is
 * over within about 300ms.
 */
const ROLL_SHIELD_MS = 400;

/**
 * The roll, made on the dice: blank ones lie in the half the throw will land in, and
 * pressing them throws them. The last throw stays where it is in the other half, so
 * what the opponent played is still there to read.
 *
 * Always mounted, and out of play between rolls the way a point is. A button that left
 * with its roll would take the keyboard's focus with it, every turn; this one keeps
 * it, so the next roll is the same key again.
 */
const RollButton = ({
  player,
  label,
  canRoll,
  onRoll,
}: {
  player: Player;
  label: string;
  canRoll: boolean;
  onRoll: () => void;
}) => {
  const [shielding, setShielding] = useState(false);
  useEffect(() => {
    if (!shielding || canRoll) return;
    const timer = setTimeout(() => setShielding(false), ROLL_SHIELD_MS);
    return () => clearTimeout(timer);
  }, [shielding, canRoll]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center fullscreen:-translate-y-board-die-lift">
      <button
        type="button"
        onClick={() => {
          if (!canRoll) return;
          setShielding(true);
          onRoll();
        }}
        aria-label={label}
        aria-disabled={canRoll ? undefined : true}
        tabIndex={canRoll ? undefined : -1}
        className={cn(
          // A phone draws a die between 16 and 31px, so the target is padded out around the pair.
          'flex min-h-11 min-w-11 touch-manipulation items-center justify-center rounded-lg px-2 transition-transform',
          (canRoll || shielding) && 'pointer-events-auto',
          canRoll ? 'cursor-pointer hover:scale-110 active:scale-95' : 'cursor-default',
        )}
      >
        {/* Hidden rather than removed: they are what gives the shield its width. */}
        <BlankDice player={player} className={cn('board-dice gap-[0.18em] drop-shadow-md', !canRoll && 'invisible')} />
      </button>
    </div>
  );
};

/** No checker has moved yet, so whatever was last thrown belongs to the game before. */
const isOpening = (board: BoardState): boolean => {
  const opening = createInitialState('white').board;
  return board.off.white + board.off.black === 0 && board.points.every((n, i) => n === opening.points[i]);
};

/**
 * The last roll thrown, by whom, kept past the end of its turn. `GameState` has
 * no record of it once `endTurn` clears `roll`, and adding one would be a wire
 * field for what is only a display — so it is remembered here, from the states
 * the board has been handed. Compared by value: a guest parses a fresh array on
 * every frame, and the same throw must not read as a new one.
 */
const useLastThrow = (state: GameState): Throw | null => {
  const [last, setLast] = useState<Throw | null>(null);
  const { roll, turn } = state;
  if (roll && (last?.player !== turn || last.roll[0] !== roll[0] || last.roll[1] !== roll[1])) {
    setLast({ player: turn, roll });
  }
  return last && !isOpening(state.board) ? last : null;
};

export const Board = ({ controls }: { controls: BoardControls }) => {
  const sides = useSideNames();
  const {
    state,
    you,
    allowed,
    rollDice,
    shared = false,
    selectableFroms,
    selectedFrom,
    targets,
    targetsFrom,
    selectFrom,
    moveChecker,
  } = controls;
  const band = useBoardBand();
  const board = state.board;
  // Whose side the board is drawn from. A shared seat changes hands every turn
  // and the board must not: turning it round would move all thirty checkers and
  // renumber every point just as the last move is being read.
  const near = shared ? 'white' : you;
  const far = opponent(near);
  const { flip } = useBoardFlip();
  const { top, bottom } = rowsFor(near, flip);
  const topPlayer = flip.y ? near : far;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const returnFlight = useReturnFlight(rootRef, board, you, flip);
  const { drag, releaseRef, grab } = useCheckerDrag({
    rootRef,
    you,
    selectableFroms,
    targetsFrom,
    selectFrom,
    moveChecker,
    putBack: returnFlight.putBack,
  });
  useCheckerFlights(rootRef, board, releaseRef, flip);
  const { click, doubleClick } = useBoardClicks(controls, board);
  // The roll that could not be played belongs to whoever threw it, which by the
  // time it is drawn is no longer `state.turn`.
  const previous = useLastThrow(state);
  const live = state.roll && state.phase !== 'rolling';
  const roller = pendingNoPlay(state)?.player ?? (live ? state.turn : (previous?.player ?? state.turn));
  const diceHalf = roller === near ? 'right' : 'left';

  const renderRoll = (player: Player) => (
    <RollButton
      player={player}
      // A shared seat has one of these on each side, and two buttons of one name are one
      // too many for whoever finds them by it.
      label={shared ? `Lancer les dés des ${sides[player].many}` : 'Lancer les dés'}
      canRoll={allowed.roll && you === player}
      onRoll={rollDice}
    />
  );

  const renderPoint = (index: number, orientation: 'top' | 'bottom') => (
    <Point
      key={index}
      index={index}
      number={pointNumber(near, index)}
      count={board.points[index]}
      orientation={orientation}
      selectable={selectableFroms.includes(index)}
      selected={selectedFrom === index}
      target={targets.includes(index)}
      over={drag?.over === index}
      lifted={drag?.from === index}
      onClick={() => click(index)}
      onDoubleClick={() => doubleClick(index)}
      onPointerDown={(event) => {
        returnFlight.settle();
        grab(index, event);
      }}
    />
  );

  // Only the tray of the player this seat plays is a destination.
  const renderTray = (owner: Player, orientation: 'top' | 'bottom') => (
    <Tray
      label={`${sides[owner].many} sortis`}
      owner={owner}
      value={board.off[owner]}
      orientation={orientation}
      {...(owner === you && {
        active: targets.includes(OFF),
        over: drag?.over === OFF,
        onClick: () => click(OFF),
      })}
    />
  );

  /*
   * The near tray is this client's, so either color can bear off; on a
   * shared seat it is whichever tray belongs to the player on turn.
   *
   * The trays are hollows in one piece of furniture the board's full height,
   * framed the way the bar is. Two free-standing trays the size and grain of
   * a point read as a thirteenth point at each end of the row, and nothing
   * said they were outside the game.
   *
   * They stand beside the home boards, so the column goes wherever a flip puts those.
   */
  const trays = (
    <div className="board-bar flex w-board-tray flex-col items-stretch justify-between self-stretch rounded-md border border-bar-line bg-bar">
      {renderTray(topPlayer, 'top')}
      <Cube cube={state.cube} near={near} top={topPlayer} shared={shared} />
      {renderTray(opponent(topPlayer), 'bottom')}
    </div>
  );

  return (
    // `touch-manipulation` keeps a quick double tap from zooming the page
    // instead of playing the move — on two points, or on one now that a double
    // tap there plays the move a point has no choice about.
    <div ref={rootRef} className="flex touch-manipulation flex-col items-center select-none">
      <div className="board-fit">
        <div
          className={cn(
            'board-frame flex items-stretch gap-board-gutter rounded-xl border-2 border-board-frame',
            'bg-felt p-board-pad shadow-2xl sm:border-4',
          )}
        >
          {flip.x && trays}

          <div className="relative flex min-h-board-rows flex-col justify-between gap-board-gutter">
            <div className="flex gap-board-gutter">{top.slice(0, 6).map((i) => renderPoint(i, 'top'))}</div>
            <div className="flex gap-board-gutter">{bottom.slice(0, 6).map((i) => renderPoint(i, 'bottom'))}</div>
            {/* Across the table there is only somebody to roll when the seat is shared. */}
            {shared && renderRoll(far)}
            {diceHalf === 'left' && <BoardDice state={state} previous={previous} />}
          </div>

          <Bar
            far={far}
            near={near}
            top={topPlayer}
            counts={board.bar}
            you={you}
            shared={shared}
            selectable={selectableFroms.includes(BAR)}
            selected={selectedFrom === BAR}
            lifted={drag?.from === BAR}
            onClick={() => click(BAR)}
            onDoubleClick={() => doubleClick(BAR)}
            onPointerDown={(event) => {
              returnFlight.settle();
              grab(BAR, event);
            }}
          />

          <div className="relative flex min-h-board-rows flex-col justify-between gap-board-gutter">
            <div className="flex gap-board-gutter">{top.slice(6).map((i) => renderPoint(i, 'top'))}</div>
            <div className="flex gap-board-gutter">{bottom.slice(6).map((i) => renderPoint(i, 'bottom'))}</div>
            {renderRoll(near)}
            {diceHalf === 'right' && <BoardDice state={state} previous={previous} />}
          </div>

          {!flip.x && trays}
        </div>

        {/* Inside `.board-fit` rather than around it, so it inherits `--pt` and
            can line its columns up with the frame's own — see `boardBand.ts`. */}
        {band}
      </div>
      {drag && <DragGhost drag={drag} />}
    </div>
  );
};
