import { useCallback, useState } from 'react';
import { pendingNoPlay } from '@/lib/noPlay';
import { NOTHING_ALLOWED, type Seat } from '@/seat';
import { useAutoRoll } from '@/useAutoRoll';
import { useCheckerSelection, type CheckerSelection } from '@/useCheckerSelection';

/** A seat, and every control on screen that plays from it. */
export interface SeatControls extends Seat, CheckerSelection {
  /** Roll for the player automatically, instead of waiting for the Roll button. */
  autoRoll: boolean;
  setAutoRoll: (value: boolean) => void;
  rollDice: () => void;
  double: () => void;
  undo: () => void;
  respond: (accept: boolean) => void;
}

/**
 * The controls of a seat, or null while there is no seat to play from — an
 * online room before the game starts. The hooks inside run either way, which is
 * what lets a panel call this unconditionally.
 *
 * Every action is checked against `allowed` here, once, for both modes. The
 * referee would refuse it anyway, but a guest's refusal only arrives after a
 * trip to the host — and an action sent while the socket is down arrives
 * nowhere. Each callback closes over the one boolean it needs rather than the
 * record, so a broadcast that replaces the state without changing what is
 * allowed leaves the callbacks as they were.
 */
export const useSeat = (seat: Seat | null): SeatControls | null => {
  const allowed = seat?.allowed ?? NOTHING_ALLOWED;
  const submit = seat?.submit;
  const [autoRoll, setAutoRoll] = useState(false);

  // The move goes out as the player's choice of checker, point and die; the
  // engine's own copy of it is what gets played.
  const selection = useCheckerSelection(allowed.moves, (move) =>
    submit?.({ type: 'move', from: move.from, to: move.to, die: move.die }),
  );
  const { clearSelection } = selection;

  const mayRoll = allowed.roll;
  const rollDice = useCallback(() => {
    if (mayRoll) submit?.({ type: 'roll' });
  }, [mayRoll, submit]);

  const mayDouble = allowed.double;
  const double = useCallback(() => {
    if (mayDouble) submit?.({ type: 'offerDouble' });
  }, [mayDouble, submit]);

  // The checker in hand is dropped with the move: it may be the one going back,
  // and a ring on a point that has just emptied holds nothing.
  const mayUndo = allowed.undo;
  const undo = useCallback(() => {
    clearSelection();
    if (mayUndo) submit?.({ type: 'undo' });
  }, [clearSelection, mayUndo, submit]);

  const mayRespond = allowed.respond;
  const respond = useCallback(
    (accept: boolean) => {
      if (mayRespond) submit?.({ type: 'respondDouble', accept });
    },
    [mayRespond, submit],
  );

  // Held a beat longer when the last roll went unplayed: it is drawn in the
  // cell this roll's dice are about to take — see `useAutoRoll`.
  useAutoRoll(autoRoll, mayRoll, rollDice, seat ? pendingNoPlay(seat.state) !== null : false);

  if (!seat) return null;
  return { ...seat, ...selection, autoRoll, setAutoRoll, rollDice, double, undo, respond };
};
