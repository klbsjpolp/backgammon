import { describe, expect, it } from 'vitest';
import { allowedFor, createInitialState, createRng } from '@backgammon/core';
import { BackgammonHost, RefusedAction, parseGameState, parseHostSnapshot } from '../src/index.js';

const newHost = (seating = [0, 1], seed = 7) =>
  new BackgammonHost({ seating, config: { startingPlayer: 'white' }, rng: createRng(seed) });

/** What the referee allows the player on `seat`, on the host's current board — what that seat's guest would read. */
const allowedOn = (host: BackgammonHost, seat: number) => allowedFor(host.getState(), host.playerForSeat(seat)!);

describe('BackgammonHost', () => {
  it('maps seats to colors in seating order', () => {
    const host = newHost([3, 5]);
    expect(host.playerForSeat(3)).toBe('white');
    expect(host.playerForSeat(5)).toBe('black');
    expect(host.currentSeatIndex()).toBe(3); // white starts
  });

  it('rolls authoritatively and accepts a legal move from the seat on roll', () => {
    const host = newHost();
    host.applyAction(0, { type: 'roll' });
    expect(host.getState().phase).toBe('moving');
    const { moves } = allowedOn(host, 0);
    expect(moves.length).toBeGreaterThan(0);

    const move = moves[0];
    expect(() => host.applyAction(0, { type: 'move', from: move.from, to: move.to, die: move.die })).not.toThrow();
  });

  it('rejects actions from the seat not on roll', () => {
    const host = newHost();
    expect(() => host.applyAction(1, { type: 'roll' })).toThrow(/not your turn/);
  });

  it('throws the referee’s refusal along with its message, and keeps seats to itself', () => {
    const host = newHost();
    const refusal = (() => {
      try {
        host.applyAction(1, { type: 'roll' });
      } catch (e) {
        return e;
      }
    })();
    expect(refusal).toBeInstanceOf(RefusedAction);
    expect(refusal).toMatchObject({ refusal: 'notYourTurn', message: 'not your turn' });
    // Not a refusal: the referee rules on players, and a seat outside the room is not one.
    expect(() => host.applyAction(7, { type: 'roll' })).toThrow(/unknown seat 7/);
    expect(() => host.applyAction(7, { type: 'roll' })).not.toThrow(RefusedAction);
  });

  it('rejects an illegal move', () => {
    const host = newHost();
    host.applyAction(0, { type: 'roll' });
    expect(() => host.applyAction(0, { type: 'move', from: 99, to: 0, die: 1 })).toThrow(/illegal move/);
  });

  it('handles a doubling cube offer and take', () => {
    const host = newHost();
    host.applyAction(0, { type: 'offerDouble' });
    expect(host.getState().phase).toBe('doubleOffered');
    // The offerer cannot answer their own double.
    expect(() => host.applyAction(0, { type: 'respondDouble', accept: true })).toThrow(/not your double/);
    host.applyAction(1, { type: 'respondDouble', accept: true });
    expect(host.getState().cube).toEqual({ value: 2, owner: 'black' });
  });

  it('starts the player on the server-chosen seat', () => {
    const host = new BackgammonHost({ seating: [0, 1], startingSeatIndex: 1, rng: createRng(2) });
    expect(host.getState().turn).toBe('black');
    expect(host.currentSeatIndex()).toBe(1);
  });

  it('hands the turn to the other seat after a full turn (online exchange)', () => {
    const host = new BackgammonHost({ seating: [0, 1], startingSeatIndex: 0, rng: createRng(3) });
    host.applyAction(0, { type: 'roll' });
    let guard = 0;
    while (host.getState().turn === 'white' && host.getState().phase === 'moving' && guard++ < 10) {
      const move = allowedOn(host, 0).moves[0];
      host.applyAction(0, { type: 'move', from: move.from, to: move.to, die: move.die });
    }
    expect(host.getState().turn).toBe('black');
    expect(host.currentSeatIndex()).toBe(1);
    // The other seat (a guest) may now act; the seat that just played may not.
    expect(() => host.applyAction(1, { type: 'roll' })).not.toThrow();
    expect(() => host.applyAction(0, { type: 'roll' })).toThrow(/not your turn/);
  });

  it('round-trips through a snapshot', () => {
    const host = newHost();
    host.applyAction(0, { type: 'roll' });
    const snap = host.snapshot();

    const restored = new BackgammonHost({ seating: [0, 1], rng: createRng(1) });
    restored.restore(snap);
    expect(restored.getState()).toEqual(host.getState());
    expect(allowedOn(restored, 0).moves).toEqual(allowedOn(host, 0).moves);
  });

  it('restores the seating from the snapshot, not the instance it is restored into', () => {
    // A snapshot is relayed to whichever client takes over as host, and that
    // client may have built its own host with different seats.
    const host = newHost([4, 9]);
    const snap = host.snapshot();

    const takeover = new BackgammonHost({ seating: [0, 1], rng: createRng(1) });
    takeover.restore(snap);

    expect(takeover.playerForSeat(4)).toBe('white');
    expect(takeover.playerForSeat(9)).toBe('black');
    expect(takeover.playerForSeat(0)).toBeUndefined();
    expect(takeover.currentSeatIndex()).toBe(4);
    expect(() => takeover.applyAction(9, { type: 'roll' })).toThrow(/not your turn/);
  });

  it('survives a snapshot that has been through JSON (string seat keys)', () => {
    const host = newHost([2, 6]);
    host.applyAction(2, { type: 'roll' });
    const snap = JSON.parse(JSON.stringify(host.snapshot())) as ReturnType<BackgammonHost['snapshot']>;

    const takeover = new BackgammonHost({ seating: [0, 1], rng: createRng(1) });
    takeover.restore(snap);
    expect(takeover.playerForSeat(2)).toBe('white');
    expect(allowedOn(takeover, 2).moves).toEqual(allowedOn(host, 2).moves);
  });

  it('rejects a malformed snapshot', () => {
    const host = newHost();
    const snap = host.snapshot();
    expect(() => host.restore({ ...snap, seating: [0] })).toThrow(/exactly two seats/);
    expect(() => host.restore({ ...snap, players: { 0: 'white' } })).toThrow(/no color assigned/);
    expect(() => host.restore({ ...snap, players: { 0: 'white', 1: 'white' } })).toThrow(/both colors/);
  });
});

describe('relayed state parsing', () => {
  it('accepts a state the host produced', () => {
    const host = new BackgammonHost({ seating: [0, 1], rng: () => 0.5 });
    host.applyAction(0, { type: 'roll' });
    // Round-trips the wire exactly: JSON is what a guest actually receives.
    const onTheWire: unknown = JSON.parse(JSON.stringify(host.getState()));
    expect(parseGameState(onTheWire)).toEqual(host.getState());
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

  it('leaves the host as it was when a restore is rejected', () => {
    const host = newHost([0, 1]);
    host.applyAction(0, { type: 'roll' });
    const before = host.getState();

    // `setSeating` used to clear the live maps before validating, so a failed
    // restore left the host with no colours and every later action throwing.
    expect(() => host.restore({ state: before, seating: [0, 1], players: {} })).toThrow(/no color assigned/);

    expect(host.playerForSeat(0)).toBe('white');
    expect(host.playerForSeat(1)).toBe('black');
    expect(host.getState()).toEqual(before);
    expect(() => host.applyAction(0, { type: 'move', from: 23, to: 22, die: 1 })).not.toThrow(/unknown seat/);
  });
});

describe('taking a move back online', () => {
  it('undoes the last move for the seat on roll, and only for it', () => {
    const host = newHost();
    host.applyAction(0, { type: 'roll' });
    const rolled = host.getState();
    expect(() => host.applyAction(0, { type: 'undo' })).toThrow(/nothing to undo/);

    const move = allowedOn(host, 0).moves[0];
    host.applyAction(0, { type: 'move', from: move.from, to: move.to, die: move.die });
    expect(() => host.applyAction(1, { type: 'undo' })).toThrow(/not your turn|nothing to undo/);

    host.applyAction(0, { type: 'undo' });
    expect(host.getState()).toEqual(rolled);
  });

  it('relays the log so a guest can offer undo, and survives a snapshot with it', () => {
    const host = newHost();
    host.applyAction(0, { type: 'roll' });
    const move = allowedOn(host, 0).moves[0];
    host.applyAction(0, { type: 'move', from: move.from, to: move.to, die: move.die });

    const wire = JSON.parse(JSON.stringify(host.getState())) as unknown;
    expect(parseGameState(wire)?.played?.moves).toHaveLength(1);

    const successor = newHost();
    successor.restore(parseHostSnapshot(JSON.parse(JSON.stringify(host.snapshot())))!);
    successor.applyAction(0, { type: 'undo' });
    expect(successor.getState().played?.moves).toEqual([]);
  });
});

describe('frames from an older build', () => {
  it('accepts a state serialized before `played` existed, and offers no undo from it', () => {
    const host = newHost();
    host.applyAction(0, { type: 'roll' });
    const legacy = JSON.parse(JSON.stringify(host.getState())) as Record<string, unknown>;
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
