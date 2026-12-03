import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PROTOCOL_VERSION, type RoomSession, type RoomSummary, type ServerMessage } from '@klbsjpolp/realtime-core';
import {
  BackgammonHost,
  RefusedAction,
  backgammonActionSchema,
  backgammonGameConfigSchema,
  parseGameState,
  parseHostSnapshot,
} from '@backgammon/runtime';
import { allowedFor, type Action, type GameState, type Player } from '@backgammon/core';
import { NOTHING_ALLOWED, type Seat } from '@/seat';
import { useGameStats } from '@/useGameStats';
import { createOnlineRoom, joinOnlineRoom } from './api';

const PING_INTERVAL_MS = 25_000;

export type OnlineStatus = 'idle' | 'connecting' | 'lobby' | 'playing' | 'gameOver' | 'disconnected' | 'error';

/**
 * An online room from this device: the lobby, and — once the game has started
 * and this seat has a colour and a board — the seat itself. Whether this device
 * hosts is this hook's own business; the seat plays the same either way.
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
 * An action the host would not play, from its own seat or a guest's.
 *
 * Kept off the screen. A control is only lit when the referee allows its action
 * on the board this seat last saw, so a refusal means the board moved on in
 * between — a race the next broadcast repairs — or a bug; either way there is
 * nothing the player could do about it. The host's banner used to show the
 * refusal's message, which is English, for the race no player can win.
 *
 * Still written down, with the rule that was broken: a refusal that keeps
 * happening is a host and a guest disagreeing about the rules, and that is the
 * kind of failure nobody notices from the board alone.
 */
const reportRefusal = (whose: string, action: Action, e: unknown) => {
  if (e instanceof RefusedAction) console.warn(`The referee refused ${whose} ${action.type}: ${e.refusal}`, action);
  else console.error(`The host could not play ${whose} ${action.type}`, e);
};

export const useOnlineGame = (): OnlineGame => {
  const [status, setStatusState] = useState<OnlineStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<RoomSession | null>(null);
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [myPlayer, setMyPlayer] = useState<Player | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const hostRef = useRef<BackgammonHost | null>(null);
  const sessionRef = useRef<RoomSession | null>(null);
  const isHostRef = useRef(false);
  const seatingRef = useRef<number[]>([]);
  const statusRef = useRef<OnlineStatus>('idle');
  const pingRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef(false);

  const setStatus = useCallback((next: OnlineStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const sendRaw = useCallback((message: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }, []);

  const sendRelay = useCallback(
    (kind: 'move' | 'event' | 'view', payload: unknown) => sendRaw({ type: 'relay', kind, payload }),
    [sendRaw],
  );

  // Host: push the authoritative state to guests and keep the server's turn
  // pointer in sync so the next mover is allowed to relay.
  const broadcastState = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = host.getState();
    sendRelay('view', state);
    sendRaw({ type: 'setTurn', currentSeatIndex: host.currentSeatIndex() });
    sendRaw({ type: 'snapshot', payload: host.snapshot() });
    if (state.phase === 'gameOver' && state.result) {
      const winnerSeat = state.result.winner === 'white' ? seatingRef.current[0] : seatingRef.current[1];
      sendRaw({ type: 'endGame', winnerSeatIndex: winnerSeat ?? null });
      setStatus('gameOver');
    }
    setGameState(state);
  }, [sendRaw, sendRelay, setStatus]);

  const sendAction = useCallback(
    (action: Action) => {
      if (isHostRef.current && hostRef.current && sessionRef.current) {
        try {
          hostRef.current.applyAction(sessionRef.current.seatIndex, action);
        } catch (e) {
          reportRefusal('our own', action, e);
          return;
        }
        broadcastState();
      } else {
        sendRelay('move', action);
      }
    },
    [broadcastState, sendRelay],
  );

  const handleMessage = useCallback(
    (msg: ServerMessage) => {
      switch (msg.type) {
        case 'presence': {
          setRoom(msg.room);
          if (statusRef.current === 'connecting') setStatus('lobby');
          return;
        }
        case 'gameStarted': {
          const seating = msg.activeSeatIndices;
          seatingRef.current = seating;
          const mySeat = sessionRef.current?.seatIndex ?? seating[0];
          setMyPlayer(seating.indexOf(mySeat) === 0 ? 'white' : 'black');
          if (isHostRef.current) {
            const parsed = backgammonGameConfigSchema.safeParse(msg.gameConfig);
            hostRef.current = new BackgammonHost({
              seating,
              startingSeatIndex: msg.currentSeatIndex,
              config: parsed.success ? parsed.data : undefined,
            });
            setStatus('playing');
            broadcastState();
          } else {
            setStatus('playing');
          }
          return;
        }
        case 'relayed': {
          if (msg.kind === 'move' && isHostRef.current && hostRef.current) {
            const parsed = backgammonActionSchema.safeParse(msg.payload);
            if (!parsed.success) {
              // A guest a release ahead of this host, sending an action this one
              // has never heard of: the same silent incompatibility as a view
              // that does not parse, from the other end of the wire.
              console.warn('Dropped a relayed action that could not be parsed', msg.payload);
              return;
            }
            try {
              hostRef.current.applyAction(msg.fromSeat, parsed.data);
              broadcastState();
            } catch (e) {
              reportRefusal(`seat ${msg.fromSeat}'s`, parsed.data, e);
            }
          } else if (msg.kind === 'view' && !isHostRef.current) {
            // Everything off the wire is untrusted, the host's own frames
            // included: an unparseable one used to reach the board as a
            // `GameState` and blank the page. Dropping it leaves the last good
            // board on screen, and the next broadcast repairs it.
            const state = parseGameState(msg.payload);
            if (!state) {
              // Unless it does not: a host whose frames systematically fail to
              // parse — an incompatibility rather than a corrupt packet — sends
              // nothing but bad frames, and the board simply stops moving. That
              // silence is the worst version of this failure, so it leaves a
              // trace even though the recovery is to wait.
              console.warn('Dropped a relayed view that could not be parsed', msg.payload);
              return;
            }
            setGameState(state);
            setStatus(state.phase === 'gameOver' ? 'gameOver' : 'playing');
          }
          return;
        }
        case 'snapshotRestore': {
          // Taking over as host after a disconnect: the snapshot decides what
          // the game *is* from here on, so a bad one is worth refusing outright
          // rather than resuming from a board nobody can play.
          if (isHostRef.current && hostRef.current && msg.payload) {
            const snapshot = parseHostSnapshot(msg.payload);
            if (!snapshot) {
              setError("L'état de la partie n'a pas pu être restauré.");
              return;
            }
            try {
              hostRef.current.restore(snapshot);
            } catch (e) {
              // The schema above already rejects every snapshot the host itself
              // would refuse, so nothing is expected to land here. It is guarded
              // anyway because the alternative is invisible: an uncaught throw
              // unwinds into `ws.onmessage`'s catch and is read as a malformed
              // frame, leaving a game that has silently stopped advancing. If
              // the two ever drift apart, this is what says so.
              setError(e instanceof Error ? e.message : "L'état de la partie n'a pas pu être restauré.");
              return;
            }
            broadcastState();
          }
          return;
        }
        case 'roomClosed': {
          setError('Le salon a été fermé.');
          setStatus('error');
          return;
        }
        case 'actionRejected': {
          // The relay's own refusal — its turn pointer, or a seat it does not
          // recognise — in the relay's own words, which are not this app's and
          // not French. Like the referee's, it is a sign of a bug or a race the
          // next broadcast repairs, not something the player can act on.
          console.warn('The relay refused an action', msg.code, msg.reason);
          return;
        }
        case 'turn':
          // The relayed view is the source of truth for guests; nothing to do.
          return;
      }
    },
    [broadcastState, setStatus],
  );

  const connect = useCallback(
    (s: RoomSession) => {
      intentionalCloseRef.current = false;
      const ws = new WebSocket(s.wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        sendRaw({
          type: 'auth',
          protocolVersion: PROTOCOL_VERSION,
          roomCode: s.roomCode,
          seatIndex: s.seatIndex,
          seatToken: s.seatToken,
        });
        pingRef.current = window.setInterval(() => sendRaw({ type: 'ping' }), PING_INTERVAL_MS);
      };
      ws.onmessage = (event) => {
        try {
          handleMessage(JSON.parse(event.data as string) as ServerMessage);
        } catch {
          // Ignore malformed frames.
        }
      };
      ws.onclose = () => {
        if (pingRef.current !== null) window.clearInterval(pingRef.current);
        pingRef.current = null;
        if (!intentionalCloseRef.current) {
          setError('Connexion perdue.');
          setStatus('disconnected');
        }
      };
      ws.onerror = () => setError('Erreur de connexion.');
    },
    [handleMessage, sendRaw, setStatus],
  );

  const enterRoom = useCallback(
    async (factory: () => Promise<RoomSession>) => {
      setError(null);
      setStatus('connecting');
      try {
        const s = await factory();
        sessionRef.current = s;
        isHostRef.current = s.seatIndex === s.hostSeatIndex;
        setSession(s);
        connect(s);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Le serveur est injoignable.');
        setStatus('error');
      }
    },
    [connect, setStatus],
  );

  const hostRoom = useCallback(() => enterRoom(() => createOnlineRoom({ useDoublingCube: true })), [enterRoom]);
  const joinRoom = useCallback((code: string) => enterRoom(() => joinOnlineRoom(code)), [enterRoom]);

  const setReady = useCallback((playerName?: string) => sendRaw({ type: 'setReady', playerName }), [sendRaw]);
  const start = useCallback(() => sendRaw({ type: 'startGame', clientVersion: PROTOCOL_VERSION }), [sendRaw]);
  const leave = useCallback(() => {
    intentionalCloseRef.current = true;
    sendRaw({ type: 'leaveLobby' });
    wsRef.current?.close();
    hostRef.current = null;
    setSession(null);
    sessionRef.current = null;
    setRoom(null);
    setGameState(null);
    setMyPlayer(null);
    setStatus('idle');
  }, [sendRaw, setStatus]);

  // Only the host reports: it is the one that ran the game, and a report per
  // seat would count every online game twice.
  const isHost = session !== null && session.seatIndex === session.hostSeatIndex;
  useGameStats(isHost ? gameState : null, { mode: 'online', aiPlayer: null });

  // What the referee would let our seat do, from the last board the host sent
  // — the same ruling the host makes when the action arrives, so a control is
  // lit exactly when the host would accept it.
  //
  // All of it waits for the connection, at once. An action sent while the
  // socket is down goes nowhere, and the cube and undo used to stay lit through
  // a drop because the check had been taught to the roll and the moves one at a
  // time, and never to them.
  const connected = status === 'playing';
  const allowed = useMemo(
    () => (connected && gameState && myPlayer ? allowedFor(gameState, myPlayer) : NOTHING_ALLOWED),
    [connected, gameState, myPlayer],
  );

  // A guest never applies anything itself — it relays the action and waits for
  // the host's board to come back.
  const seat = useMemo<Seat | null>(
    () => (gameState && myPlayer ? { state: gameState, you: myPlayer, allowed, submit: sendAction } : null),
    [gameState, myPlayer, allowed, sendAction],
  );

  // Tidy up the socket on unmount.
  useEffect(
    () => () => {
      intentionalCloseRef.current = true;
      if (pingRef.current !== null) window.clearInterval(pingRef.current);
      wsRef.current?.close();
    },
    [],
  );

  return { status, error, session, room, seat, hostRoom, joinRoom, setReady, start, leave };
};
