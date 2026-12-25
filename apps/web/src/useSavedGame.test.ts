import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { createInitialState, offerDouble, type GameState } from '@backgammon/core';
import { SAVED_GAME_STORAGE_KEY } from '@/lib/savedGame';
import { useSavedGame } from '@/useSavedGame';

const KEY = SAVED_GAME_STORAGE_KEY;
const fresh = createInitialState('white');
const shown = offerDouble(createInitialState('white'));
// What a second tab of the same profile left behind after playing on from `shown`.
const elsewhere: GameState = { ...shown, cube: { ...shown.cube, value: 4 } };

const stored = (): unknown => JSON.parse(localStorage.getItem(KEY) ?? 'null');

// The new game is saved by the returned function, called outside `act`: that is
// the moment the reload reads storage, before any effect has had a turn.
const render = (state: GameState = shown) =>
  renderHook(({ state }) => useSavedGame(state, KEY), { initialProps: { state } });

describe('useSavedGame', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('saves the board on screen as it changes', () => {
    const { rerender } = render(fresh);
    expect(stored()).toEqual(fresh);
    rerender({ state: shown });
    expect(stored()).toEqual(shown);
  });

  it('saves the new game over the one this tab wrote', () => {
    const { result } = render();
    result.current(fresh);
    expect(stored()).toEqual(fresh);
  });

  it('saves the new game where nothing is stored', () => {
    const { result } = render();
    localStorage.removeItem(KEY);
    result.current(fresh);
    expect(stored()).toEqual(fresh);
  });

  it('leaves a game another tab saved since, for the reload to bring back', () => {
    const { result } = render();
    localStorage.setItem(KEY, JSON.stringify(elsewhere));
    result.current(fresh);
    expect(stored()).toEqual(elsewhere);
  });

  it('still replaces its own game when storage refused the last change', () => {
    const { result, rerender } = render(fresh);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    rerender({ state: shown });
    expect(stored()).toEqual(fresh);

    setItem.mockRestore();
    result.current(createInitialState('white'));
    expect(stored()).toEqual(createInitialState('white'));
  });

  it('forgets the old game when storage refuses the new one', () => {
    const { result } = render();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    result.current(fresh);
    // Nothing comes back as a fresh board too; the old game would have come back as itself.
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
