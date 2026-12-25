import { useCallback, useEffect, useMemo, useState } from 'react';
import { allowedFor, createInitialState, opponent, type Action, type GameState, type Player } from '@backgammon/core';
import type { Rng } from '@backgammon/core';
import { rule } from '@/lib/rule';
import { loadSavedGame, SHARED_GAME_STORAGE_KEY } from '@/lib/savedGame';
import { NOTHING_ALLOWED, type Seat } from '@/seat';
import type { LocalGame } from '@/useLocalGame';
import { useGameStats } from '@/useGameStats';
import { useSavedGame } from '@/useSavedGame';

/**
 * How long the controls rest when they pass from one player to the other.
 *
 * The buttons keep their places and change their meaning, and here the next
 * meaning is live at once: the slot that said "Doubler" says "Refuser", so the
 * second half of a double tap on it dropped the double and lost the game for
 * the other player. Longer than a double tap, shorter than handing over a phone.
 */
export const HANDOVER_MS = 500;

/** Who has something to do: the player on turn, or the one a double was offered to. */
const playerToAct = (state: GameState): Player =>
  state.phase === 'doubleOffered' && state.doubleOfferedBy ? opponent(state.doubleOfferedBy) : state.turn;

/**
 * A game between two people on this device. There is one seat, and it belongs to
 * whichever of them has something to do — see `Seat.shared` for what does not
 * change hands with it.
 */
export const useSharedGame = ({ rng = Math.random }: { rng?: Rng } = {}): LocalGame => {
  const [restored] = useState(() => loadSavedGame(SHARED_GAME_STORAGE_KEY));
  const [state, setState] = useState<GameState>(() => restored ?? createInitialState('white'));
  const saveNewGame = useSavedGame(state, SHARED_GAME_STORAGE_KEY);
  useGameStats(state, { mode: 'shared', aiPlayer: null });

  const you = playerToAct(state);
  // A game picked back up rests first too: it may have been left in the middle of
  // a handover, and a reload would otherwise have ended the rest early.
  const [settledOn, setSettledOn] = useState<Player | null>(restored ? null : you);
  useEffect(() => {
    if (settledOn === you) return;
    const t = setTimeout(() => setSettledOn(you), HANDOVER_MS);
    return () => clearTimeout(t);
  }, [settledOn, you]);

  // The rest between players is also what restarts auto-roll when two rolls in a
  // row cannot be played: without it "may roll" would go from true to true, and
  // the timer keyed on it would never be set again.
  const allowed = useMemo(
    () => (settledOn === you ? allowedFor(state, you) : NOTHING_ALLOWED),
    [state, you, settledOn],
  );
  const submit = useCallback((action: Action) => setState((s) => rule(s, you, action, rng)), [you, rng]);
  const seat = useMemo<Seat>(() => ({ state, you, allowed, submit, shared: true }), [state, you, allowed, submit]);

  // Saved at once, for the reload an update may be about to make — see `useLocalGame`.
  const newGame = useCallback(() => {
    const fresh = createInitialState('white');
    saveNewGame(fresh);
    setState(fresh);
  }, [saveNewGame]);

  return { seat, newGame };
};
