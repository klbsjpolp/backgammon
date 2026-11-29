import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  allowedFor,
  createInitialState,
  nextAiAction,
  OFF,
  playAction,
  type Action,
  type Allowed,
  type GameState,
  type Move,
  type Player,
  type Rng,
} from '@backgammon/core';
import { NO_PLAY_HOLD_MS, pendingNoPlay } from '@/lib/noPlay';
import { loadSavedGame, saveGame } from '@/lib/savedGame';
import { useAutoRoll } from '@/useAutoRoll';
import { useCheckerSelection } from '@/useCheckerSelection';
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

export interface LocalGame {
  state: GameState;
  /** Color the human plays; the board is drawn from this side. */
  you: Player;
  legalMoves: Move[];
  selectableFroms: number[];
  selectedFrom: number | null;
  targets: number[];
  isHumanTurn: boolean;
  /** What the human may do right now, as the referee rules it — every control reads this and nothing else. */
  allowed: Allowed;
  /** Roll for the human automatically, instead of waiting for the Roll button. */
  autoRoll: boolean;
  setAutoRoll: (value: boolean) => void;
  newGame: () => void;
  rollDice: () => void;
  clickPoint: (index: number) => void;
  playOnlyMove: (index: number) => void;
  targetsFrom: (from: number) => number[];
  selectFrom: (from: number | null) => void;
  moveChecker: (from: number, to: number) => void;
  clearSelection: () => void;
  double: () => void;
  undo: () => void;
  respond: (accept: boolean) => void;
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
  const [autoRoll, setAutoRoll] = useState(false);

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

  const isHumanTurn = state.turn === HUMAN;
  const allowed = useMemo(() => allowedFor(state, HUMAN), [state]);
  // The AI's record only says *when* it has something to decide, which sets the
  // pause before it; what it decides is asked when the pause is over.
  const aiAllowed = useMemo(() => allowedFor(state, AI), [state]);

  const play = useCallback((action: Action) => setState((s) => rule(s, HUMAN, action, rng)), [rng]);

  // Holding a checker and putting it down, by click or by drag. The move goes to
  // the referee as the player's choice of checker, point and die; the engine's
  // own copy of it is what gets played.
  const selection = useCheckerSelection(allowed.moves, (move) =>
    play({ type: 'move', from: move.from, to: move.to, die: move.die }),
  );
  const { clearSelection } = selection;

  const newGame = useCallback(() => {
    clearSelection();
    setState(createInitialState(HUMAN));
  }, [clearSelection]);

  const rollDice = useCallback(() => play({ type: 'roll' }), [play]);
  const double = useCallback(() => play({ type: 'offerDouble' }), [play]);

  // The checker in hand is dropped with the move: it may be the one going back,
  // and a ring on a point that has just emptied holds nothing.
  const undo = useCallback(() => {
    clearSelection();
    play({ type: 'undo' });
  }, [clearSelection, play]);

  const respond = useCallback((accept: boolean) => play({ type: 'respondDouble', accept }), [play]);

  // The roll that could not be played is drawn where this roll's dice go, so an
  // auto-roll waits for it to have been seen — see `useAutoRoll`.
  const noPlayToRead = pendingNoPlay(state) !== null;
  useAutoRoll(autoRoll, allowed.roll, rollDice, noPlayToRead);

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

  return {
    ...selection,
    state,
    you: HUMAN,
    legalMoves: allowed.moves,
    isHumanTurn,
    allowed,
    autoRoll,
    setAutoRoll,
    newGame,
    rollDice,
    double,
    undo,
    respond,
  };
};

export { OFF };
