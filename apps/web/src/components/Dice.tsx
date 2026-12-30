import { useId } from 'react';
import type { GameState, NoPlay, Player } from '@backgammon/core';
import { cn } from '@/lib/cn';
import { pendingNoPlay } from '@/lib/noPlay';

/**
 * Pip centres on a 100 × 100 face, in the arrangement a real die uses: the odd
 * faces add the centre pip, the even ones never have it, and six is three down
 * each side rather than the two-plus-four a naive layout produces.
 */
const PIPS: Record<number, readonly (readonly [number, number])[]> = {
  1: [[50, 50]],
  2: [
    [30, 30],
    [70, 70],
  ],
  3: [
    [30, 30],
    [50, 50],
    [70, 70],
  ],
  4: [
    [30, 30],
    [70, 30],
    [30, 70],
    [70, 70],
  ],
  5: [
    [30, 30],
    [70, 30],
    [50, 50],
    [30, 70],
    [70, 70],
  ],
  6: [
    [30, 26],
    [70, 26],
    [30, 50],
    [70, 50],
    [30, 74],
    [70, 74],
  ],
};

interface Face {
  /** Null on a die not thrown yet: a blank face, waiting to be. */
  value: number | null;
  /** Already spent on a checker move — drawn faded rather than dropped. */
  played: boolean;
  /**
   * The whole roll had no legal move, so this die was never spendable. Marked on
   * its rim rather than faded: "spent" and "never playable" are exactly the two
   * things a player has to be able to tell apart here, and fading says the first.
   */
  blocked?: boolean;
  /** Whose roll this is — the die is drawn in that player's own checker colour. */
  player: Player;
}

/**
 * How far apart the dice of one roll land. Two dice thrown together do not hit
 * the table on the same frame, and a pair that arrived in perfect unison read as
 * a pair that was placed.
 */
const LANDING_STAGGER_MS = 45;

/**
 * One die, drawn rather than typed. The Unicode pip glyphs (⚀..⚅) look like the
 * obvious answer and are not: the drawn face is a fraction of the font size and
 * the rest is the glyph's own padding, so a die that has to fit a header row
 * ends up a few millimetres of hairline outline — the complaint that started
 * this. A path fills the box it is given, at the weight we choose, identically
 * on every platform, instead of leaving both to whichever font the system
 * decided the character belongs to.
 *
 * Sized in `em` so the size stays the caller's, set with `text-*` as before.
 */
const Die = ({ value, played, blocked, player, order }: Face & { order: number }) => {
  // One gradient per die rather than one definition shared by all of them: a
  // `url(#…)` resolves against the whole document, so a constant id would be a
  // duplicate the moment a second die is on screen — which is every roll.
  const bevel = `die-bevel-${useId()}`;
  // Same colours as that player's checker, and the same reason the checker needs
  // a rim: the dark theme's dark checker sits within a hair of the canvas's own
  // luminance (and the light theme's pale one of its canvas), so the die would
  // vanish into the page behind it without the line to draw its edge.
  const [face, line, pip] =
    player === 'white'
      ? ['fill-checker-light', 'stroke-checker-light-line', 'fill-checker-light-fg']
      : ['fill-checker-dark', 'stroke-checker-dark-line', 'fill-checker-dark-fg'];
  const blank = value === null;
  const rim = blank ? 10 : blocked ? 6 : 4;
  return (
    <svg
      viewBox="0 0 100 100"
      // The pips are decoration: what a reader needs is the list below, which says
      // what is *left* rather than making it count faded faces.
      aria-hidden="true"
      data-face={value ?? 'blank'}
      data-played={played}
      data-blocked={blocked ?? false}
      // The throw is played on mount, and a die only mounts when a roll lands:
      // the cell renders nothing between rolls, so a new throw is always new dice
      // while spending one only re-renders the face it already has.
      style={{ animationDelay: `${order * LANDING_STAGGER_MS}ms` }}
      className={cn(
        'shrink-0 transition-opacity',
        // A blank die has not been thrown, so it does not tumble in.
        !blank && 'die-roll',
        played && 'opacity-40',
        // Drawn on the board, so sized by the board's unit like a checker —
        // see `--spacing-board-die`. A die sized by the text beside it stayed
        // 30px on a board that had grown to fill the screen.
        'size-board-die',
      )}
    >
      <defs>
        <linearGradient id={bevel} x1="0" y1="0" x2="1" y2="1">
          {/*
           * Four stops rather than two, because the hue has to stay put across
           * each interpolation: SVG fades `stop-color` and `stop-opacity`
           * separately, so a highlight running straight into a shadow would pass
           * through half-opaque grey and lay a smear across the middle of the
           * face. Each half instead fades to nothing in its own colour and the
           * two meet where neither is drawn.
           */}
          <stop offset="0" className="die-sheen" />
          <stop offset="0.45" className="die-sheen" stopOpacity="0" />
          <stop offset="0.55" className="die-shade" stopOpacity="0" />
          <stop offset="1" className="die-shade" />
        </linearGradient>
      </defs>
      {/*
       * The rim is dashed on a die that was never playable, and that is the only
       * mark: everything else stays exactly as a live die is drawn.
       *
       * It started as a strike through the face, which is what "cancelled" looks
       * like — and at the ~30px a phone draws a die, the stroke swallowed the
       * pips it crossed, whichever diagonal it took and however thin it was cut.
       * A 5 struck through reads as a 3. That is the opposite of the point:
       * these dice are drawn precisely because the player never got to see them.
       * The rim is the one part of the face carrying nothing to read.
       *
       * The heavier rim is inset by the half-width it gains. A stroke straddles
       * its path, so `x=2` at width 4 puts the outer edge exactly on the
       * viewBox — which is where the 2 came from — and at width 6 it would run
       * to -1. A non-root `<svg>` is `overflow: hidden` in the UA stylesheet, so
       * that unit is cut off on all four sides, flattening the rounded corners
       * of the one line the whole mark is carried by.
       */}
      <rect
        x={rim / 2}
        y={rim / 2}
        width={100 - rim}
        height={100 - rim}
        rx="22"
        strokeWidth={rim}
        strokeDasharray={blocked ? '14 10' : undefined}
        // The rim a pickable checker's point wears, for the same meaning: yours to act on.
        className={cn(face, blank ? 'stroke-pick-strong' : line)}
      />
      {/*
       * The light on a moulded face, inset far enough to leave the rim alone: the
       * rim is the only thing separating a die from the page behind it (the dark
       * checker's face is within a hair of the dark themes' canvas), so it carries
       * a measured ratio the texture must not touch. Under the pips for the same
       * reason — a pip shaded towards its face is a pip that reads as a smudge.
       */}
      <rect className="die-bevel" x="8" y="8" width="84" height="84" rx="16" fill={`url(#${bevel})`} />
      {(blank ? [] : PIPS[value])?.map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="10" className={pip} />
      ))}
    </svg>
  );
};

/**
 * The dice before the throw, in the colour of the player about to make it. Two, since
 * nobody knows yet whether it will be a double. Decoration: the button around them
 * carries the name — see `RollButton` in `Board`.
 */
export const BlankDice = ({ player, className }: { player: Player; className?: string }) => (
  <span className={cn('flex items-center leading-none', className)}>
    <Die value={null} played={false} player={player} order={0} />
    <Die value={null} played={false} player={player} order={1} />
  </span>
);

/** A roll as the dice it is drawn with: four on doubles, since that is how many moves a double buys. */
const facesOf = (roll: readonly [number, number]): number[] =>
  roll[0] === roll[1] ? [roll[0], roll[0], roll[0], roll[0]] : [roll[0], roll[1]];

/**
 * The dice this turn still has. `remaining` carries values and not identities, so
 * a face is matched to it by value — the first face of a value is the one still
 * to play, which is enough to show *how many* of a value are left.
 */
const facesFor = (roll: readonly [number, number], remaining: readonly number[], player: Player): Face[] => {
  const values = facesOf(roll);
  const left = new Map<number, number>();
  for (const value of remaining) left.set(value, (left.get(value) ?? 0) + 1);

  return values.map((value) => {
    const count = left.get(value) ?? 0;
    if (count === 0) return { value, played: true, player };
    left.set(value, count - 1);
    return { value, played: false, player };
  });
};

/**
 * The roll that had no move in it, drawn in the colour of the player who rolled
 * it — which is half of what says it is not the roll on play. Nothing is faded:
 * no die was spent, and the point of drawing them at all is that the rules gave
 * the player no chance to see them.
 */
const blockedFaces = ({ player, roll }: NoPlay): Face[] =>
  facesOf(roll).map((value) => ({ value, played: false, blocked: true, player }));

/**
 * The roll, drawn as pips rather than spelled out. Fading the dice already played
 * says the same thing the old "restants : 6, 5" line did in a fraction of the
 * width, which is what lets the dice ride in a row the page already pays for
 * instead of costing the board a strip of the little room a phone has.
 *
 * Drawn on the board, in the roller's half — see `BoardDice` in `Board`, which
 * picks the half. The gap is in `em` so it stays a hair between two dice.
 */
/** A roll and who threw it — the last one on the table, once its turn is over. */
export interface Throw {
  player: Player;
  roll: readonly [number, number];
}

export const Dice = ({
  state,
  previous = null,
  className,
}: {
  state: GameState;
  /**
   * The last roll thrown, drawn spent until the next one lands. `endTurn` clears
   * `roll`, so without it the opponent's dice left the board the moment their
   * last checker landed, and you rolled without having seen what they played.
   */
  previous?: Throw | null;
  className?: string;
}) => {
  // The cell holds one roll, so this is a choice and not a stack: the roll on
  // play whenever there is one, and otherwise — for the beat between a roll
  // nobody could play and the answer to it — the roll that failed. `endTurn`
  // clears `roll`, so that one is only readable from `noPlay`, and without this
  // it was never drawn at all: the turn passed back before the dice reached the
  // screen, which is the complaint this answers.
  const blocked = pendingNoPlay(state);
  const live = !blocked && state.roll && state.phase !== 'rolling' ? state.roll : null;
  const spent = !blocked && !live ? previous : null;
  const faces: Face[] | null = blocked
    ? blockedFaces(blocked)
    : live
      ? facesFor(live, state.remaining, state.turn)
      : spent
        ? facesOf(spent.roll).map((value) => ({ value, played: true, player: spent.player }))
        : null;
  if (!faces) return null;

  return (
    <div
      role="group"
      // Named for what it is, since the dashed rim that says so is drawn and
      // not written.
      aria-label={blocked ? "dés qui n'ont pas pu être joués" : spent ? 'dés du dernier lancer' : 'dés'}
      className={cn('flex items-center gap-[0.12em] leading-none', className)}
    >
      {faces.map((face, i) => (
        <Die key={i} order={i} value={face.value} played={face.played} blocked={face.blocked} player={face.player} />
      ))}
      {blocked && (
        // Without this the group is a name with nothing under it: every die is
        // `aria-hidden` — the pips are decoration — and the "restants" span
        // below belongs to a live roll. Browse mode then has no node to stop
        // on, so the label is never spoken and the dashed rim, the one thing
        // telling these dice from a live roll, has no non-visual equivalent
        // here at all. Not a live region, for the reason below: this enters the
        // DOM with its text. `TurnAnnouncer` is what announces it.
        <span className="sr-only">
          {blocked.roll[0]}-{blocked.roll[1]}, aucun coup possible
        </span>
      )}
      {spent && (
        // Every die is spent and `aria-hidden`, so this is the group's only
        // content — the same reason the blocked roll carries one.
        <span className="sr-only">
          {spent.roll[0]}-{spent.roll[1]}, déjà joué
        </span>
      )}
      {live && (
        // The pips carry this to anyone who can see them; a screen reader that
        // lands here reads it instead. Deliberately *not* a live region: this
        // element only exists once a roll has landed, so it enters the DOM with
        // its content and would never announce anyway. Saying it is the job of
        // the one region that is always mounted — see `TurnStatus`.
        //
        // Unconditional, where the list used to be dropped on an empty
        // `remaining`. That is not the impossible case it looks like: winning
        // leaves `applyLegalMove` in `gameOver` with the roll still set and
        // `remaining` emptied, so the throw that ended the game stays drawn —
        // and dropping the text left a group labelled "dés" over nothing but
        // `aria-hidden` pips, for the whole of the final screen rather than for
        // a beat.
        <span className="sr-only">
          {state.remaining.length > 0 ? (
            <>
              <span>restants : </span>
              {state.remaining.join(', ')}
            </>
          ) : (
            // What is on screen, and true whether the last die was spent or
            // discarded by the win: nothing is left to play with.
            `${live[0]}-${live[1]}, plus rien à jouer`
          )}
        </span>
      )}
    </div>
  );
};
