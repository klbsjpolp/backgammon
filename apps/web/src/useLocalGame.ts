import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  allowedFor,
  createInitialState,
  nextAiAction,
  playAction,
  type Action,
  type Allowed,
  type GameState,
  type Player,
  type Rng,
} from '@backgammon/core';
import { NO_PLAY_HOLD_MS, pendingNoPlay } from '@/lib/noPlay';
import { loadSavedGame, saveGame } from '@/lib/savedGame';
import type { Seat } from '@/seat';
import { useGameStats } from '@/useGameStats';

const HUMAN: Player = 'white';
const AI: Player = 'black';
/** Long enough that the AI reads as deciding something rather than reacting. */
const AI_DELAY_MS = 600;
/**
 * Between two checkers of the same turn. Shorter than the pause before it, because
 * this is one decision unfolding rather than a new one being made — and because a
 * double buys four moves, which at the full delay is most of three seconds of
 * watching.
 */
export const AI_MOVE_MS = 400;

/**
 * A game against the AI on this device: the human's seat, and the one thing
 * only a local game can do. The AI's beats, the saved game and the stats are
 * this hook's own and never leave it.
 */
export interface LocalGame {
  /** The human's seat — every control on screen is built from it by `useSeat`. */
  seat: Seat;
  newGame: () => void;
}

/**
 * What the game is played with. Real dice and the real AI unless a test says
 * otherwise: the dice to set up a board it knows, the AI to make a decision the
 * strategy would only make in some position it would then have to build.
 */
export interface LocalGameOptions {
  rng?: Rng;
  ai?: (state: GameState, player: Player) => Action | null;
}

/**
 * The state after `player`'s action, or the same state when the referee refuses
 * it. A refusal here is nothing to report: a control lit only when the record
 * allows its action, and an AI timer that fired on a board that has since moved
 * on, are the only things that send one — the second is exactly what the
 * referee is there to stop.
 */
const rule = (s: GameState, player: Player, action: Action, rng: Rng): GameState => {
  const ruling = playAction(s, player, action, rng);
  return ruling.ok ? ruling.state : s;
};

/** How long the AI waits before what it may do now, or null when it may do nothing. */
const aiPause = (ai: Allowed, noPlayToRead: boolean): number | null => {
  // Longer when the human's own roll had no move in it: the rules hand the turn
  // back the instant that happens, so at the usual delay the dice they never got
  // to play were replaced by the AI's inside 600ms. The pause is the only thing
  // between the failure and the answer to it.
  if (ai.roll) return noPlayToRead ? NO_PLAY_HOLD_MS : AI_DELAY_MS;
  if (ai.moves.length > 0) return AI_MOVE_MS;
  if (ai.respond) return AI_DELAY_MS;
  return null;
};

export const useLocalGame = ({ rng = Math.random, ai = nextAiAction }: LocalGameOptions = {}): LocalGame => {
  const [state, setState] = useState<GameState>(() => loadSavedGame() ?? createInitialState(HUMAN));

  /*
   * Every change, the finished game included. The game used to live only in this
   * hook's state, so anything that unmounted the panel threw it away without a
   * word: switching to "En ligne" and back, a reload, or iOS evicting an
   * installed app in the background — a mode switch is the one of those a
   * confirmation could have caught, and the other two are not ours to intercept.
   * A finished game is kept for the same reason a running one is: coming back
   * to the result is what the player last saw, and "Nouvelle partie" stands
   * right next to it.
   *
   * The selection is not saved. A checker in hand is half a gesture, and
   * restoring it would hand back a ring with no pointer behind it.
   */
  useEffect(() => saveGame(state), [state]);
  useGameStats(state, { mode: 'local', aiPlayer: AI });

  const allowed = useMemo(() => allowedFor(state, HUMAN), [state]);
  // The AI's record only says *when* it has something to decide, which sets the
  // pause before it; what it decides is asked when the pause is over.
  const aiAllowed = useMemo(() => allowedFor(state, AI), [state]);

  const submit = useCallback((action: Action) => setState((s) => rule(s, HUMAN, action, rng)), [rng]);
  const seat = useMemo<Seat>(() => ({ state, you: HUMAN, allowed, submit }), [state, allowed, submit]);

  // A checker held in the game being replaced lets go by itself: the new one
  // opens with nothing to move — see `useCheckerSelection`.
  const newGame = useCallback(() => setState(createInitialState(HUMAN)), []);

  const noPlayToRead = pendingNoPlay(state) !== null;

  // Drive the AI: wait, then ask it what it does and hand that to the referee —
  // offer a double or roll, play its turn a checker at a time, or answer the
  // human's double.
  //
  // One checker per beat. Playing the whole turn in a single state moved two to
  // four checkers at once with nothing on screen saying which ones — the human's
  // own move is one they just made and are expecting, but the AI's is the only
  // account they get of it. The move is re-decided from the board in front of
  // it at every beat rather than walked out of a sequence stored on the side,
  // so there is no plan that can disagree with the state.
  //
  // The decision is taken when the timer fires, from the state as it is then,
  // and the referee rules on it as the AI's. A beat that lands on a board it was
  // not scheduled for — a new game started in the same tick, before the effect
  // cleanup could cancel it — is refused rather than played, even where the
  // board is one the AI would happily move on for the human.
  const aiDelay = aiPause(aiAllowed, noPlayToRead);

  useEffect(() => {
    if (aiDelay === null) return;
    const t = setTimeout(
      () =>
        setState((s) => {
          const action = ai(s, AI);
          return action ? rule(s, AI, action, rng) : s;
        }),
      aiDelay,
    );
    return () => clearTimeout(t);
    // `state` is named so each decision gets its own timer: a checker move
    // leaves the delay where it was, and the next beat still has to wait.
  }, [state, aiDelay, ai, rng]);

  return { seat, newGame };
};
