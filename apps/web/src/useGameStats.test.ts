import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { createInitialState, offerDouble, respondDouble } from '@backgammon/core';
import type { GameState } from '@backgammon/core';
import { reportGameCompleted } from '@/lib/gameAnalytics';
import type { OpenRecording } from '@/lib/gameStats';
import { GAME_STATS_STORAGE_KEY, useGameStats } from '@/useGameStats';

vi.mock('@/lib/gameAnalytics', () => ({ reportGameCompleted: vi.fn() }));

const report = vi.mocked(reportGameCompleted);

const opening = createInitialState('white');
const offered = offerDouble(opening);
const dropped = respondDouble(offered, false);

describe('useGameStats', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => report.mockClear());

  it('reports a finished local game once', () => {
    const { rerender } = renderHook(({ state }) => useGameStats(state, { mode: 'local', aiPlayer: 'black' }), {
      initialProps: { state: opening as GameState },
    });
    rerender({ state: offered });
    rerender({ state: dropped });
    rerender({ state: dropped });

    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toMatchObject({ mode: 'local', endReason: 'doubleDropped', winner: 'white' });
    // Nothing is left to resume once the game has been reported.
    expect(localStorage.getItem(GAME_STATS_STORAGE_KEY)).toBeNull();
  });

  it('carries a local game across a remount', () => {
    const first = renderHook(({ state }) => useGameStats(state, { mode: 'local', aiPlayer: 'black' }), {
      initialProps: { state: opening as GameState },
    });
    first.rerender({ state: offered });
    expect(localStorage.getItem(GAME_STATS_STORAGE_KEY)).not.toBeNull();
    first.unmount();

    // The restored game is not the opening position, so only a restored recording can report it.
    renderHook(() => useGameStats(dropped, { mode: 'local', aiPlayer: 'black' }));
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('reports before it lets go of the saved recording', () => {
    let savedAtReport: string | null = null;
    report.mockImplementationOnce(() => {
      savedAtReport = localStorage.getItem(GAME_STATS_STORAGE_KEY);
    });
    const { rerender } = renderHook(({ state }) => useGameStats(state, { mode: 'local', aiPlayer: 'black' }), {
      initialProps: { state: opening as GameState },
    });
    rerender({ state: offered });
    rerender({ state: dropped });
    expect(savedAtReport).not.toBeNull();
  });

  it('counts the time spent thinking before the panel is taken down, and none after', () => {
    vi.useFakeTimers();
    try {
      const { unmount } = renderHook(() => useGameStats(opening, { mode: 'shared', aiPlayer: null }));
      vi.advanceTimersByTime(5000);
      unmount();
      vi.advanceTimersByTime(60_000);
      renderHook(() => useGameStats(dropped, { mode: 'shared', aiPlayer: null }));
      expect(report.mock.calls[0][0]).toMatchObject({ mode: 'shared', durationMs: 5000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the game another tab is recording when this one is hidden or taken down', () => {
    const { unmount, rerender } = renderHook(({ state }) => useGameStats(state, { mode: 'local', aiPlayer: 'black' }), {
      initialProps: { state: opening as GameState },
    });
    rerender({ state: offered });
    const ours = JSON.parse(localStorage.getItem(GAME_STATS_STORAGE_KEY) ?? 'null') as OpenRecording;
    const theirs = JSON.stringify({ ...ours, id: 'another-tab' });
    localStorage.setItem(GAME_STATS_STORAGE_KEY, theirs);

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    visibility.mockRestore();
    expect(localStorage.getItem(GAME_STATS_STORAGE_KEY)).toBe(theirs);
    unmount();
    expect(localStorage.getItem(GAME_STATS_STORAGE_KEY)).toBe(theirs);
  });

  it('reports a game once though a tab that saw it unfinished is taken down after', () => {
    // Tab A holds the game open; tab B (the second hook) plays it to the end from
    // the same recording and reports it.
    const a = renderHook(({ state }) => useGameStats(state, { mode: 'local', aiPlayer: 'black' }), {
      initialProps: { state: opening as GameState },
    });
    a.rerender({ state: offered });
    const b = renderHook(({ state }) => useGameStats(state, { mode: 'local', aiPlayer: 'black' }), {
      initialProps: { state: offered as GameState },
    });
    b.rerender({ state: dropped });
    expect(report).toHaveBeenCalledTimes(1);

    // A switches mode and back: it comes up on the finished board B saved.
    a.unmount();
    renderHook(() => useGameStats(dropped, { mode: 'local', aiPlayer: 'black' }));
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('reports nothing for a client handed no state (the online guest)', () => {
    renderHook(() => useGameStats(null, { mode: 'online', aiPlayer: null }));
    expect(report).not.toHaveBeenCalled();
  });

  it('keeps nothing in storage for an online game', () => {
    const { rerender } = renderHook(({ state }) => useGameStats(state, { mode: 'online', aiPlayer: null }), {
      initialProps: { state: opening as GameState },
    });
    rerender({ state: offered });
    expect(localStorage.getItem(GAME_STATS_STORAGE_KEY)).toBeNull();
    rerender({ state: dropped });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toMatchObject({ mode: 'online', winnerIsAI: false });
  });

  it('ignores a saved recording it cannot read', () => {
    localStorage.setItem(GAME_STATS_STORAGE_KEY, '{not json');
    renderHook(() => useGameStats(dropped, { mode: 'local', aiPlayer: 'black' }));
    expect(report).not.toHaveBeenCalled();
  });

  it('saves the recording when the page is hidden or left', () => {
    vi.useFakeTimers();
    try {
      renderHook(() => useGameStats(opening, { mode: 'local', aiPlayer: 'black' }));
      const playTime = () =>
        (JSON.parse(localStorage.getItem(GAME_STATS_STORAGE_KEY) ?? 'null') as OpenRecording).players.white.playTimeMs;
      expect(playTime()).toBe(0);

      vi.advanceTimersByTime(3000);
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(playTime()).toBe(3000);
      visibility.mockRestore();

      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(2000);
      window.dispatchEvent(new Event('pagehide'));
      expect(playTime()).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });
});
