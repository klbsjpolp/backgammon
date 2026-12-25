import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameState } from '@backgammon/core';
import { clearSavedGame, readSavedGame, saveGame } from '@/lib/savedGame';

/**
 * Saves a game on this device on every change, and returns how to save the next
 * one ahead of the reload an update may make on the same tap.
 *
 * That early save is the one write that replaces a game the player cannot see.
 * Every other one saves the board on screen, but this one runs before the reload
 * that would show what it replaced — and the storage key is shared by every tab of
 * the profile. With two open in the same mode, the one behind can be showing a game
 * the other has since played on and closed; "Recommencer ?" there was confirmed
 * about the stale board, and writing the opening over the newer one threw away
 * progress nobody was asked about. So the new game is saved only over a game this
 * tab wrote, or read when it opened. Otherwise the reload is left to come back on
 * the other tab's game, which one more tap throws away if that is what was meant.
 *
 * Only the reload makes a difference. Without one, the new board is saved by the
 * effect like any other change and the last tab to play wins, as it always has.
 */
export const useSavedGame = (state: GameState, key: string): ((fresh: GameState) => void) => {
  // What this tab last wrote, or found when it opened — read once, on the first render.
  const [found] = useState(() => readSavedGame(key));
  const writtenRef = useRef(found);

  useEffect(() => {
    const raw = saveGame(state, key);
    // A refused write leaves this tab's previous one in place, so that is still
    // the game the next "Nouvelle partie" may replace.
    if (raw !== null) writtenRef.current = raw;
  }, [state, key]);

  return useCallback(
    (fresh: GameState) => {
      const stored = readSavedGame(key);
      if (stored !== null && stored !== writtenRef.current) return;
      const raw = saveGame(fresh, key);
      if (raw !== null) {
        writtenRef.current = raw;
        return;
      }
      // A full quota refuses the new game and keeps the old one, which the reload
      // would then bring back. Removing it often frees the room it took, and at
      // worst leaves nothing, which also comes back as a fresh board.
      clearSavedGame(key);
      writtenRef.current = null;
    },
    [key],
  );
};
