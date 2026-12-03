import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { RoomSession, ServerMessage } from '@klbsjpolp/realtime-core';
import { NOTHING_ALLOWED } from '@/seat';
import { useSeat } from '@/useSeat';
import { createOnlineRoom, joinOnlineRoom } from './api';
import { useOnlineGame } from './useOnlineGame';

vi.mock('./api', () => ({
  createOnlineRoom: vi.fn(),
  joinOnlineRoom: vi.fn(),
}));

const createRoomMock = vi.mocked(createOnlineRoom);
const joinRoomMock = vi.mocked(joinOnlineRoom);

/**
 * Stand-in for the browser WebSocket: records what the hook sends and lets the
 * test push server frames back at it. What a frame does to the room is
 * `room.test.ts`'s business; here it only matters that frames get through.
 */
class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = 0;
  closed = false;
  readonly sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close() {
    this.closed = true;
    this.readyState = 3;
  }

  /** Complete the handshake the way the real socket would. */
  open() {
    this.readyState = FakeWebSocket.OPEN;
    act(() => this.onopen?.());
  }

  emit(message: ServerMessage) {
    act(() => this.onmessage?.({ data: JSON.stringify(message) }));
  }

  /** Every frame of a given type, oldest first. */
  sentOfType(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
}

const socket = () => {
  const ws = FakeWebSocket.instances.at(-1);
  if (!ws) throw new Error('no socket was opened');
  return ws;
};

const session = (seatIndex: number): RoomSession => ({
  expiresAt: '2099-01-01T00:00:00.000Z',
  hostSeatIndex: 0,
  roomCode: 'ABCD',
  seatCapacity: 2,
  seatIndex,
  seatToken: `token-${seatIndex}`,
  wsUrl: 'wss://relay.test/ws',
});

const gameStarted: ServerMessage = {
  type: 'gameStarted',
  activeSeatIndices: [0, 1],
  currentSeatIndex: 0,
  gameConfig: { useDoublingCube: true },
};

/** Host a room and take it to the table, white on roll. */
const hostAndStart = async (hostRoom: () => Promise<void>) => {
  await act(async () => {
    await hostRoom();
  });
  socket().open();
  socket().emit(gameStarted);
};

describe('useOnlineGame', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    createRoomMock.mockResolvedValue(session(0));
    joinRoomMock.mockResolvedValue(session(1));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('starts idle with nothing connected', () => {
    const { result } = renderHook(() => useOnlineGame());
    expect(result.current).toMatchObject({ status: 'idle', error: null, session: null, room: null, seat: null });
  });

  it('surfaces a failure to reach the server', async () => {
    createRoomMock.mockRejectedValue(new Error("Le jeu en ligne n'est pas configuré."));
    const { result } = renderHook(() => useOnlineGame());

    await act(async () => {
      await result.current.hostRoom();
    });

    expect(result.current.status).toBe('error');
    expect(result.current.error).toMatch(/n'est pas configuré/);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('has something to say when what was thrown is not an Error', async () => {
    // `fetch` rejects with a DOMException on an aborted request, and a proxy can
    // throw a string; either way the banner cannot be left empty.
    createRoomMock.mockRejectedValue('boom');
    const { result } = renderHook(() => useOnlineGame());

    await act(async () => {
      await result.current.hostRoom();
    });

    expect(result.current.error).toBe('Le serveur est injoignable.');
  });

  it('opens the room’s socket, authenticates on open, and shows what the relay says', async () => {
    const { result } = renderHook(() => useOnlineGame());

    await act(async () => {
      await result.current.joinRoom('ABCD');
    });
    expect(joinRoomMock).toHaveBeenCalledWith('ABCD');
    expect(result.current.status).toBe('connecting');
    expect(result.current.session?.seatIndex).toBe(1);
    expect(socket().url).toBe('wss://relay.test/ws');

    socket().open();
    expect(socket().sentOfType('auth')).toEqual([expect.objectContaining({ seatIndex: 1, seatToken: 'token-1' })]);

    act(() => result.current.setReady('Ana'));
    expect(socket().sentOfType('setReady')).toEqual([{ type: 'setReady', playerName: 'Ana' }]);
  });

  it('plays the seat’s controls through the room and onto the wire', async () => {
    const { result } = renderHook(() => {
      const game = useOnlineGame();
      return { game, controls: useSeat(game.seat) };
    });
    await hostAndStart(result.current.game.hostRoom);

    expect(result.current.game.seat?.you).toBe('white');
    act(() => result.current.controls!.rollDice());

    expect(result.current.game.seat?.state.phase).toBe('moving');
    expect(socket().sentOfType('relay').at(-1)).toMatchObject({ kind: 'view', payload: { phase: 'moving' } });
  });

  it('broadcasts each move once under StrictMode', async () => {
    // The reason the room is stepped in a ref and not a reducer: StrictMode
    // runs reducers and updaters twice, and a step sends frames.
    const { result } = renderHook(() => useOnlineGame(), { reactStrictMode: true });
    await hostAndStart(result.current.hostRoom);
    const views = socket().sentOfType('relay').length;
    expect(views).toBe(1);

    act(() => result.current.seat!.submit({ type: 'roll' }));

    expect(socket().sentOfType('relay')).toHaveLength(views + 1);
    expect(socket().sentOfType('setTurn')).toHaveLength(2);
  });

  it('writes the room’s notes to the console, and nothing to the screen', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);

    socket().emit({ type: 'relayed', fromSeat: 1, kind: 'move', payload: { type: 'roll' } });
    socket().emit({ type: 'actionRejected', code: 'not_your_turn', reason: 'not your turn' });

    socket().emit({ type: 'relayed', fromSeat: 1, kind: 'move', payload: { type: 'nonsense' } });

    expect(warn).toHaveBeenCalledWith("The host refused seat 1's roll: notYourTurn", { type: 'roll' });
    expect(warn).toHaveBeenCalledWith('Dropped a relayed action that could not be parsed', { type: 'nonsense' });
    expect(warn).toHaveBeenCalledWith('The relay refused an action', 'not_your_turn', 'not your turn');
    expect(result.current.error).toBeNull();
    warn.mockRestore();
  });

  it('writes a guest’s dropped view to the console too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useOnlineGame());
    await act(async () => {
      await result.current.joinRoom('ABCD');
    });
    socket().open();
    socket().emit(gameStarted);

    socket().emit({ type: 'relayed', fromSeat: 0, kind: 'view', payload: { phase: 'moving' } });

    expect(warn).toHaveBeenCalledWith('Dropped a relayed view that could not be parsed', { phase: 'moving' });
    warn.mockRestore();
  });

  it('warns about a frame that is not JSON, and carries on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);

    act(() => socket().onmessage?.({ data: 'not json' }));

    expect(warn).toHaveBeenCalledWith('Dropped a frame that is not JSON', 'not json');
    expect(result.current.status).toBe('playing');
    warn.mockRestore();
  });

  it('reports a dropped connection, keeping the board with nothing allowed on it', async () => {
    const { result } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);

    act(() => socket().onclose?.());

    expect(result.current.status).toBe('disconnected');
    expect(result.current.error).toMatch(/perdue/i);
    expect(result.current.seat?.allowed).toEqual(NOTHING_ALLOWED);
  });

  it('reports a socket that errors without closing', async () => {
    const { result } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);

    act(() => socket().onerror?.());

    expect(result.current.error).toBe('Erreur de connexion.');
  });

  it('sends nothing before the socket opens or after the room is left', async () => {
    const { result } = renderHook(() => useOnlineGame());
    await act(async () => {
      await result.current.hostRoom();
    });
    const ws = socket();

    act(() => result.current.setReady('Ana'));
    act(() => ws.onclose?.());
    expect(ws.sent).toEqual([]);
    expect(result.current.status).toBe('disconnected');

    act(() => result.current.leave());
    act(() => result.current.start());
    expect(ws.sent).toEqual([]);
    expect(result.current.status).toBe('idle');
  });

  it('keeps the relay from timing the room out', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);

    act(() => void vi.advanceTimersByTime(25_000));
    expect(socket().sentOfType('ping')).toHaveLength(1);

    // A dead socket is not pinged into: the interval goes with it.
    act(() => socket().onclose?.());
    act(() => void vi.advanceTimersByTime(50_000));
    expect(socket().sentOfType('ping')).toHaveLength(1);
  });

  it('leaves without reporting the connection it closed as lost', async () => {
    const { result } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);
    const ws = socket();

    act(() => result.current.leave());
    act(() => ws.onclose?.());

    expect(ws.sentOfType('leaveLobby')).toHaveLength(1);
    expect(ws.closed).toBe(true);
    expect(result.current).toMatchObject({ status: 'idle', error: null, session: null, seat: null });
  });

  it('closes the socket when the page lets go of the room', async () => {
    const { result, unmount } = renderHook(() => useOnlineGame());
    await hostAndStart(result.current.hostRoom);

    unmount();

    expect(socket().closed).toBe(true);
  });

  describe('a second room', () => {
    it('lets go of the first room’s socket, which can no longer reach it', async () => {
      const { result } = renderHook(() => useOnlineGame());
      await hostAndStart(result.current.hostRoom);
      const first = socket();

      await act(async () => {
        await result.current.joinRoom('WXYZ');
      });

      expect(first.closed).toBe(true);
      // Whatever the old socket still has in flight lands nowhere.
      first.open();
      first.emit({ type: 'roomClosed', roomCode: 'ABCD', status: 'FINISHED' });
      act(() => first.onerror?.());
      act(() => first.onclose?.());
      expect(result.current).toMatchObject({ status: 'connecting', error: null, seat: null });
      expect(first.sentOfType('auth')).toHaveLength(1);
    });
  });
});
