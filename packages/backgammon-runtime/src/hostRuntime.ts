import type { Action, GameState, Player, Refusal, Rng } from '@backgammon/core';
import { createInitialState, playAction } from '@backgammon/core';
import type { BackgammonGameConfig } from './actionSchema.js';

/**
 * The host's whole game (seat 0 in an online room): the canonical
 * {@link GameState} and which seat plays which colour. Dice are rolled here so
 * a guest can never forge them.
 *
 * A value, not an object that changes: every function below returns a new one.
 * The host used to be a class whose methods mutated it, and a caller that has
 * to step it from a React updater or a test table cannot hold one of those
 * without cloning it first. It is also, field for field, what the host relays
 * as a snapshot — so taking a snapshot is handing it over, and resuming from
 * one is parsing it (`parseHostSnapshot`), whose schema already refuses every
 * seating a host could not play from.
 */
export interface Host {
  state: GameState;
  /** Seat indices in play, in seating order (from the server's `gameStarted`). */
  seating: number[];
  players: Record<number, Player>;
}

/** What the host relays for a successor to resume from — the host itself. */
export type HostSnapshot = Host;

/**
 * Which seat plays which colour: the first seat in seating order plays white,
 * the second black. The one statement of the rule — the host seats its game by
 * it, and a guest finds its own colour by it, from the same `gameStarted`.
 */
export const seatPlayers = (seating: readonly number[]): Record<number, Player> => {
  if (seating.length !== 2) throw new Error('backgammon requires exactly two seats');
  const [whiteSeat, blackSeat] = seating;
  return { [whiteSeat]: 'white', [blackSeat]: 'black' };
};

export interface HostOptions {
  /** Seat indices in play, in seating order (from the server's `gameStarted`). */
  seating: number[];
  /**
   * Seat index that takes the first turn (the server's `currentSeatIndex`). When
   * given, the player on that seat starts so the host stays in lockstep with the
   * server's abstract turn pointer.
   */
  startingSeatIndex?: number;
  config?: BackgammonGameConfig;
}

/** A new game, seated. */
export const startHost = ({ seating, startingSeatIndex, config }: HostOptions): Host => {
  const players = seatPlayers(seating);
  const startingPlayer =
    startingSeatIndex !== undefined ? (players[startingSeatIndex] ?? 'white') : (config?.startingPlayer ?? 'white');
  return { state: createInitialState(startingPlayer), seating: [...seating], players };
};

/** Seat index of the player on `player`'s colour. */
export const seatOf = (host: Host, player: Player): number => {
  const seat = host.seating.find((s) => host.players[s] === player);
  if (seat === undefined) throw new Error(`no seat plays ${player}`);
  return seat;
};

/** Seat index of the player currently on roll — the server's turn pointer. */
export const currentSeat = (host: Host): number => seatOf(host, host.state.turn);

/**
 * Why the host would not play an action: the referee's reason, or a seat that
 * is not in this game at all — which is the host's to know, not the referee's,
 * since the referee rules on players.
 */
export type SeatRefusal = Refusal | 'unknownSeat';

export type SeatRuling = { ok: true; host: Host } | { ok: false; refusal: SeatRefusal };

/**
 * Rule on an action from a seat, through core's referee. A refusal is a value,
 * as it is from the referee: the caller decides whether anyone needs to hear
 * about it.
 */
export const playOnSeat = (host: Host, seatIndex: number, action: Action, rng: Rng = Math.random): SeatRuling => {
  const player = host.players[seatIndex];
  if (!player) return { ok: false, refusal: 'unknownSeat' };
  const ruling = playAction(host.state, player, action, rng);
  return ruling.ok ? { ok: true, host: { ...host, state: ruling.state } } : ruling;
};
