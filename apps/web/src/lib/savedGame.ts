import type { GameState } from '@backgammon/core';
import { parseGameState } from '@backgammon/runtime';

/** localStorage: the game against the AI, as of its last change. */
export const SAVED_GAME_STORAGE_KEY = 'backgammon:local-game';
/** localStorage: the game between two people on this device. Its own key, so neither game costs the other. */
export const SHARED_GAME_STORAGE_KEY = 'backgammon:shared-game';

/**
 * The game the last visit left behind, or null for a fresh one.
 *
 * Parsed with the same schema the guest uses on the wire rather than cast: what
 * is in storage was written by whichever release was running then, and an update
 * lands on reload — so a saved game is a frame from an older version exactly as
 * often as a relayed one is, and has to be read with the same suspicion. One
 * that does not parse is a game lost, not a board corrupted, and is said so.
 */
export const loadSavedGame = (key: string = SAVED_GAME_STORAGE_KEY): GameState | null => {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = undefined;
  }
  const state = parseGameState(payload);
  if (!state) console.warn('Saved game could not be restored; starting a new one');
  return state;
};

/** What is stored under `key` right now, verbatim; null when nothing is, or storage cannot be read. */
export const readSavedGame = (key: string = SAVED_GAME_STORAGE_KEY): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** Saves `state`, and returns what was written — null when storage refused it. */
export const saveGame = (state: GameState, key: string = SAVED_GAME_STORAGE_KEY): string | null => {
  const raw = JSON.stringify(state);
  try {
    localStorage.setItem(key, raw);
    return raw;
  } catch {
    // Private mode or a full quota: the game still plays, it just will not
    // survive a reload — which is how every game behaved before this existed.
    return null;
  }
};

/** Forgets the saved game, so the next visit starts a fresh one. */
export const clearSavedGame = (key: string = SAVED_GAME_STORAGE_KEY) => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage unavailable: then nothing was saved either.
  }
};
