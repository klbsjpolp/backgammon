import { nextAiAction, type Action, type GameState, type Player, type Rng } from '@backgammon/core';
import { saveGame } from '@/lib/savedGame';
import type { LocalGameOptions } from '@/useLocalGame';

/**
 * Dice that come up the same way every time, for `useLocalGame({ rng })`.
 *
 * A roll is two draws, one per die, so feeding back the draw that lands on each
 * face in turn keeps every roll at `[first, second]` however many are thrown.
 * The board a test needs is then reached by playing, through the same referee
 * and the same hook as a real game, rather than by swapping core's own `roll`
 * out from under them.
 */
export const riggedDice = (first: number, second: number): Rng => {
  let draws = 0;
  return () => ((draws++ % 2 === 0 ? first : second) - 0.5) / 6;
};

type Ai = NonNullable<LocalGameOptions['ai']>;

/**
 * The real AI, except where `script` has an answer of its own. For a decision
 * the strategy only makes in positions a test would otherwise have to build —
 * the script still goes through the referee, so it can only choose what the AI
 * would have been allowed to.
 */
export const scriptedAi =
  (script: (state: GameState, player: Player) => Action | undefined): Ai =>
  (state, player) =>
    script(state, player) ?? nextAiAction(state, player);

/**
 * Start the next `useLocalGame` from `state`, the way a reload resumes one: the
 * hook reads the saved game when it mounts, so this is how a test sets up a
 * position without reaching into the hook.
 */
export const startFrom = (state: GameState) => saveGame(state);
