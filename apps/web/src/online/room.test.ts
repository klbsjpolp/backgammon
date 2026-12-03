import { describe, expect, it } from 'vitest';
import type { ClientMessage, RoomSession, RoomSummary, ServerMessage } from '@klbsjpolp/realtime-core';
import { applyRoll, createInitialState, createRng, playMove, type GameState } from '@backgammon/core';
import { NOTHING_ALLOWED } from '@/seat';
import { isHosting, openRoom, seatView, stepRoom, type Room, type RoomInput, type RoomNote } from './room';

const session = (seatIndex: number, hostSeatIndex = 0): RoomSession => ({
  expiresAt: '2099-01-01T00:00:00.000Z',
  hostSeatIndex,
  roomCode: 'ABCD',
  seatCapacity: 2,
  seatIndex,
  seatToken: `token-${seatIndex}`,
  wsUrl: 'wss://relay.test/ws',
});

const roomSummary = (): RoomSummary => ({
  connectedSeats: [0, 1],
  currentSeatIndex: null,
  disconnectedSeats: [],
  expiresAt: '2099-01-01T00:00:00.000Z',
  hostSeatIndex: 0,
  lobbySeats: [
    { seatIndex: 0, readyState: 'ready', displayName: 'Host' },
    { seatIndex: 1, readyState: 'ready', displayName: 'Guest' },
  ],
  roomCode: 'ABCD',
  seatCapacity: 2,
  status: 'WAITING',
  version: 1,
});

const server = (message: ServerMessage): RoomInput => ({ type: 'server', message });

const gameStarted = (currentSeatIndex = 0, activeSeatIndices = [0, 1]): RoomInput =>
  server({ type: 'gameStarted', activeSeatIndices, currentSeatIndex, gameConfig: { useDoublingCube: true } });

/** A frame from the host's view, relayed to a guest. */
const view = (payload: unknown): RoomInput => server({ type: 'relayed', fromSeat: 0, kind: 'view', payload });

/** An action relayed to the host from `fromSeat`. */
const relayedMove = (fromSeat: number, payload: unknown): RoomInput =>
  server({ type: 'relayed', fromSeat, kind: 'move', payload });

interface Run {
  room: Room;
  frames: ClientMessage[];
  notes: RoomNote[];
}

/** Step `room` through each input in turn, keeping every frame and note along the way. */
const run = (room: Room, ...inputs: RoomInput[]): Run =>
  inputs.reduce<Run>(
    (acc, input) => {
      const next = stepRoom(acc.room, input);
      return { room: next.room, frames: [...acc.frames, ...next.frames], notes: [...acc.notes, ...next.notes] };
    },
    { room, frames: [], notes: [] },
  );

/** A room on `seatIndex` that has reached the table, its socket open and its game started. */
const seated = (seatIndex: number, currentSeatIndex = 0, activeSeatIndices = [0, 1]): Room =>
  run(
    openRoom(session(seatIndex), createRng(7)),
    { type: 'opened' },
    server({ type: 'presence', room: roomSummary() }),
    gameStarted(currentSeatIndex, activeSeatIndices),
  ).room;

const ofType = <T extends ClientMessage['type']>(frames: ClientMessage[], type: T) =>
  frames.filter((f): f is Extract<ClientMessage, { type: T }> => f.type === type);

describe('a room', () => {
  it('authenticates when its socket opens, and reaches the lobby on the first presence', () => {
    const { room, frames } = run(
      openRoom(session(0)),
      { type: 'opened' },
      server({ type: 'presence', room: roomSummary() }),
    );

    expect(frames).toEqual([
      expect.objectContaining({ type: 'auth', roomCode: 'ABCD', seatIndex: 0, seatToken: 'token-0' }),
    ]);
    expect(room.status).toBe('lobby');
    expect(room.summary?.lobbySeats).toHaveLength(2);
  });

  it('says in the lobby only what the player asked for', () => {
    const { frames } = run(
      openRoom(session(0)),
      { type: 'ready', playerName: 'Ana' },
      { type: 'start' },
      { type: 'leave' },
    );
    expect(frames.map((f) => f.type)).toEqual(['setReady', 'startGame', 'leaveLobby']);
    expect(frames[0]).toMatchObject({ playerName: 'Ana' });
  });

  it('knows whether it hosts from the session alone', () => {
    expect(isHosting(openRoom(session(0)))).toBe(true);
    expect(isHosting(openRoom(session(1)))).toBe(false);
    expect(isHosting(openRoom(session(1, 1)))).toBe(true);
  });

  describe('on the host', () => {
    it('seats itself as white and broadcasts the opening board, turn and snapshot', () => {
      const { frames, room } = run(openRoom(session(0)), { type: 'opened' }, gameStarted());

      expect(room.you).toBe('white');
      expect(room.status).toBe('playing');
      expect(frames.map((f) => f.type)).toEqual(['auth', 'relay', 'setTurn', 'snapshot']);
      expect(ofType(frames, 'relay')[0]).toMatchObject({ kind: 'view', payload: { phase: 'rolling' } });
      // The server's turn pointer is kept in lockstep with the game.
      expect(ofType(frames, 'setTurn')[0].currentSeatIndex).toBe(0);
      expect(ofType(frames, 'snapshot')[0].payload).toEqual(room.host);
    });

    it('seats the colours by the server’s seating, not by which seat hosts', () => {
      const { room } = run(openRoom(session(0)), gameStarted(1, [1, 0]));
      expect(room.you).toBe('black');
      expect(room.state?.turn).toBe('white');
    });

    it('rolls its own dice and broadcasts the result', () => {
      const { room, frames } = run(seated(0), { type: 'act', action: { type: 'roll' } });

      expect(room.state?.phase).toBe('moving');
      expect(seatView(room)?.allowed.moves.length).toBeGreaterThan(0);
      expect(ofType(frames, 'relay')[0].payload).toBe(room.state);
      expect(ofType(frames, 'snapshot')[0].payload).toBe(room.host);
    });

    it('takes its own move back and broadcasts the rewound board', () => {
      const rolled = run(seated(0), { type: 'act', action: { type: 'roll' } }).room;
      const [move] = seatView(rolled)!.allowed.moves;
      const moved = run(rolled, { type: 'act', action: { type: 'move', from: move.from, to: move.to, die: move.die } });
      expect(seatView(moved.room)?.allowed.undo).toBe(true);

      const { room, frames } = run(moved.room, { type: 'act', action: { type: 'undo' } });
      expect(room.state).toEqual(rolled.state);
      expect(ofType(frames, 'relay')[0].payload).toEqual(rolled.state);
    });

    it('plays a guest’s relayed action and hands the relay its turn pointer', () => {
      const { room, frames } = run(seated(0, 1), relayedMove(1, { type: 'roll' }));

      expect(room.state).toMatchObject({ phase: 'moving', turn: 'black' });
      expect(ofType(frames, 'setTurn')[0].currentSeatIndex).toBe(1);
    });

    it('notes an action it will not play, with the rule it broke, and sends nothing for it', () => {
      const before = seated(0, 1);
      const { room, frames, notes } = run(
        before,
        // Seat 0 is not on roll; seat 7 is not in the game; the last is not an action at all.
        relayedMove(0, { type: 'roll' }),
        relayedMove(7, { type: 'roll' }),
        relayedMove(1, { type: 'nonsense' }),
      );

      expect(room).toBe(before);
      expect(frames).toEqual([]);
      expect(notes).toEqual([
        { kind: 'refused', seat: 0, action: { type: 'roll' }, refusal: 'notYourTurn' },
        { kind: 'refused', seat: 7, action: { type: 'roll' }, refusal: 'unknownSeat' },
        { kind: 'droppedAction', payload: { type: 'nonsense' } },
      ]);
      expect(room.error).toBeNull();
    });

    it('notes its own action refused on a board that moved on, rather than telling the player', () => {
      // Two presses before a render: the second was allowed on the board the
      // button was lit from, and refused on the one the first press left.
      const { room, notes } = run(
        seated(0),
        { type: 'act', action: { type: 'offerDouble' } },
        { type: 'act', action: { type: 'offerDouble' } },
      );

      expect(room.state?.phase).toBe('doubleOffered');
      expect(room.error).toBeNull();
      expect(notes).toEqual([{ kind: 'refused', seat: 0, action: { type: 'offerDouble' }, refusal: 'cannotDouble' }]);
    });

    it('takes a double the guest offered', () => {
      const { room } = run(seated(0, 1), relayedMove(1, { type: 'offerDouble' }));
      expect(seatView(room)?.allowed.respond).toBe(true);

      const taken = run(room, { type: 'act', action: { type: 'respondDouble', accept: true } }).room;
      expect(taken.state?.cube).toEqual({ value: 2, owner: 'white' });
    });

    it('reports the end of the game with the winner’s seat, wherever the winner sits', () => {
      // Seat 1 plays white here: it doubles, and the host on seat 0 drops.
      const { room, frames } = run(seated(0, 1, [1, 0]), relayedMove(1, { type: 'offerDouble' }), {
        type: 'act',
        action: { type: 'respondDouble', accept: false },
      });

      expect(room.status).toBe('gameOver');
      expect(room.state?.result?.winner).toBe('white');
      expect(ofType(frames, 'endGame')).toEqual([{ type: 'endGame', winnerSeatIndex: 1 }]);
    });

    it('resumes from its own snapshot', () => {
      const rolled = run(seated(0), { type: 'act', action: { type: 'roll' } });
      const snapshot = JSON.parse(JSON.stringify(ofType(rolled.frames, 'snapshot')[0].payload)) as unknown;

      const { room, frames } = run(seated(0), server({ type: 'snapshotRestore', payload: snapshot }));

      expect(room.state).toEqual(rolled.room.state);
      expect(room.host).toEqual(rolled.room.host);
      // Everyone hears the game it resumed, the relay included.
      expect(frames.map((f) => f.type)).toEqual(['relay', 'setTurn', 'snapshot']);
    });

    it('refuses a snapshot it could not play from, and stays the host it was', () => {
      const before = seated(0);
      const { room, frames } = run(
        before,
        server({ type: 'snapshotRestore', payload: { seating: [0, 1], state: { board: null } } }),
        // Seat 1 without a colour: it used to parse, then throw while restoring,
        // into a catch that read it as a malformed frame and said nothing.
        server({ type: 'snapshotRestore', payload: { state: before.state, seating: [0, 1], players: { 0: 'white' } } }),
      );

      expect(frames).toEqual([]);
      expect(room.host).toBe(before.host);
      expect(room.error).toMatch(/n'a pas pu être restauré/i);
      expect(run(room, { type: 'act', action: { type: 'roll' } }).room.state?.phase).toBe('moving');
    });
  });

  describe('on a guest', () => {
    const moving = applyRoll(createInitialState('black'), [3, 1]);

    it('plays black and waits for the host’s board rather than building one', () => {
      const { room, frames } = run(
        openRoom(session(1)),
        { type: 'opened' },
        server({ type: 'presence', room: roomSummary() }),
        gameStarted(1),
      );

      expect(room.you).toBe('black');
      expect(room.status).toBe('playing');
      // A colour with no board to play it on is not a seat yet.
      expect(seatView(room)).toBeNull();
      // Authoritative over nothing: the only frame it sent was its own auth.
      expect(frames.map((f) => f.type)).toEqual(['auth']);
    });

    it('shows the host’s board, and relays its actions instead of playing them', () => {
      const shown = run(seated(1, 1), view(moving)).room;
      expect(shown.state).toEqual(moving);
      expect(seatView(shown)?.allowed.moves.length).toBeGreaterThan(0);

      const action = { type: 'move', from: 16, to: 19, die: 3 } as const;
      const { room, frames } = run(shown, { type: 'act', action });
      expect(frames).toEqual([{ type: 'relay', kind: 'move', payload: action }]);
      expect(room).toBe(shown);
    });

    it('may take a move back only when the host’s board says there is one', () => {
      const moved = playMove(moving, { from: 16, to: 19, die: 3, hit: false });
      // A host from before undo existed sends no log, and so is never asked for
      // an action it would not understand.
      expect(seatView(run(seated(1, 1), view({ ...moved, played: undefined })).room)?.allowed.undo).toBe(false);
      expect(seatView(run(seated(1, 1), view(moved)).room)?.allowed.undo).toBe(true);
    });

    it('keeps the last good board when a relayed view is not one', () => {
      const shown = run(seated(1, 1), view(moving)).room;
      const bad = [null, { phase: 'moving' }, { ...moving, board: { ...moving.board, points: [1, 2] } }];

      // Each of these used to be rendered as a GameState, which took the page
      // down rather than the frame.
      const { room, notes } = run(shown, ...bad.map(view));

      expect(room).toBe(shown);
      expect(notes).toEqual(bad.map((payload) => ({ kind: 'droppedView', payload })));
    });

    it('shows a board from a host running an older build', () => {
      const legacy = JSON.parse(JSON.stringify(moving)) as Record<string, unknown>;
      delete legacy.noPlay; // what every build before `noPlay` serializes

      // Requiring the key would reject every frame that host sends and leave the
      // guest's board frozen for the rest of the game, with nothing said.
      const { room } = run(seated(1, 1), view(legacy));
      expect(room.state?.phase).toBe('moving');
      expect(room.state?.noPlay).toBeNull();
    });

    it('ends on the host’s game-over board', () => {
      const finished: GameState = {
        ...createInitialState('black'),
        phase: 'gameOver',
        result: { winner: 'black', kind: 'single', points: 1, cubeValue: 1 },
      };
      expect(run(seated(1, 1), view(finished)).room.status).toBe('gameOver');
    });

    it('ignores a snapshot, which only a host can resume from', () => {
      const shown = run(seated(1, 1), view(moving)).room;
      const { room, frames } = run(shown, server({ type: 'snapshotRestore', payload: { state: moving } }));
      expect(room).toBe(shown);
      expect(frames).toEqual([]);
    });
  });

  it('lets frames that are not its to act on go by', () => {
    const moving = applyRoll(createInitialState('white'), [3, 1]);
    const host = seated(0);
    const guest = run(seated(1), view(createInitialState('white'))).room;
    const passing: [Room, RoomInput][] = [
      // A host is never sent a view, nor a guest an action: the relay echoing
      // one back is not an instruction.
      [host, view(moving)],
      [guest, relayedMove(0, { type: 'roll' })],
      [host, server({ type: 'relayed', fromSeat: 1, kind: 'event', payload: null })],
      // The relay's own turn pointer follows the host's board, never leads it.
      [host, server({ type: 'turn', currentSeatIndex: 1 })],
      [guest, server({ type: 'turn', currentSeatIndex: 1 })],
      // What the relay sends a host that reconnects before it ever stored a snapshot.
      [host, server({ type: 'snapshotRestore', payload: null })],
    ];

    for (const [room, input] of passing) expect(stepRoom(room, input)).toEqual({ room, frames: [], notes: [] });
  });

  it('follows the seats through a game without leaving it', () => {
    const summary = { ...roomSummary(), connectedSeats: [0] };
    const { room } = run(seated(0), server({ type: 'presence', room: summary }));
    expect(room.status).toBe('playing');
    expect(room.summary).toBe(summary);
  });

  it('gives no colour to a seat the server left out of the game', () => {
    const { room, frames } = run(openRoom(session(2)), gameStarted(0));
    expect(room.you).toBeNull();
    expect(seatView(run(room, view(createInitialState('white'))).room)).toBeNull();
    expect(frames).toEqual([]);
  });

  it('starts a game whose config it cannot read, on the defaults', () => {
    const { room } = run(
      openRoom(session(0)),
      server({ type: 'gameStarted', activeSeatIndices: [0, 1], currentSeatIndex: 0, gameConfig: 'cube please' }),
    );
    expect(room.status).toBe('playing');
    expect(room.state?.cube).toEqual({ value: 1, owner: null });
  });

  it('keeps the board through a dropped connection, with nothing allowed on it', () => {
    const before = seated(0);
    // White on roll with the cube in the middle: a roll and a double are both on.
    expect(seatView(before)?.allowed).toMatchObject({ roll: true, double: true });

    const { room } = run(before, { type: 'closed' });

    expect(room.status).toBe('disconnected');
    expect(room.error).toMatch(/perdue/i);
    expect(seatView(room)).toEqual({ state: before.state, you: 'white', allowed: NOTHING_ALLOWED });
  });

  it('says why a socket errored without closing', () => {
    // `onerror` fires on its own when the handshake is refused — a proxy, a
    // captive portal — and `onclose` may never follow, so this is the only
    // thing that ever says why the room went quiet.
    expect(run(seated(0), { type: 'socketError' }).room.error).toBe('Erreur de connexion.');
  });

  it('reports a closed room, and keeps the relay’s own words about a rejected action off the screen', () => {
    const rejected = run(seated(0), server({ type: 'actionRejected', code: 'not_your_turn', reason: 'not your turn' }));
    expect(rejected.room.error).toBeNull();
    expect(rejected.notes).toEqual([{ kind: 'relayRejected', code: 'not_your_turn', reason: 'not your turn' }]);

    const closed = run(rejected.room, server({ type: 'roomClosed', roomCode: 'ABCD', status: 'FINISHED' }));
    expect(closed.room.status).toBe('error');
    expect(closed.room.error).toBe('Le salon a été fermé.');
  });
});
