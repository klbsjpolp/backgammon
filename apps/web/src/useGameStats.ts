import { useEffect, useState } from 'react';
import type { GameState, Player } from '@backgammon/core';
import { APP_VERSION } from '@/lib/appVersion';
import { reportGameCompleted } from '@/lib/gameAnalytics';
import { createGameStatsTracker, parseOpenRecording } from '@/lib/gameStats';
import type { GameStatsMode, GameStatsTracker, OpenRecording } from '@/lib/gameStats';

/** localStorage: the recording of the local game, saved alongside the game itself. */
export const GAME_STATS_STORAGE_KEY = 'backgammon:local-game-stats';
/** localStorage: the same, for the game between two people on this device. */
export const SHARED_GAME_STATS_STORAGE_KEY = 'backgammon:shared-game-stats';

/** Where each mode keeps its recording; null for the one that keeps nothing. */
const STORAGE_KEYS: Record<GameStatsMode, string | null> = {
  local: GAME_STATS_STORAGE_KEY,
  shared: SHARED_GAME_STATS_STORAGE_KEY,
  online: null,
};

const loadRecording = (key: string): OpenRecording | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : parseOpenRecording(JSON.parse(raw));
  } catch {
    return null;
  }
};

const saveRecording = (key: string, recording: OpenRecording | null) => {
  try {
    if (recording) localStorage.setItem(key, JSON.stringify(recording));
    else localStorage.removeItem(key);
  } catch {
    // Storage unavailable: the game is still reported if it ends in this page.
  }
};

/**
 * Saves `recording` only over itself: a checkpoint taken when nothing changed on the
 * board, as the page hides or the panel goes away.
 *
 * Those two write from memory, and the key is shared by every tab of the profile.
 * Another one may have finished the game since, reported it and dropped its
 * recording, while this tab still holds it open. Written back, it came up again on
 * the next mount beside that tab's finished board, and the same game was reported
 * twice — the other tab's result with this tab's times. A recording that is no
 * longer the stored one is not this tab's to keep.
 */
const refreshRecording = (key: string, recording: OpenRecording | null) => {
  if (recording && loadRecording(key)?.id === recording.id) saveRecording(key, recording);
};

interface UseGameStatsOptions {
  mode: GameStatsMode;
  /** The AI's colour in the local game; null when both players are people. */
  aiPlayer: Player | null;
}

/**
 * Reports each finished game once. Pass `state = null` wherever this client is
 * not the one to report: the online guest, since the host sees the same game and
 * one report per game is what makes the counts mean anything.
 *
 * A game on one device is restored on reload (see savedGame.ts), so its recording
 * is saved with it, on every change and when the page is hidden; otherwise the game
 * iOS evicts in the background is the one that never reports. The online host
 * has nothing to resume — a reload loses its seat — so it keeps nothing.
 */
export const useGameStats = (state: GameState | null, { mode, aiPlayer }: UseGameStatsOptions): void => {
  const storageKey = STORAGE_KEYS[mode];

  // Created once. A game completes inside `observe`, which only the effect below
  // calls — never a render or a state updater, which StrictMode runs twice — so the
  // report can go out there and then. It has to: the effect goes on to drop the
  // saved recording, and a report left for a later render was a game lost for good
  // if the page went away in between.
  const [tracker] = useState<GameStatsTracker>(() =>
    createGameStatsTracker({
      appVersion: APP_VERSION,
      mode,
      aiPlayer,
      onComplete: reportGameCompleted,
      restored: storageKey ? loadRecording(storageKey) : null,
    }),
  );

  useEffect(() => {
    if (!state) return;
    const now = Date.now();
    tracker.observe(state, now);
    if (storageKey) saveRecording(storageKey, tracker.checkpoint(now));
  }, [state, tracker, storageKey]);

  // A hidden tab in a game on one device is a game nobody is playing, so its time is
  // not counted. Online it says nothing: the opponent is still thinking.
  useEffect(() => {
    if (!storageKey) return;
    const hide = (hidden: boolean) => {
      const now = Date.now();
      tracker.setHidden(hidden, now);
      refreshRecording(storageKey, tracker.checkpoint(now));
    };
    const onVisibilityChange = () => hide(document.visibilityState === 'hidden');
    const onPageHide = () => hide(true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      // Switching modes takes the panel down without hiding the page, and the time
      // since the last move was then on nobody's record.
      refreshRecording(storageKey, tracker.checkpoint(Date.now()));
    };
  }, [storageKey, tracker]);
};
