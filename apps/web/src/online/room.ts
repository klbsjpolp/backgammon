import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type RoomSession,
  type RoomSummary,
  type ServerMessage,
} from '@klbsjpolp/realtime-core';
import {
  backgammonActionSchema,
  backgammonGameConfigSchema,
  currentSeat,
  parseGameState,
  parseHostSnapshot,
  playOnSeat,
  seatOf,
  seatPlayers,
  startHost,
  type Host,
  type SeatRefusal,
} from '@backgammon/runtime';
import { allowedFor, type Action, type GameState, type Player, type Rng } from '@backgammon/core';
import { NOTHING_ALLOWED, type Seat } from '@/seat';

export type RoomStatus = 'connecting' | 'lobby' | 'playing' | 'gameOver' | 'disconnected' | 'error';

/**
 * One online room as this device takes part in it, from the socket opening to
 * the result: the relay's view of the room, where this device sits, and — once
 * a game has started — the board, and on the host the game itself.
 *
 * A value. {@link stepRoom} is the whole protocol: what each server message and
 * each of the player's commands does to the room, and which frames go out
 * because of it. It is a pure function rather than a reducer behind
 * `useReducer` because what it returns includes frames to send, and StrictMode
 * runs a reducer twice — a host would have broadcast every move twice. The hook
 * that drives it holds the room in a ref, steps it once per input, and sends
 * exactly what comes back.
 */
export interface Room {
  session: RoomSession;
  status: RoomStatus;
  /** What to tell the player, in French; null when there is nothing wrong. */
  error: string | null;
  /** The relay's own view of the room: its seats and who is ready. */
  summary: RoomSummary | null;
  /** The colour this device plays, once the game has started. */
  you: Player | null;
  /** The board as this device last saw it — the host's own, or the last view a guest was sent. */
  state: GameState | null;
  /** The authoritative game, on the host only. */
  host: Host | null;
  /** Rolls the host's dice. */
  rng: Rng;
}

/** Everything that can happen to a room. */
export type RoomInput =
  | { type: 'opened' }
  | { type: 'closed' }
  | { type: 'socketError' }
  | { type: 'server'; message: ServerMessage }
  | { type: 'ready'; playerName?: string }
  | { type: 'start' }
  | { type: 'leave' }
  | { type: 'act'; action: Action };

/**
 * Something worth writing down that the player cannot act on. Each used to be a
 * `console.warn` buried in the socket handler; as values, a test can see them
 * and the hook decides how loudly to say them.
 */
export type RoomNote =
  /**
   * A frame off the wire that did not parse — a guest's action on the host, or
   * the host's view on a guest. Kept because "the next broadcast repairs it" is
   * true of a corrupt packet and false of a peer on another release, and the
   * silent version of that is the worst one to debug.
   */
  | { kind: 'droppedAction'; payload: unknown }
  | { kind: 'droppedView'; payload: unknown }
  /**
   * An action the host would not play, from its own seat or a guest's. Not for
   * the screen: a control is only lit when the referee allows its action on the
   * board this seat last saw, so this is a race the next broadcast repairs, or
   * a host and a guest disagreeing about the rules.
   */
  | { kind: 'refused'; seat: number; action: Action; refusal: SeatRefusal }
  /** The relay's own refusal — its turn pointer, or a seat it does not recognise — in its own words. */
  | { kind: 'relayRejected'; code: string; reason: string };

export interface RoomStep {
  room: Room;
  frames: ClientMessage[];
  notes: RoomNote[];
}

/** The room a session opens onto, before its socket has. */
export const openRoom = (session: RoomSession, rng: Rng = Math.random): Room => ({
  session,
  status: 'connecting',
  error: null,
  summary: null,
  you: null,
  state: null,
  host: null,
  rng,
});

/** Whether this device runs the authoritative game for the room. */
export const isHosting = (room: Room): boolean => room.session.seatIndex === room.session.hostSeatIndex;

/**
 * What this device's seat sees and may do, or null before there is both a
 * board and a colour to play it as. Everything waits for the connection: an
 * action sent while the socket is down goes nowhere, and the cube and undo used
 * to stay lit through a drop because the check had been taught to the roll and
 * the moves one at a time.
 */
export const seatView = (room: Room): Omit<Seat, 'submit'> | null => {
  const { state, you, status } = room;
  if (!state || !you) return null;
  return { state, you, allowed: status === 'playing' ? allowedFor(state, you) : NOTHING_ALLOWED };
};

const step = (room: Room, frames: ClientMessage[] = [], notes: RoomNote[] = []): RoomStep => ({ room, frames, notes });

/**
 * The host's game has moved: tell everyone. The view goes to the guests, the
 * turn pointer to the relay so the next mover is allowed to relay, and the
 * snapshot to the relay for whoever has to take over. A finished game is also
 * reported, with the winner's seat taken from the host's own seating.
 */
const broadcast = (room: Room, host: Host): RoomStep => {
  const { state } = host;
  const frames: ClientMessage[] = [
    { type: 'relay', kind: 'view', payload: state },
    { type: 'setTurn', currentSeatIndex: currentSeat(host) },
    { type: 'snapshot', payload: host },
  ];
  const { result } = state;
  if (result) frames.push({ type: 'endGame', winnerSeatIndex: seatOf(host, result.winner) });
  return step({ ...room, host, state, status: result ? 'gameOver' : room.status }, frames);
};

/** Rule on an action from `seat` on the host, and broadcast what it led to. */
const hostPlays = (room: Room, host: Host, seat: number, action: Action): RoomStep => {
  const ruling = playOnSeat(host, seat, action, room.rng);
  if (!ruling.ok) return step(room, [], [{ kind: 'refused', seat, action, refusal: ruling.refusal }]);
  return broadcast(room, ruling.host);
};

const receive = (room: Room, message: ServerMessage): RoomStep => {
  switch (message.type) {
    case 'presence':
      return step({ ...room, summary: message.room, status: room.status === 'connecting' ? 'lobby' : room.status });

    case 'gameStarted': {
      const seating = message.activeSeatIndices;
      const you = seatPlayers(seating)[room.session.seatIndex] ?? null;
      const started: Room = { ...room, you, status: 'playing' };
      if (!isHosting(room)) return step(started);
      const config = backgammonGameConfigSchema.safeParse(message.gameConfig);
      const host = startHost({
        seating,
        startingSeatIndex: message.currentSeatIndex,
        config: config.success ? config.data : undefined,
      });
      return broadcast(started, host);
    }

    case 'relayed': {
      if (message.kind === 'move' && room.host) {
        const parsed = backgammonActionSchema.safeParse(message.payload);
        // A guest a release ahead of this host, sending an action this one has
        // never heard of: the same silent incompatibility as a view that does
        // not parse, from the other end of the wire.
        if (!parsed.success) return step(room, [], [{ kind: 'droppedAction', payload: message.payload }]);
        return hostPlays(room, room.host, message.fromSeat, parsed.data);
      }
      if (message.kind === 'view' && !isHosting(room)) {
        // Everything off the wire is untrusted, the host's own frames included:
        // an unparseable one used to reach the board as a `GameState` and blank
        // the page. Dropping it leaves the last good board on screen.
        const state = parseGameState(message.payload);
        if (!state) return step(room, [], [{ kind: 'droppedView', payload: message.payload }]);
        return step({ ...room, state, status: state.phase === 'gameOver' ? 'gameOver' : 'playing' });
      }
      return step(room);
    }

    case 'snapshotRestore': {
      // Taking over as host after a disconnect: the snapshot decides what the
      // game *is* from here on, so one that does not parse is refused outright
      // rather than resumed from a board nobody can play. Parsing is the whole
      // of restoring: the host is a value, and the schema already refuses every
      // seating it could not play from.
      if (!room.host || !message.payload) return step(room);
      const host = parseHostSnapshot(message.payload);
      if (!host) return step({ ...room, error: "L'état de la partie n'a pas pu être restauré." });
      return broadcast(room, host);
    }

    case 'roomClosed':
      return step({ ...room, error: 'Le salon a été fermé.', status: 'error' });

    case 'actionRejected':
      return step(room, [], [{ kind: 'relayRejected', code: message.code, reason: message.reason }]);

    case 'turn':
      // The relayed view is the source of truth for guests; nothing to do.
      return step(room);
  }
};

/**
 * What `input` does to `room`: the room it leaves, the frames to send for it,
 * and anything worth writing down. Never throws on what arrives off the wire —
 * that is parsed and, failing that, noted — so a throw from here is a bug in
 * this file, and is left to reach the error reporting rather than be mistaken
 * for a malformed frame.
 */
export const stepRoom = (room: Room, input: RoomInput): RoomStep => {
  switch (input.type) {
    case 'opened': {
      const { roomCode, seatIndex, seatToken } = room.session;
      return step(room, [{ type: 'auth', protocolVersion: PROTOCOL_VERSION, roomCode, seatIndex, seatToken }]);
    }
    case 'closed':
      return step({ ...room, error: 'Connexion perdue.', status: 'disconnected' });
    case 'socketError':
      return step({ ...room, error: 'Erreur de connexion.' });
    case 'server':
      return receive(room, input.message);
    case 'ready':
      return step(room, [{ type: 'setReady', playerName: input.playerName }]);
    case 'start':
      return step(room, [{ type: 'startGame', clientVersion: PROTOCOL_VERSION }]);
    case 'leave':
      return step(room, [{ type: 'leaveLobby' }]);
    case 'act':
      // A guest never applies anything itself: it relays the action and waits
      // for the host's board to come back.
      if (!room.host) return step(room, [{ type: 'relay', kind: 'move', payload: input.action }]);
      return hostPlays(room, room.host, room.session.seatIndex, input.action);
  }
};
