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
import { allowedFor, type Action, type Allowed, type GameState, type Player } from '@backgammon/core';
import { pendingNoPlay } from '@/lib/noPlay';
import { useAutoRoll } from '@/useAutoRoll';
import { useCheckerSelection } from '@/useCheckerSelection';
import { useGameStats } from '@/useGameStats';
import { createOnlineRoom, joinOnlineRoom } from './api';

const PING_INTERVAL_MS = 25_000;

export type OnlineStatus = 'idle' | 'connecting' | 'lobby' | 'playing' | 'gameOver' | 'disconnected' | 'error';

export interface OnlineGame {
  status: OnlineStatus;
  error: string | null;
  session: RoomSession | null;
  room: RoomSummary | null;
  myPlayer: Player | null;
  // Board controller surface (mirrors the local game).
  state: GameState | null;
  selectableFroms: number[];
  selectedFrom: number | null;
  targets: number[];
  // Lobby actions.
  hostRoom: () => Promise<void>;
  joinRoom: (code: string) => Promise<void>;
  setReady: (playerName?: string) => void;
  start: () => void;
  leave: () => void;
  // Game actions.
  autoRoll: boolean;
  setAutoRoll: (value: boolean) => void;
  /** What our seat may do right now, as the referee rules it — every control reads this and nothing else. */
  allowed: Allowed;
  rollDice: () => void;
  undo: () => void;
  clickPoint: (index: number) => void;
  playOnlyMove: (index: number) => void;
  targetsFrom: (from: number) => number[];
  selectFrom: (from: number | null) => void;
  moveChecker: (from: number, to: number) => void;
  clearSelection: () => void;
  double: () => void;
  respond: (accept: boolean) => void;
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

/** Before a game, or with no colour yet: nothing is anybody's to do. */
const NOTHING_ALLOWED: Allowed = { roll: false, double: false, undo: false, respond: false, moves: [] };

export const useOnlineGame = (): OnlineGame => {
  const [status, setStatusState] = useState<OnlineStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<RoomSession | null>(null);
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [myPlayer, setMyPlayer] = useState<Player | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [autoRoll, setAutoRoll] = useState(false);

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
  // Only the roll and the moves wait for the connection; a roll or a move sent
  // while it is down goes nowhere, and the selection would hold a checker that
  // cannot be put down.
  const ruled = useMemo(
    () => (gameState && myPlayer ? allowedFor(gameState, myPlayer) : NOTHING_ALLOWED),
    [gameState, myPlayer],
  );
  const connected = status === 'playing';
  const allowed = useMemo<Allowed>(
    () => ({ ...ruled, roll: connected && ruled.roll, moves: connected ? ruled.moves : [] }),
    [ruled, connected],
  );

  // The same selection the local game uses; only what playing a move *does*
  // differs. A guest never applies anything itself — it relays the move and waits
  // for the host's board to come back. An empty move list is what makes every
  // part of the selection inert when it is not our move.
  const selection = useCheckerSelection(allowed.moves, (move) =>
    sendAction({ type: 'move', from: move.from, to: move.to, die: move.die }),
  );

  // One definition of "on roll", for the button, the guard and auto-roll alike —
  // the button used to carry its own, which had already drifted from this one by
  // leaving out the status. Closing over the boolean rather than over the state
  // also keeps `rollDice` stable across the broadcasts that replace it without
  // changing whose turn it is.
  const mayRoll = allowed.roll;
  const rollDice = useCallback(() => {
    if (mayRoll) sendAction({ type: 'roll' });
  }, [mayRoll, sendAction]);

  // Held a beat longer when the opponent's roll went unplayed: it is drawn in
  // the cell this roll's dice are about to take — see `useAutoRoll`.
  useAutoRoll(autoRoll, mayRoll, rollDice, gameState ? pendingNoPlay(gameState) !== null : false);

  const { clearSelection } = selection;
  const mayUndo = allowed.undo;
  const undo = useCallback(() => {
    clearSelection();
    if (mayUndo) sendAction({ type: 'undo' });
  }, [clearSelection, mayUndo, sendAction]);

  const mayDouble = allowed.double;
  const double = useCallback(() => {
    if (mayDouble) sendAction({ type: 'offerDouble' });
  }, [mayDouble, sendAction]);

  const mayRespond = allowed.respond;
  const respond = useCallback(
    (accept: boolean) => {
      if (mayRespond) sendAction({ type: 'respondDouble', accept });
    },
    [mayRespond, sendAction],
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

  return {
    ...selection,
    status,
    error,
    session,
    room,
    myPlayer,
    state: gameState,
    hostRoom,
    joinRoom,
    setReady,
    start,
    leave,
    autoRoll,
    setAutoRoll,
    allowed,
    rollDice,
    undo,
    double,
    respond,
  };
};
