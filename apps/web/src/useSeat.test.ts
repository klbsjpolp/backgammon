import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { allowedFor, createInitialState, playAction, type Action, type GameState, type Player } from '@backgammon/core';
import { riggedDice } from '@/testing/localGame';
import type { Seat } from '@/seat';
import { useSeat } from '@/useSeat';

/** The state after `actions`, each ruled on by the referee as the player on turn's. */
const after = (actions: Action[], start: GameState = createInitialState('white')): GameState =>
  actions.reduce((s, action) => {
    const ruling = playAction(s, action.type === 'respondDouble' ? 'black' : s.turn, action, riggedDice(3, 1));
    if (!ruling.ok) throw new Error(`refused ${action.type}: ${ruling.refusal}`);
    return ruling.state;
  }, start);

/** A seat over a real state, allowed exactly what the referee allows, submitting into a spy. */
const seatAt = (state: GameState, you: Player = 'white'): Seat => ({
  state,
  you,
  allowed: allowedFor(state, you),
  submit: vi.fn(),
});

const ROLLED = after([{ type: 'roll' }]);
/** White has rolled 3-1 and played the 3 from point 7 to point 4, so there is a move to take back. */
const ONE_PLAYED = after([{ type: 'move', from: 7, to: 4, die: 3 }], ROLLED);
const DOUBLED = after([{ type: 'offerDouble' }]);

describe('useSeat', () => {
  afterEach(() => vi.useRealTimers());

  it('has no controls without a seat', () => {
    const { result } = renderHook(() => useSeat(null));
    expect(result.current).toBeNull();
  });

  it('hands the seat itself through, so the board and the status read one object', () => {
    const seat = seatAt(ROLLED);
    const { result } = renderHook(() => useSeat(seat));
    expect(result.current).toMatchObject({ state: seat.state, you: 'white', allowed: seat.allowed });
  });

  it('submits a roll and a double only when the record allows them', () => {
    const mine = seatAt(createInitialState('white'), 'white');
    const theirs = seatAt(createInitialState('white'), 'black');

    const { result: me } = renderHook(() => useSeat(mine));
    act(() => me.current!.rollDice());
    act(() => me.current!.double());
    expect(mine.submit).toHaveBeenNthCalledWith(1, { type: 'roll' });
    expect(mine.submit).toHaveBeenNthCalledWith(2, { type: 'offerDouble' });

    const { result: them } = renderHook(() => useSeat(theirs));
    act(() => them.current!.rollDice());
    act(() => them.current!.double());
    expect(theirs.submit).not.toHaveBeenCalled();
  });

  it('answers a double only for the player it was offered to', () => {
    const answering = seatAt(DOUBLED, 'black');
    const offering = seatAt(DOUBLED, 'white');

    const { result: black } = renderHook(() => useSeat(answering));
    act(() => black.current!.respond(true));
    expect(answering.submit).toHaveBeenCalledWith({ type: 'respondDouble', accept: true });

    const { result: white } = renderHook(() => useSeat(offering));
    act(() => white.current!.respond(false));
    expect(offering.submit).not.toHaveBeenCalled();
  });

  it('plays a held checker as the choice of checker, point and die', () => {
    const seat = seatAt(ROLLED);
    const { result } = renderHook(() => useSeat(seat));

    act(() => result.current!.clickPoint(7));
    act(() => result.current!.clickPoint(4));
    expect(seat.submit).toHaveBeenCalledWith({ type: 'move', from: 7, to: 4, die: 3 });
  });

  it('puts the checker in hand down when a move is taken back', () => {
    const seat = seatAt(ONE_PLAYED);
    const { result } = renderHook(() => useSeat(seat));

    act(() => result.current!.clickPoint(5));
    expect(result.current!.selectedFrom).toBe(5);

    act(() => result.current!.undo());
    expect(seat.submit).toHaveBeenCalledWith({ type: 'undo' });
    expect(result.current!.selectedFrom).toBeNull();
  });

  it('lets go of a checker once there is nothing left to move', () => {
    // A new game replacing the one a checker was held in: nothing to move until
    // the roll, and the old point must not light up again after it.
    const { result, rerender } = renderHook(({ seat }) => useSeat(seat), { initialProps: { seat: seatAt(ROLLED) } });
    act(() => result.current!.clickPoint(7));
    expect(result.current!.selectedFrom).toBe(7);

    rerender({ seat: seatAt(createInitialState('white')) });
    rerender({ seat: seatAt(ROLLED) });
    expect(result.current!.selectedFrom).toBeNull();
  });

  it('rolls by itself once auto-roll is on, and only on its own turn', () => {
    vi.useFakeTimers();
    const mine = seatAt(createInitialState('white'), 'white');
    const theirs = seatAt(createInitialState('white'), 'black');

    const { result: me } = renderHook(() => useSeat(mine));
    const { result: them } = renderHook(() => useSeat(theirs));
    act(() => me.current!.setAutoRoll(true));
    act(() => them.current!.setAutoRoll(true));
    act(() => void vi.advanceTimersByTime(1000));

    expect(me.current!.autoRoll).toBe(true);
    expect(mine.submit).toHaveBeenCalledWith({ type: 'roll' });
    expect(theirs.submit).not.toHaveBeenCalled();
  });
});
