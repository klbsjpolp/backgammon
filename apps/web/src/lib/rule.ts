import { playAction, type Action, type GameState, type Player, type Rng } from '@backgammon/core';

/**
 * The state after `player`'s action, or the same state when the referee refuses
 * it. For the games played on one device, where a refusal is nothing to report:
 * a control lit only when the record allows its action, and a timer or a tap
 * that landed on a board that has since moved on, are the only things that send
 * one — the second is exactly what the referee is there to stop.
 */
export const rule = (s: GameState, player: Player, action: Action, rng: Rng): GameState => {
  const ruling = playAction(s, player, action, rng);
  return ruling.ok ? ruling.state : s;
};
