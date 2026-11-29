import type { Action, GameState, Player, Refusal, Rng } from '@backgammon/core';
import { createInitialState, playAction } from '@backgammon/core';
import type { BackgammonGameConfig } from './actionSchema.js';
import { serializeView, type BackgammonView } from './views.js';

/**
 * The words each refusal has always been thrown with. Guests and tests match on
 * them, so they outlived the checks that used to produce them in this file.
 */
const REFUSAL_MESSAGES: Record<Refusal, string> = {
  notYourTurn: 'not your turn',
  cannotRollNow: 'cannot roll right now',
  cannotMoveNow: 'cannot move right now',
  illegalMove: 'illegal move',
  nothingToUndo: 'nothing to undo',
  cannotDouble: 'cannot double',
  noDoubleToRespondTo: 'no double to respond to',
  notYourDoubleToAnswer: 'not your double to answer',
};

/**
 * An action the referee refused. Carries the refusal itself, not only its
 * message, so a caller can say which rule was broken without parsing English.
 */
export class RefusedAction extends Error {
  readonly refusal: Refusal;

  constructor(refusal: Refusal) {
    super(REFUSAL_MESSAGES[refusal]);
    this.name = 'RefusedAction';
    this.refusal = refusal;
  }
}

export interface HostSnapshot {
  state: GameState;
  seating: number[];
  players: Record<number, Player>;
}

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
  /** Injectable RNG for deterministic tests/replays. Defaults to Math.random. */
  rng?: Rng;
}

/**
 * Host-authoritative backgammon runtime (seat 0 in an online room). Owns the
 * canonical {@link GameState}, maps seats to colors, has core's referee rule on the
 * actions relayed from each seat, and produces a per-seat {@link BackgammonView}.
 * Dice are rolled here so a guest can never forge them.
 */
export class BackgammonHost {
  private state: GameState;
  private seating: number[] = [];
  private readonly seatToPlayer = new Map<number, Player>();
  private readonly playerToSeat = new Map<Player, number>();
  private readonly rng: Rng;

  constructor(options: HostOptions) {
    if (options.seating.length !== 2) {
      throw new Error('backgammon requires exactly two seats');
    }
    this.rng = options.rng ?? Math.random;
    // First seat in seating order plays white, the second black.
    const [whiteSeat, blackSeat] = options.seating;
    this.setSeating(options.seating, { [whiteSeat]: 'white', [blackSeat]: 'black' });
    const startingPlayer =
      options.startingSeatIndex !== undefined
        ? (this.seatToPlayer.get(options.startingSeatIndex) ?? 'white')
        : (options.config?.startingPlayer ?? 'white');
    this.state = createInitialState(startingPlayer);
  }

  /** Color assigned to a seat, or undefined if the seat isn't in play. */
  playerForSeat(seatIndex: number): Player | undefined {
    return this.seatToPlayer.get(seatIndex);
  }

  getState(): GameState {
    return this.state;
  }

  /** Seat index of the player currently on roll. */
  currentSeatIndex(): number {
    return this.playerToSeat.get(this.state.turn)!;
  }

  viewFor(seatIndex: number): BackgammonView {
    const player = this.seatToPlayer.get(seatIndex);
    if (!player) throw new Error(`unknown seat ${seatIndex}`);
    return serializeView(this.state, player);
  }

  /**
   * Rule on an action from a seat and apply it. Throws {@link RefusedAction} when
   * the referee refuses it, and a plain error for a seat that is not in play —
   * seats are the host's business, not the referee's.
   */
  applyAction(seatIndex: number, action: Action): void {
    const player = this.seatToPlayer.get(seatIndex);
    if (!player) throw new Error(`unknown seat ${seatIndex}`);
    const ruling = playAction(this.state, player, action, this.rng);
    if (!ruling.ok) throw new RefusedAction(ruling.refusal);
    this.state = ruling.state;
  }

  snapshot(): HostSnapshot {
    return {
      state: this.state,
      seating: [...this.seating],
      players: Object.fromEntries(this.seatToPlayer),
    };
  }

  /**
   * Adopt a snapshot wholesale. A snapshot can come from a *different* host
   * instance (that is the point of `snapshotRestore`: whoever takes over as host
   * after a disconnect rebuilds from it), so the seating and seat→color mapping
   * are restored alongside the state rather than keeping this instance's own.
   */
  restore(snapshot: HostSnapshot): void {
    if (snapshot.seating.length !== 2) {
      throw new Error('backgammon requires exactly two seats');
    }
    // Seating first: it is the part that can be rejected, and `setSeating` only
    // commits once it knows it will succeed, so a throw here leaves both the
    // seating and the state exactly as they were.
    this.setSeating(snapshot.seating, snapshot.players);
    this.state = snapshot.state;
  }

  /**
   * Builds the seat maps first and only then commits them.
   *
   * It used to clear the live maps before validating, so a snapshot that failed
   * halfway left the host with no colours at all — `playerForSeat` returning
   * undefined and every later action throwing `unknown seat`. A host that
   * refuses a bad snapshot has to still be the host it was.
   */
  private setSeating(seating: number[], players: Record<number, Player>): void {
    const seatToPlayer = new Map<number, Player>();
    const playerToSeat = new Map<Player, number>();
    for (const seatIndex of seating) {
      const player = players[seatIndex];
      if (!player) throw new Error(`no color assigned to seat ${seatIndex}`);
      seatToPlayer.set(seatIndex, player);
      playerToSeat.set(player, seatIndex);
    }
    if (playerToSeat.size !== 2) {
      throw new Error('seating must cover both colors exactly once');
    }

    this.seating = [...seating];
    this.seatToPlayer.clear();
    this.playerToSeat.clear();
    for (const [seatIndex, player] of seatToPlayer) {
      this.seatToPlayer.set(seatIndex, player);
      this.playerToSeat.set(player, seatIndex);
    }
  }
}
