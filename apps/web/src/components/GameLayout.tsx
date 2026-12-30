import { createPortal } from 'react-dom';
import type { Player } from '@backgammon/core';
import { BoardBandContext } from '@/boardBand';
import { useBoardFlip } from '@/boardFlip';
import { useFullscreenState } from '@/fullscreen';
import { useHeaderSlot } from '@/headerSlot';
import { cn } from '@/lib/cn';
import { useSideNames } from '@/theme/context';

interface GameLayoutProps {
  /** Turn/score line, plus any banners that belong with it. */
  status: React.ReactNode;
  board: React.ReactNode;
  controls: React.ReactNode;
  /** One-line reminder of how to play; the first thing dropped when space is tight. */
  hint: React.ReactNode;
}

/**
 * The double-click shortcut, said only where there is room to say it. At 375px
 * the hint already runs to two lines, and this clause makes it three — a line
 * the portrait phone's height budget in `index.css` does not have. So the phone
 * keeps the two gestures that always work, and the shortcut is told to the
 * screens with room for it.
 */
const ShortcutHint = () => (
  <span className="max-sm:hidden">&nbsp;Double-cliquez un pion qui n'a qu'un coup possible pour le jouer.</span>
);

/** How to play, for the `hint` slot: the same in every game mode, so written once. `you` is null on a shared seat. */
export const PlayHint = ({ you }: { you: Player | null }) => {
  const sides = useSideNames();
  return (
    <>
      {you && `Vous jouez les ${sides[you].many}. `}Cliquez les dés pour les lancer. Faites glisser un pion là où il va,
      ou cliquez-le puis sa destination.
      <ShortcutHint />
    </>
  );
};

/**
 * Fullscreen moves the controls and the status *inside* the board, into a band
 * opened between its two halves — see the `body[data-fullscreen]` rule in
 * `index.css`, which makes the frame tall enough that `justify-between` pushes
 * the point rows apart and leaves the gap this sits in.
 *
 * It is the same trade the whole fullscreen mode is: a strip of felt that was
 * drawing nothing costs the board no height, where the two rows under it cost it
 * theirs. The band is an overlay rather than a row of the board's own flex, which
 * would have meant restructuring a frame whose bar and trays deliberately span
 * its full height.
 *
 * `pointer-events-none` on the band and `auto` on its two halves: the gap has no
 * points in it, but the band's box is a rectangle and the row edges are close.
 */
const FullscreenBand = ({ status, controls }: Pick<GameLayoutProps, 'status' | 'controls'>) => {
  const { flip } = useBoardFlip();
  return (
    <div
      className={cn(
        // The three widths below stop short of the trays' column, so they are laid
        // out from the end it is not at.
        flip.x && 'justify-end',
        // Above the dice, which are `z-10`: the roll button pads its dice out to a
        // touch target, and on a short window that reaches down over this panel —
        // over "Doubler", for the seat whose dice are on the controls' side.
        'pointer-events-none absolute inset-x-0 top-1/2 z-20 flex items-center gap-board-gutter px-board-pad',
        // Lowered by half a die and half the gap above it: the dice are drawn by
        // `Board` over the roller's half, and they and the panel under them are
        // one unit centred in the band — see `--spacing-board-die-lift`, which
        // raises the dice by the other half of the same sum.
        'translate-y-[calc(-50%+var(--pt)*0.465)]',
      )}
    >
      {/*
       * Three widths that are the frame's own, in the frame's own unit: six points
       * and the five gutters between them, the bar, then six points again. The
       * middle one is empty on purpose — the bar centres its checkers, so a player
       * entering from the bar has them exactly here, and a panel laid over the bar
       * would hide both them and the target they have to be dropped on.
       *
       * The status takes one half and stops there, rather than running on over the
       * trays: the dice land centred on a half, and a panel under them that was
       * wider than the half put the two on different axes.
       */}
      <div className="pointer-events-auto flex w-board-half items-center justify-center">{controls}</div>
      <div className="w-board-bar" />
      {/* `min-w-0`, or a long result — "Noir gagne un backgammon" — pushes the
        panel out of its half instead of wrapping inside its own. */}
      <div className="pointer-events-auto w-board-half min-w-0">{status}</div>
    </div>
  );
};

/**
 * Portrait stacks status → board → controls. Landscape phones are too short for
 * that (the buttons end up below the fold, right where a thumb rests), so the
 * board moves to the left and everything else becomes a column beside it.
 * Fullscreen puts both inside the board — see {@link FullscreenBand}.
 */
export const GameLayout = ({ status, board, controls, hint }: GameLayoutProps) => {
  const { isFullscreen } = useFullscreenState();

  if (isFullscreen) {
    return (
      // The band is handed to `<Board>` rather than drawn here: it has to be a
      // child of `.board-fit` to inherit `--pt`. See `boardBand.ts`.
      <BoardBandContext.Provider value={<FullscreenBand status={status} controls={controls} />}>
        <div className="grid w-full justify-items-center">{board}</div>
      </BoardBandContext.Provider>
    );
  }

  return (
    <div
      className={cn(
        'grid w-full justify-items-center gap-3',
        // The sidebar can be the tallest thing on a landscape phone once
        // take/drop show up, so it is the row gaps here that give first when
        // height is tight, rather than the column gap beside the board. It no
        // longer carries the abandon-the-game row either — that lives in the
        // header menu at every width now — which is the margin this used to
        // spend down to the pixel.
        'compact:grid-cols-[auto_minmax(11rem,15rem)] compact:items-start compact:gap-x-4 compact:gap-y-3',
      )}
    >
      {/*
       * `min-w-0`, and it is what keeps the board still. A grid item's automatic
       * minimum size is its *min-content* width, and the status lines are
       * `truncate` — `white-space: nowrap`, whose min-content is the whole
       * sentence. So the column sized itself to the longest thing the status
       * could ever say instead of letting it truncate: the sentence about a roll
       * nobody could play made the page 464px wide inside a 390px phone, the
       * board slid 53px to the right as it appeared, and the whole page gained a
       * sideways scroll for the turn it was on screen. Exactly the shift the
       * two-line reservation in `TurnStatus` was measured to avoid — vertical
       * there, horizontal here.
       *
       * The band in fullscreen carries the same `min-w-0` for the same reason.
       */}
      <div className="w-full min-w-0 compact:col-start-2 compact:row-start-1">{status}</div>
      <div className="compact:col-start-1 compact:row-span-3 compact:row-start-1">{board}</div>
      <div className="w-full compact:col-start-2 compact:row-start-2">{controls}</div>
      {/* Landscape has no height to spare once take/drop show up, and a portrait
          phone's board is bound by height: on both, the hint is the row that goes. */}
      <p className="text-center text-xs text-muted compact:hidden portrait-phone:hidden">{hint}</p>
    </div>
  );
};

/**
 * One group of buttons: a centred wrapping row in portrait, and one column in the
 * landscape sidebar. It was a two-up grid there, from when take/drop and
 * clear-selection were rows of their own and a single stack ran out of height; the
 * controls are two slots now, and a column gives each the sidebar's full width.
 * Fullscreen keeps the two-up grid on a window that short, because the band it is
 * drawn in has no height for two rows.
 */
export const ControlRow = ({ className, children }: { className?: string; children: React.ReactNode }) => (
  <div
    className={cn(
      'flex flex-wrap items-center justify-center gap-2',
      'compact:grid compact:grid-cols-1 compact:fullscreen:grid-cols-2',
      className,
    )}
  >
    {children}
  </div>
);

/**
 * The buttons and the rule off.
 *
 * The group of actions that abandon the game in progress is pushed away from the
 * primary buttons on purpose — combined with the two-tap {@link ConfirmButton}, a
 * stray tap near the edge of the screen no longer throws the match away.
 *
 * Three columns, and the outer two are `1fr`, so the group in the middle stays
 * centred on the page. The dice used to be a cell of this grid, moved per layout;
 * they are drawn on the board now (see `Board`), which is the one thing that is
 * in the same place in every layout and where the eye already is.
 *
 * Whenever there is a header menu to receive it — which is to say, in the real
 * app, always — the danger group leaves this grid altogether and is portaled
 * into it instead; see {@link useHeaderSlot} and `HeaderMenu`. It takes its
 * separating rule with it, which has nothing left to separate once the row
 * below it is gone. The inline fallback below only fires when `Controls` is
 * rendered with no header menu above it in the tree, which happens in tests
 * that mount a panel on its own, not in the app.
 *
 * `danger` can be empty — `LocalPanel` drops it once the game is over, because
 * that is when "Nouvelle partie" moves out of the menu and stands next to the
 * result instead (see `LocalPanel`). Neither branch below draws anything for
 * an empty group: a portalled empty box would still open as an empty menu, and
 * an inline empty row would still draw its separating rule for nothing to
 * separate.
 */
export const Controls = ({ primary, danger }: { primary: React.ReactNode; danger: React.ReactNode }) => {
  const headerSlot = useHeaderSlot();

  return (
    // In the board's band the three columns have nothing to centre against —
    // the band's own half is the frame — so the grid collapses to one row.
    <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3 fullscreen:flex fullscreen:flex-wrap fullscreen:justify-center">
      {/*
       * `max-sm:flex-nowrap` is what makes the portrait height budget true by
       * construction rather than by measurement: this row is 44px on every
       * phone, because it is no longer allowed to become 96. It used to wrap at
       * 360px and under, which is 52px the board had already been promised —
       * the page then scrolled by exactly that on every screen of the game.
       */}
      <ControlRow className="col-start-2 col-end-3 row-start-1 w-full max-sm:col-start-1 max-sm:col-end-4 max-sm:flex-nowrap compact:col-start-1 compact:col-end-4 compact:row-start-1 fullscreen:w-auto fullscreen:flex-nowrap">
        {primary}
      </ControlRow>

      {danger &&
        (headerSlot ? (
          // The header row is already a group of chrome, so the buttons need no
          // rule to be told apart from the play controls — they are now the far
          // side of the board from them, which is more distance than the rule
          // ever bought.
          createPortal(<div className="flex items-center gap-2">{danger}</div>, headerSlot.node)
        ) : (
          <>
            {/* Its own element rather than a border on the row below, which now starts
              in the second column and would draw a rule only as wide as its button. */}
            <div className="col-start-1 col-end-4 row-start-2 h-px w-full max-w-xs justify-self-center bg-line compact:row-start-2 compact:max-w-none" />

            <ControlRow className="col-start-2 col-end-3 row-start-3 w-full compact:col-start-1 compact:col-end-4 compact:row-start-3">
              {danger}
            </ControlRow>
          </>
        ))}
    </div>
  );
};
