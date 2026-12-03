import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClientMessage, RoomSession, RoomSummary, ServerMessage } from '@klbsjpolp/realtime-core';
import type { Action } from '@backgammon/core';
import type { Seat } from '@/seat';
import { useGameStats } from '@/useGameStats';
import { createOnlineRoom, joinOnlineRoom } from './api';
import {
  isHosting,
  openRoom,
  seatView,
  stepRoom,
  type Room,
  type RoomInput,
  type RoomNote,
  type RoomStatus,
} from './room';

const PING_INTERVAL_MS = 25_000;

export type OnlineStatus = 'idle' | RoomStatus;

/**
 * An online room from this device: the lobby, and — once the game has started
 * and this seat has a colour and a board — the seat itself. Whether this device
 * hosts is the room's own business; the seat plays the same either way.
 */
export interface OnlineGame {
  status: OnlineStatus;
  error: string | null;
  session: RoomSession | null;
  room: RoomSummary | null;
  /**
   * Null until there is both a board and a colour to play it as. Kept through a
   * dropped connection, with nothing allowed, so the last board stays on screen.
   */
  seat: Seat | null;
  hostRoom: () => Promise<void>;
  joinRoom: (code: string) => Promise<void>;
  setReady: (playerName?: string) => void;
  start: () => void;
  leave: () => void;
}

/**
 * Where a room's notes go: the console, never the screen — each is something
 * the player could do nothing about. They are written down at all because the
 * ones that keep happening are two releases disagreeing about the wire or the
 * rules, which is the kind of failure nobody notices from the board alone.
 */
const writeNote = (note: RoomNote) => {
  switch (note.kind) {
    case 'droppedAction':
      return console.warn('Dropped a relayed action that could not be parsed', note.payload);
    case 'droppedView':
      return console.warn('Dropped a relayed view that could not be parsed', note.payload);
    case 'refused':
      return console.warn(`The host refused seat ${note.seat}'s ${note.action.type}: ${note.refusal}`, note.action);
    case 'relayRejected':
      return console.warn('The relay refused an action', note.code, note.reason);
  }
};

/** Before there is a room: nothing yet, the request for one, or why it failed. */
interface Entry {
  status: 'idle' | 'connecting' | 'error';
  error: string | null;
}

const IDLE: Entry = { status: 'idle', error: null };

/**
 * The socket around a {@link Room}: it turns what the socket does into the
 * room's inputs, and sends the frames each step returns. Everything the room
 * decides — what a frame means, what goes out because of it — is `room.ts`'s.
 *
 * The room lives in a ref and is stepped once per input, outside React's
 * updaters, because a step sends frames: an updater may run twice, and a host
 * would broadcast every move twice. The state beside it is only so the page
 * renders what the ref holds.
 */
export const useOnlineGame = (): OnlineGame => {
  const [entry, setEntry] = useState<Entry>(IDLE);
  const [room, setRoom] = useState<Room | null>(null);

  const roomRef = useRef<Room | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pingRef = useRef<number | null>(null);

  const send = useCallback((frame: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  }, []);

  const apply = useCallback(
    (input: RoomInput) => {
      const current = roomRef.current;
      if (!current) return;
      const { room: next, frames, notes } = stepRoom(current, input);
      roomRef.current = next;
      setRoom(next);
      frames.forEach(send);
      notes.forEach(writeNote);
    },
    [send],
  );

  /**
   * Let go of the room and its socket. A socket that is let go of is forgotten
   * before it is closed, so its own `onclose` finds it is no longer the room's
   * and reports nothing — leaving is not losing the connection.
   */
  const drop = useCallback(() => {
    if (pingRef.current !== null) window.clearInterval(pingRef.current);
    pingRef.current = null;
    const ws = wsRef.current;
    wsRef.current = null;
    roomRef.current = null;
    ws?.close();
  }, []);

  const connect = useCallback(
    (session: RoomSession) => {
      drop();
      const ws = new WebSocket(session.wsUrl);
      wsRef.current = ws;
      roomRef.current = openRoom(session);
      setRoom(roomRef.current);
      const ours = () => wsRef.current === ws;

      ws.onopen = () => {
        if (!ours()) return;
        apply({ type: 'opened' });
        pingRef.current = window.setInterval(() => send({ type: 'ping' }), PING_INTERVAL_MS);
      };
      ws.onmessage = (event) => {
        if (!ours()) return;
        let message: ServerMessage;
        try {
          message = JSON.parse(event.data as string) as ServerMessage;
        } catch {
          // Only the parse is caught. The room never throws on what arrives —
          // it parses and notes — so a throw from a step is a bug of ours, and
          // this used to swallow those along with the garbage.
          console.warn('Dropped a frame that is not JSON', event.data);
          return;
        }
        apply({ type: 'server', message });
      };
      ws.onclose = () => {
        if (!ours()) return;
        if (pingRef.current !== null) window.clearInterval(pingRef.current);
        pingRef.current = null;
        apply({ type: 'closed' });
      };
      ws.onerror = () => {
        if (ours()) apply({ type: 'socketError' });
      };
    },
    [apply, drop, send],
  );

  const enterRoom = useCallback(
    async (factory: () => Promise<RoomSession>) => {
      setEntry({ status: 'connecting', error: null });
      try {
        connect(await factory());
      } catch (e) {
        setEntry({ status: 'error', error: e instanceof Error ? e.message : 'Le serveur est injoignable.' });
      }
    },
    [connect],
  );

  const hostRoom = useCallback(() => enterRoom(() => createOnlineRoom({ useDoublingCube: true })), [enterRoom]);
  const joinRoom = useCallback((code: string) => enterRoom(() => joinOnlineRoom(code)), [enterRoom]);

  const setReady = useCallback((playerName?: string) => apply({ type: 'ready', playerName }), [apply]);
  const start = useCallback(() => apply({ type: 'start' }), [apply]);
  const submit = useCallback((action: Action) => apply({ type: 'act', action }), [apply]);
  const leave = useCallback(() => {
    apply({ type: 'leave' });
    drop();
    setRoom(null);
    setEntry(IDLE);
  }, [apply, drop]);

  // Only the host reports: it is the one that ran the game, and a report per
  // seat would count every online game twice.
  useGameStats(room && isHosting(room) ? room.state : null, { mode: 'online', aiPlayer: null });

  const seat = useMemo<Seat | null>(() => {
    const view = room && seatView(room);
    return view ? { ...view, submit } : null;
  }, [room, submit]);

  useEffect(() => drop, [drop]);

  if (!room) return { ...entry, session: null, room: null, seat: null, hostRoom, joinRoom, setReady, start, leave };
  return {
    status: room.status,
    error: room.error,
    session: room.session,
    room: room.summary,
    seat,
    hostRoom,
    joinRoom,
    setReady,
    start,
    leave,
  };
};
