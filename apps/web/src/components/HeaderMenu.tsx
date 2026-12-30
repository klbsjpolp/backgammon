import { useCallback, useId, useLayoutEffect, useState } from 'react';
import type { HeaderSlot } from '@/headerSlot';
import { BoardFlipOptions } from '@/components/BoardFlipOptions';
import { cn } from '@/lib/cn';
import { useDisclosure } from '@/useDisclosure';

/**
 * Three dots, drawn rather than borrowed from a font — see `FullscreenIcon` for
 * why a glyph is the wrong tool at icon size.
 */
const MoreIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" className="size-5">
    <circle cx="12" cy="5" r="1.75" />
    <circle cx="12" cy="12" r="1.75" />
    <circle cx="12" cy="19" r="1.75" />
  </svg>
);

interface HeaderMenuProps {
  /** Hands the portal target and the close callback up to `App`, which threads
   * them into `HeaderSlotContext` for `LocalPanel`/`OnlinePanel`/`Controls`. */
  onSlotChange: (slot: HeaderSlot | null) => void;
}

/**
 * The one place a "Nouvelle partie" or "Quitter" lives, whatever the screen size
 * or fullscreen state — see `headerSlot.ts`. It used to move between this header
 * and a row under the board depending on `isRoomy`; now it is always here.
 *
 * Above it, the way round the board is drawn. That is a setting rather than an
 * action, so there is always something to open on and the trigger never leaves the
 * row, where it used to go whenever there was no game to abandon.
 *
 * The panel is a plain labelled disclosure, not a `role="menu"` widget: two
 * toggles and at most one action, which Tab already walks.
 */
export const HeaderMenu = ({ onSlotChange }: HeaderMenuProps) => {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  // Opens on the first button, which has to stay one of the board's: the other one
  // throws the game away.
  const { open, setOpen, triggerRef } = useDisclosure(panel);
  const panelId = useId();

  /*
   * Focuses the trigger itself rather than leaving it to `useDisclosure`: the
   * confirmed action can unmount its own button in the same batch — "Quitter"
   * does, once the room is left — and focus would be lost with it before that
   * effect gets to look.
   */
  const closeMenu = useCallback(() => {
    triggerRef.current?.focus();
    setOpen(false);
  }, [setOpen, triggerRef]);

  /*
   * `useLayoutEffect`, not `useEffect`: `node` itself is only known once the
   * slot's ref callback runs during commit, so the very first render always
   * publishes `null`. A passive effect would report
   * the real node after the browser has already painted that first, wrong
   * frame — `Controls`/`OnlinePanel` inline instead of portalled — and only
   * flip a moment later. A layout effect runs before that paint, so the panels
   * commit to the portalled version in the same frame they portal into.
   */
  useLayoutEffect(() => {
    onSlotChange(node ? { node, closeMenu } : null);
    // `onSlotChange` is `setHeaderSlot` from `App`, stable across renders; adding
    // it would re-run this for no reason every time `App` re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, closeMenu]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Actions"
        className={cn(
          'relative touch-manipulation rounded-full p-0.5 text-muted transition select-none hover:text-fg',
          // Same 24px-box-with-invisible-hit-area trick as `ThemeSwitcher`'s
          // swatches, and the same math (4px horizontal against an 8px `gap-2`,
          // 10px vertical): the header row's own width is what a phone is short
          // on, so this trigger costs it as little as the touch target still
          // allows, rather than the plain `p-2` box `FullscreenButton` can afford
          // since it hides on a phone altogether.
          "before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-['']",
        )}
      >
        <MoreIcon />
      </button>
      <div
        id={panelId}
        ref={setPanel}
        hidden={!open}
        className={cn(
          // `w-max`, or it would be shrunk to the trigger it hangs off, and the labels cut.
          // Above the dice and the fullscreen band, `z-10` and `z-20` and both later in the page.
          'absolute top-full right-0 z-30 mt-2 flex w-max flex-col items-stretch gap-2 rounded-lg bg-surface p-2',
          'shadow-lg ring-1 ring-line',
        )}
      >
        <BoardFlipOptions />
        {/* Populated by a portal from whichever panel is mounted — see `useHeaderSlot`.
            Mounted even when empty, since it is what they portal into, and then not
            drawn: a rule with nothing under it. */}
        <div ref={setNode} className="flex flex-col items-stretch border-t border-line pt-2 empty:hidden" />
      </div>
    </div>
  );
};
