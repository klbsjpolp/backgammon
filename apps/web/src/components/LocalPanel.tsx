import { useLayoutEffect } from 'react';
import { Board } from '@/components/Board';
import { ConfirmButton } from '@/components/Button';
import { Controls, GameLayout, PlayHint } from '@/components/GameLayout';
import { TurnControls } from '@/components/TurnControls';
import { TurnAnnouncer, TurnStatus } from '@/components/TurnStatus';
import { useFullscreenState } from '@/fullscreen';
import { useHeaderSlot } from '@/headerSlot';
import { useLocalGame, type LocalGame } from '@/useLocalGame';
import { useSeat } from '@/useSeat';
import { useSharedGame } from '@/useSharedGame';
import { cn } from '@/lib/cn';

interface LocalPanelProps {
  /**
   * Applies a deployed update, if one is pending. Returns true when a reload is
   * under way, which comes back up on whatever game is saved — so the new one has
   * to be started before this is asked.
   */
  applyPendingUpdate?: () => boolean;
  /**
   * Reports whether "Nouvelle partie" currently belongs in the header menu, for
   * `HeaderMenu`'s trigger — see `App`. False once the game is over, which is
   * when the button moves out of the menu and stands next to the result
   * instead, so a menu with nothing left in it does not linger on screen.
   */
  onHeaderActionChange?: (hasAction: boolean) => void;
}

interface GameTableProps extends LocalPanelProps {
  game: LocalGame;
  opponentLabel?: string;
}

/** A game against the AI. */
export const LocalPanel = (props: LocalPanelProps) => <GameTable {...props} game={useLocalGame()} opponentLabel="IA" />;

/** A game between two people on this device. */
export const SharedPanel = (props: LocalPanelProps) => <GameTable {...props} game={useSharedGame()} />;

/** The table both are played at: they differ in who sits at it, and in nothing drawn here. */
const GameTable = ({ game, opponentLabel, applyPendingUpdate, onHeaderActionChange }: GameTableProps) => {
  // A local game always has its seat, so the controls are never null here.
  const controls = useSeat(game.seat)!;
  const { state } = controls;
  // Two people reading one sentence cannot both be "vous".
  const you = controls.shared ? null : controls.you;
  const headerSlot = useHeaderSlot();
  const isOver = state.phase === 'gameOver';
  /*
   * Fullscreen draws the status and the controls side by side in a band one row
   * deep (see `FullscreenBand`). The result with the button stacked under it is
   * two rows, and centred in that band it spilled both ways — under the dice
   * above it and over the points below. Once the game is over the roll and
   * double buttons have nothing left to do, so the button takes their half
   * instead and the band stays one row.
   */
  const { isFullscreen } = useFullscreenState();
  const buttonInControls = isOver && isFullscreen;

  /*
   * `useLayoutEffect`, not `useEffect`: `Controls` already stops portaling the
   * button into the header the same render `isOver` flips, so a passive effect
   * would report the header's new, empty state to `App` one paint late — the
   * "..." trigger open on nothing for a frame. Same reasoning as `HeaderMenu`'s
   * own layout effect.
   */
  useLayoutEffect(() => {
    onHeaderActionChange?.(!isOver);
  }, [isOver, onHeaderActionChange]);

  const startNewGame = () => {
    // First, and not only when no update is waiting: the reload restores the saved
    // game, and leaving this to it brought back the game just thrown away.
    game.newGame();
    if (applyPendingUpdate?.()) return;
    // The menu otherwise lingers open over a game that already restarted.
    headerSlot?.closeMenu();
  };

  // The second tap guards a game in progress. Once the game is over there is
  // nothing left to throw away — the confirmation is then pure friction
  // between the result and the next game, so `confirm` drops it. It stays the
  // same element either way: swapping in a plain button resized it at the
  // moment the game ended, which is when the player's hand is already moving
  // towards it.
  const newGameButton = (
    <ConfirmButton
      label="Nouvelle partie"
      confirmLabel="Recommencer ?"
      confirm={!isOver}
      onConfirm={startNewGame}
      className={cn(
        'bg-positive text-positive-fg hover:bg-positive-hover',
        // Beside the result it takes the status box's height — see the status row below.
        isOver && !buttonInControls && 'portrait-phone:min-h-0',
      )}
    />
  );

  return (
    <>
      {/* Outside `GameLayout`, and so outside the layout it chooses: fullscreen
          draws the status inside the board's frame, and a subtree that moves is
          rebuilt rather than relocated. The one region that speaks has to be
          mounted before what it announces changes, so it sits here where no
          layout can take it down. */}
      <TurnAnnouncer state={state} you={you} opponentLabel={opponentLabel} />
      <GameLayout
        hint={<PlayHint you={you} />}
        status={
          /*
           * Beside the result rather than under it. Stacked, the button was a
           * row the height budget never paid for: the board and everything
           * under it dropped 52px the moment the game ended, and a portrait
           * phone scrolled by that much. In a row it is as tall as the status
           * box already is — stretched to it, and on a portrait phone allowed
           * below its 44px minimum to match the box's 40, since four pixels
           * more there would move the board just the same.
           *
           * The landscape sidebar keeps the stack: it is ~156px wide, the
           * result already needs three lines of it, and a sidebar growing
           * downwards moves nothing.
           *
           * `min-w-0` on the status for the reason `GameLayout` gives: its
           * lines are `truncate`, whose min-content is the whole sentence.
           */
          <div className="flex w-full items-stretch gap-2 compact:flex-col compact:items-center">
            <div className="min-w-0 flex-1 compact:w-full">
              <TurnStatus state={state} you={you} opponentLabel={opponentLabel} />
            </div>
            {/* The result is the one message with nothing after it — no next roll,
                no next double — so the action that follows it goes right beside it
                rather than behind the header menu's tap. Built once above and
                dropped in exactly one place: here, in `primary` (fullscreen), or
                in `danger` below, never two — see `Controls`. */}
            {isOver && !buttonInControls && newGameButton}
          </div>
        }
        board={<Board controls={controls} />}
        controls={
          <Controls
            primary={buttonInControls ? newGameButton : <TurnControls controls={controls} />}
            danger={!isOver && newGameButton}
          />
        }
      />
    </>
  );
};
