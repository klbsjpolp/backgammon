import type { GameState, Move, Player } from './types.js';
import { opponent } from './board.js';
import {
  canDouble,
  canUndo,
  currentLegalMoves,
  offerDouble,
  playMove,
  respondDouble,
  roll,
  undoMove,
  type Rng,
} from './game.js';

/**
 * Something a player asks to do to the game. The shape is the wire's: a guest
 * relays exactly this to the host, and runtime's schema is checked against it
 * in both directions, so the two cannot drift.
 *
 * A move carries only what the player chose — which checker, where, with which
 * die. Whether it hits is the engine's to say, so the referee plays its own
 * copy of the move rather than one the caller built.
 */
export type Action =
  | { type: 'roll' }
  | { type: 'move'; from: number; to: number; die: number }
  | { type: 'undo' }
  | { type: 'offerDouble' }
  | { type: 'respondDouble'; accept: boolean };

/**
 * Everything one player may do right now. A control on screen is enabled from
 * this record and from nothing else: each game mode used to re-derive the same
 * permissions from the state, and the copies drifted — the online seat offered
 * the cube and undo while the connection was down, because only the roll and
 * the moves had been taught to wait for it.
 */
export interface Allowed {
  roll: boolean;
  double: boolean;
  undo: boolean;
  /** Take or drop a double the other player offered. */
  respond: boolean;
  /** Every legal move; empty unless it is this player's turn to move. */
  moves: Move[];
}

/** Why an action was refused. Each names the first rule it broke, in the order the referee checks them. */
export type Refusal =
  | 'notYourTurn'
  | 'cannotRollNow'
  | 'cannotMoveNow'
  | 'illegalMove'
  | 'nothingToUndo'
  | 'cannotDouble'
  | 'noDoubleToRespondTo'
  | 'notYourDoubleToAnswer';

export type Ruling = { ok: true; state: GameState } | { ok: false; refusal: Refusal };

const refuse = (refusal: Refusal): Ruling => ({ ok: false, refusal });
const accept = (state: GameState): Ruling => ({ ok: true, state });

const respondsTo = (state: GameState, player: Player): boolean =>
  state.phase === 'doubleOffered' && state.doubleOfferedBy === opponent(player);

/** What `player` may do in `state`. Agrees with {@link playAction} on every action. */
export const allowedFor = (state: GameState, player: Player): Allowed => ({
  roll: state.phase === 'rolling' && state.turn === player,
  double: canDouble(state, player),
  undo: canUndo(state, player),
  respond: respondsTo(state, player),
  moves: state.turn === player ? currentLegalMoves(state) : [],
});

/**
 * Rule on an action by `player`: the state it leads to, or why it may not be
 * played. The one way into the game for anything that is not the rules engine
 * itself — the host ruling on a guest, the local game on the human and the AI.
 *
 * It never throws and never returns a corrupted state. The state-changing
 * functions it calls do neither of those things reliably on their own: most
 * hand back the state unchanged when the phase is wrong, `playMove` throws on
 * an illegal move, and none of them knows *who* is asking. That last question
 * is the one every caller used to answer for itself.
 *
 * `rng` is only drawn on for a roll, so a seeded one stays in step with every
 * other caller that rolls through it.
 */
export const playAction = (state: GameState, player: Player, action: Action, rng: Rng = Math.random): Ruling => {
  switch (action.type) {
    case 'roll': {
      if (state.turn !== player) return refuse('notYourTurn');
      if (state.phase !== 'rolling') return refuse('cannotRollNow');
      return accept(roll(state, rng));
    }
    case 'move': {
      if (state.turn !== player) return refuse('notYourTurn');
      if (state.phase !== 'moving') return refuse('cannotMoveNow');
      const legal = currentLegalMoves(state).find(
        (m) => m.from === action.from && m.to === action.to && m.die === action.die,
      );
      if (!legal) return refuse('illegalMove');
      return accept(playMove(state, legal));
    }
    case 'undo': {
      if (!canUndo(state, player)) return refuse('nothingToUndo');
      return accept(undoMove(state));
    }
    case 'offerDouble': {
      if (!canDouble(state, player)) return refuse('cannotDouble');
      return accept(offerDouble(state));
    }
    case 'respondDouble': {
      if (state.phase !== 'doubleOffered') return refuse('noDoubleToRespondTo');
      if (!respondsTo(state, player)) return refuse('notYourDoubleToAnswer');
      return accept(respondDouble(state, action.accept));
    }
  }
};
