import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { BAR, createInitialState, type GameState, type Rng } from '@backgammon/core';
import { NO_PLAY_HOLD_MS } from '@/lib/noPlay';
import { SAVED_GAME_STORAGE_KEY, saveGame, SHARED_GAME_STORAGE_KEY } from '@/lib/savedGame';
import { riggedDice } from '@/testing/localGame';
import { useSeat } from '@/useSeat';
import { HANDOVER_MS, useSharedGame } from '@/useSharedGame';

const useSharedTable = (options?: { rng?: Rng }) => {
  const { seat, newGame } = useSharedGame(options);
  return { ...useSeat(seat)!, newGame };
};

const handOver = () => act(() => vi.advanceTimersByTime(HANDOVER_MS));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useSharedGame', () => {
  it('passes the seat to the other player when the turn ends', () => {
    const { result } = renderHook(() => useSharedTable({ rng: riggedDice(6, 5) }));
    act(() => result.current.rollDice());
    act(() => result.current.moveChecker(23, 17));
    act(() => result.current.moveChecker(17, 12));
    expect(result.current.you).toBe('black');

    handOver();
    act(() => result.current.rollDice());
    expect(result.current.state).toMatchObject({ phase: 'moving', turn: 'black' });
    expect(result.current.allowed.moves.length).toBeGreaterThan(0);
  });

  it('asks the other player to answer a double, then hands the roll back', () => {
    const { result } = renderHook(() => useSharedTable());
    act(() => result.current.double());
    expect(result.current.you).toBe('black');
    handOver();
    act(() => result.current.respond(true));
    expect(result.current.state.cube).toEqual({ value: 2, owner: 'black' });
    handOver();
    expect(result.current).toMatchObject({ you: 'white', allowed: { roll: true } });
  });

  it('does not let the second half of a double tap answer for the other player', () => {
    const { result } = renderHook(() => useSharedTable());
    act(() => result.current.double());
    act(() => result.current.respond(false));
    expect(result.current.state.phase).toBe('doubleOffered');
  });

  it('rests again when a reload lands in the middle of a handover', () => {
    const first = renderHook(() => useSharedTable());
    act(() => first.result.current.double());
    first.unmount();

    const { result } = renderHook(() => useSharedTable());
    act(() => result.current.respond(false));
    expect(result.current.state.phase).toBe('doubleOffered');
    handOver();
    act(() => result.current.respond(false));
    expect(result.current.state.phase).toBe('gameOver');
  });

  it('keeps rolling automatically when neither player can enter', () => {
    // Both on the bar against a closed board: every roll goes unplayed.
    const base = createInitialState('white');
    const points = Array.from({ length: 24 }, (_, i) => (i < 6 ? 2 : i >= 18 ? -2 : 0));
    points[8] = 2;
    points[15] = -2;
    const shutOut: GameState = { ...base, board: { points, bar: { white: 1, black: 1 }, off: { white: 0, black: 0 } } };
    saveGame(shutOut, SHARED_GAME_STORAGE_KEY);
    const { result } = renderHook(() => useSharedTable({ rng: riggedDice(6, 5) }));
    act(() => result.current.setAutoRoll(true));
    const rollers: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      handOver();
      act(() => vi.advanceTimersByTime(NO_PLAY_HOLD_MS));
      rollers.push(result.current.state.noPlay?.player);
    }
    expect(rollers).toEqual(['white', 'black', 'white', 'black']);
    expect(result.current.selectableFroms).not.toContain(BAR);
  });

  it('is saved apart from the game against the AI', () => {
    const first = renderHook(() => useSharedTable());
    act(() => first.result.current.rollDice());
    const played = first.result.current.state;
    first.unmount();

    expect(localStorage.getItem(SAVED_GAME_STORAGE_KEY)).toBeNull();
    const { result } = renderHook(() => useSharedTable());
    expect(result.current.state).toEqual(played);

    act(() => result.current.newGame());
    expect(result.current.state).toEqual(createInitialState('white'));
  });
});
