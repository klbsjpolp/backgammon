import type { Action, Allowed, GameState, Player } from '@backgammon/core';

/**
 * Where a player plays from: the game as they see it, what the referee lets
 * them do in it, and the way their action reaches whoever rules on it.
 *
 * Both game modes are one of these, and differ only behind `submit` — the local
 * game hands the action to the referee in a state updater, the online one has
 * the host rule on it or relays it there. Everything on screen is built from a
 * seat by `useSeat`, so a control cannot be wired one way for one mode and
 * another way for the other: that is how the two drifted every time they were
 * written out separately.
 */
export interface Seat {
  state: GameState;
  /** The player this seat plays; the board is drawn from their side. */
  you: Player;
  /**
   * What `you` may do in `state`, as the referee rules it. The adapter may
   * narrow it — online allows nothing while the connection is down — but never
   * widen it.
   */
  allowed: Allowed;
  /**
   * Send an action on its way. Nothing comes back: a guest's answer is the
   * host's next broadcast, and a refusal is the adapter's to report.
   */
  submit: (action: Action) => void;
}

/** Before a game, or between seats: nothing is anybody's to do. */
export const NOTHING_ALLOWED: Allowed = { roll: false, double: false, undo: false, respond: false, moves: [] };
