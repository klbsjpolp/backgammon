import { describe, expect, it } from 'vitest';
import { allowedFor, createInitialState, createRng, type Action, type Rng } from '@backgammon/core';
import {
  currentSeat,
  parseGameState,
  parseHostSnapshot,
  playOnSeat,
  seatOf,
  seatPlayers,
  startHost,
  type Host,
} from '../src/index.js';

const newHost = (seating = [0, 1]) => startHost({ seating, config: { startingPlayer: 'white' } });

/** Play `action` for `seat`, failing the test on a refusal — the steps a test takes to reach a position. */
const play = (host: Host, seat: number, action: Action, rng: Rng = createRng(7)): Host => {
  const ruling = playOnSeat(host, seat, action, rng);
  if (!ruling.ok) throw new Error(`refused ${action.type}: ${ruling.refusal}`);
  return ruling.host;
};

/** Why `action` from `seat` was refused, or null when it was played. */
const refusalOf = (host: Host, seat: number, action: Action) => {
  const ruling = playOnSeat(host, seat, action, createRng(7));
  return ruling.ok ? null : ruling.refusal;
};

/** What the referee allows the player on `seat`, on the host's board — what that seat's guest would read. */
const allowedOn = (host: Host, seat: number) => allowedFor(host.state, host.players[seat]);

/** A host as a successor receives it: through JSON, which turns seat keys into strings. */
const overTheWire = (host: Host): Host => parseHostSnapshot(JSON.parse(JSON.stringify(host)))!;

describe('the host', () => {
  it('seats white on the first seat and black on the second, for the host and a guest alike', () => {
    expect(seatPlayers([3, 5])).toEqual({ 3: 'white', 5: 'black' });
    const host = newHost([3, 5]);
    expect(host.players).toEqual({ 3: 'white', 5: 'black' });
    expect(seatOf(host, 'black')).toBe(5);
    expect(currentSeat(host)).toBe(3); // white starts
  });

  it('refuses a seating that is not two seats', () => {
    expect(() => startHost({ seating: [0] })).toThrow(/exactly two seats/);
  });

  it('rolls authoritatively and plays a legal move from the seat on roll', () => {
    const rolled = play(newHost(), 0, { type: 'roll' });
    expect(rolled.state.phase).toBe('moving');
    const [move] = allowedOn(rolled, 0).moves;
    expect(refusalOf(rolled, 0, { type: 'move', from: move.from, to: move.to, die: move.die })).toBeNull();
  });

  it('returns a new host and leaves the one it was given as it was', () => {
    const host = newHost();
    const rolled = play(host, 0, { type: 'roll' });
    expect(rolled).not.toBe(host);
    expect(host.state.phase).toBe('rolling');
  });

  it('hands back the referee’s refusal as a value', () => {
    const host = newHost();
    expect(refusalOf(host, 1, { type: 'roll' })).toBe('notYourTurn');
    expect(refusalOf(play(host, 0, { type: 'roll' }), 0, { type: 'move', from: 99, to: 0, die: 1 })).toBe(
      'illegalMove',
    );
  });

  it('keeps seats to itself: a seat outside the game is its refusal, not the referee’s', () => {
    expect(refusalOf(newHost(), 7, { type: 'roll' })).toBe('unknownSeat');
  });

  it('handles a doubling cube offer and take', () => {
    const offered = play(newHost(), 0, { type: 'offerDouble' });
    expect(offered.state.phase).toBe('doubleOffered');
    // The offerer cannot answer their own double.
    expect(refusalOf(offered, 0, { type: 'respondDouble', accept: true })).toBe('notYourDoubleToAnswer');
    expect(play(offered, 1, { type: 'respondDouble', accept: true }).state.cube).toEqual({ value: 2, owner: 'black' });
  });

  it('starts the player on the server-chosen seat', () => {
    const host = startHost({ seating: [0, 1], startingSeatIndex: 1 });
    expect(host.state.turn).toBe('black');
    expect(currentSeat(host)).toBe(1);
  });

  it('falls back on the config, then white, when the server names no seat in the game', () => {
    expect(startHost({ seating: [0, 1], config: { startingPlayer: 'black' } }).state.turn).toBe('black');
    expect(startHost({ seating: [0, 1] }).state.turn).toBe('white');
    expect(startHost({ seating: [0, 1], startingSeatIndex: 7 }).state.turn).toBe('white');
  });

  it('cannot name the seat of a colour nobody plays', () => {
    const host = { ...newHost(), players: { 0: 'white' as const } };
    expect(() => seatOf(host, 'black')).toThrow(/no seat plays black/);
  });

  it('hands the turn to the other seat after a full turn (online exchange)', () => {
    let host = play(startHost({ seating: [0, 1], startingSeatIndex: 0 }), 0, { type: 'roll' }, createRng(3));
    let guard = 0;
    while (host.state.turn === 'white' && host.state.phase === 'moving' && guard++ < 10) {
      const [move] = allowedOn(host, 0).moves;
      host = play(host, 0, { type: 'move', from: move.from, to: move.to, die: move.die });
    }
    expect(host.state.turn).toBe('black');
    expect(currentSeat(host)).toBe(1);
    // The other seat (a guest) may now act; the seat that just played may not.
    expect(refusalOf(host, 1, { type: 'roll' })).toBeNull();
    expect(refusalOf(host, 0, { type: 'roll' })).toBe('notYourTurn');
  });

  it('is resumed from its snapshot by a successor, seats and all', () => {
    // A snapshot is relayed to whichever client takes over as host, and that
    // client knows nothing of the seating but what the snapshot says.
    const host = play(newHost([4, 9]), 4, { type: 'roll' });
    const successor = overTheWire(host);

    expect(successor.state).toEqual(host.state);
    expect(successor.players[4]).toBe('white');
    expect(successor.players[9]).toBe('black');
    expect(currentSeat(successor)).toBe(4);
    expect(allowedOn(successor, 4).moves).toEqual(allowedOn(host, 4).moves);
    expect(refusalOf(successor, 9, { type: 'roll' })).toBe('notYourTurn');
  });
});

describe('relayed state parsing', () => {
  it('accepts a state the host produced', () => {
    const host = play(newHost(), 0, { type: 'roll' }, () => 0.5);
    // Round-trips the wire exactly: JSON is what a guest actually receives.
    const onTheWire: unknown = JSON.parse(JSON.stringify(host.state));
    expect(parseGameState(onTheWire)).toEqual(host.state);
  });

  it('rejects payloads a guest could not draw', () => {
    const good = createInitialState('white');
    expect(parseGameState(good)).not.toBeNull();

    expect(parseGameState(null)).toBeNull();
    expect(parseGameState({})).toBeNull();
    expect(parseGameState('{"board":1}')).toBeNull();
    // A short board is the one that used to reach the renderer and blank the page.
    expect(parseGameState({ ...good, board: { ...good.board, points: [1, 2, 3] } })).toBeNull();
    expect(parseGameState({ ...good, turn: 'green' })).toBeNull();
    expect(parseGameState({ ...good, phase: 'sleeping' })).toBeNull();
    expect(parseGameState({ ...good, roll: [7, 1] })).toBeNull();
    expect(parseGameState({ ...good, remaining: [1, 1, 1, 1, 1] })).toBeNull();
  });
});

describe('snapshots that should not be resumed from', () => {
  const validState = () => JSON.parse(JSON.stringify(createInitialState('white'))) as unknown;

  it('refuses a seating that leaves a seat without a colour', () => {
    expect(parseHostSnapshot({ state: validState(), seating: [0, 1], players: {} })).toBeNull();
    expect(parseHostSnapshot({ state: validState(), seating: [0, 1], players: { 0: 'white' } })).toBeNull();
    // Both seats the same colour is a seating no game can be played from.
    expect(parseHostSnapshot({ state: validState(), seating: [0, 1], players: { 0: 'white', 1: 'white' } })).toBeNull();
  });
});

describe('taking a move back online', () => {
  it('undoes the last move for the seat on roll, and only for it', () => {
    const rolled = play(newHost(), 0, { type: 'roll' });
    expect(refusalOf(rolled, 0, { type: 'undo' })).toBe('nothingToUndo');

    const [move] = allowedOn(rolled, 0).moves;
    const moved = play(rolled, 0, { type: 'move', from: move.from, to: move.to, die: move.die });
    expect(refusalOf(moved, 1, { type: 'undo' })).toBe('nothingToUndo');

    expect(play(moved, 0, { type: 'undo' }).state).toEqual(rolled.state);
  });

  it('relays the log so a guest can offer undo, and survives a snapshot with it', () => {
    const rolled = play(newHost(), 0, { type: 'roll' });
    const [move] = allowedOn(rolled, 0).moves;
    const host = play(rolled, 0, { type: 'move', from: move.from, to: move.to, die: move.die });

    const wire = JSON.parse(JSON.stringify(host.state)) as unknown;
    expect(parseGameState(wire)?.played?.moves).toHaveLength(1);

    expect(play(overTheWire(host), 0, { type: 'undo' }).state.played?.moves).toEqual([]);
  });
});

describe('frames from an older build', () => {
  it('accepts a state serialized before `played` existed, and offers no undo from it', () => {
    const host = play(newHost(), 0, { type: 'roll' });
    const legacy = JSON.parse(JSON.stringify(host.state)) as Record<string, unknown>;
    delete legacy.played;

    const parsed = parseGameState(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed?.played).toBeNull();
  });

  it('accepts a state serialized before `noPlay` existed', () => {
    const legacy = JSON.parse(JSON.stringify(createInitialState('white'))) as Record<string, unknown>;
    delete legacy.noPlay;

    // A host on the previous release relaying to a guest on this one is ordinary:
    // updates are deferred while a game is in progress. Rejecting the key would
    // drop every frame that host sends and freeze the guest for the whole game.
    const parsed = parseGameState(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed?.noPlay).toBeNull();

    const snapshot = { state: legacy, seating: [0, 1], players: { 0: 'white', 1: 'black' } };
    expect(parseHostSnapshot(snapshot)?.state.noPlay).toBeNull();
  });
});
