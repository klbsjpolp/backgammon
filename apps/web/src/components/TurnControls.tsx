import { Button, type ButtonProps } from '@/components/Button';
import { cn } from '@/lib/cn';
import type { SeatControls } from '@/useSeat';

/**
 * Double, undo, and the take/drop pair — the buttons both game modes carry, in
 * the order and with the colours they had in each. They were written out twice,
 * and then wired twice from thirteen props that only re-spelt the referee's
 * record; they read the seat's controls now, so there is no wiring left to
 * differ.
 */
export type ButtonControls = Pick<
  SeatControls,
  'allowed' | 'selectedFrom' | 'double' | 'undo' | 'respond' | 'clearSelection'
>;

/**
 * The width of a slot, held whatever button is standing in it. The row is
 * `justify-center`, so a slot that took its width from its own label would slide
 * every other control sideways the moment one swapped — which is the same
 * button-moves-under-the-thumb bug the swap is here to avoid.
 *
 * `min-w` rather than `w`: the landscape sidebar lays these out as grid cells
 * narrower than the reservation, and there the grid is what holds them still.
 */
const SLOT = 'min-w-24 compact:min-w-0';

const Slot = ({ className, ...props }: ButtonProps) => <Button className={cn(SLOT, className)} {...props} />;

/**
 * Two controls, always, in the same two places. The roll is not one of them: it is
 * made on the dice themselves, see `RollButton` in `Board`.
 *
 * Take/drop and clear-selection used to be *added* to this row, which on a
 * portrait phone wrapped it onto a second line: picking a checker up moved the
 * new-game button 52px down the screen, and putting it down moved it back. They
 * are not extra actions, though — they are what the first two slots mean at that
 * moment. Undoing and doubling are both impossible while a double is pending,
 * and doubling is while a checker is in hand, so the buttons standing in for them
 * cost nothing:
 *
 *   slot 1 — Undo, or Take while a double is yours to answer.
 *   slot 2 — Double, or Drop for that same answer, or Cancel while holding.
 *
 * Undo keeps slot 1 while there is nothing to undo, rather than letting Double
 * slide into it: that is where Roll stood for as long as there was a button for
 * it, and a thumb that still goes there must not find the one action that cannot
 * be taken back.
 */
export const TurnControls = ({ controls }: { controls: ButtonControls }) => {
  const { allowed, selectedFrom, double, undo, respond, clearSelection } = controls;

  return (
    <>
      {allowed.respond ? (
        <Slot onClick={() => respond(true)} className="bg-positive text-positive-fg hover:bg-positive-hover">
          Prendre
        </Slot>
      ) : (
        // Slot 1 and not slot 2, where "Annuler" puts a held checker down: the
        // tap that puts it down and a second tap on the same spot would otherwise
        // take back a move nobody asked to lose.
        //
        // Always standing, disabled until there is something to take back, so the
        // button does not appear under the thumb mid-turn. "Défaire"
        // rather than "Annuler", which is already slot 2's word for a different
        // thing; the spoken name leads with the visible one, as there.
        <Slot
          onClick={undo}
          disabled={!allowed.undo}
          aria-label="Défaire, reprendre le dernier pion joué"
          className="bg-neutral text-neutral-fg enabled:hover:bg-neutral-hover"
        >
          Défaire
        </Slot>
      )}

      {allowed.respond ? (
        <Slot onClick={() => respond(false)} className="bg-danger text-danger-fg hover:bg-danger-hover">
          Refuser
        </Slot>
      ) : selectedFrom !== null ? (
        // Named for what it does to the checker in hand rather than for the
        // selection model behind it, and short enough to share slot 2's width.
        //
        // The spoken name leads with that same word rather than replacing it
        // ("Annuler la sélection", as it first did). WCAG 2.5.3 asks that the
        // accessible name contain the visible label, because a speech-input user
        // says what they can see: "cliquer Annuler" has to reach the one control
        // on screen for putting a checker back down. The rest of the phrase is
        // the elaboration the one word cannot carry.
        <Slot
          onClick={clearSelection}
          aria-label="Annuler, reposer le pion"
          className="bg-neutral text-neutral-fg hover:bg-neutral-hover"
        >
          Annuler
        </Slot>
      ) : (
        // Tinted, not filled. Doubling is a stake raised a few times a match, which
        // cannot be taken back once offered: filled, the rare irreversible action
        // looked like the everyday one.
        <Slot
          onClick={double}
          disabled={!allowed.double}
          className="bg-info-soft text-info-soft-fg ring-1 ring-info ring-inset enabled:hover:brightness-125"
        >
          Doubler
        </Slot>
      )}
    </>
  );
};
