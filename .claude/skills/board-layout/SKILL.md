---
name: board-layout
description: Change the board's size, spacing or the page chrome around it in the web app (--pt, board-* tokens, portrait rotation, the compact landscape variant). Use when the board overflows, the checkers are too small, or anything is added to or removed from the header, status line or footer.
---

# The board's size is one number

`--pt`, the width of one point, is computed in `apps/web/src/index.css` as the largest unit that fits **both** the
width and the height the viewport still has free:

```css
--avail-w: calc(100vw - 2.75rem);
--avail-h: calc(100svh - 19rem);
--pt: clamp(1rem, min(calc(var(--avail-w) / 16.4), calc(var(--avail-h) / 8.6)), 2.5rem);
```

Everything else on the board is a multiple of `--pt`, declared once as `board-*` tokens in the `@theme inline` block
directly below. **Markup uses the tokens and contains no arithmetic** — `w-board-point`, `size-board-checker`,
`gap-board-gutter`. The ratios interlock (12 points + bar + tray + gutters + padding must add up to the 16.4 in the
width divisor; two point depths plus gutters to the 8.6), which is why they live together in one block rather than
scattered through components.

`inline` is required, not stylistic: `--pt` is declared on `.board-fit`, not `:root`, so the utilities have to carry
the expression and evaluate it where `--pt` is inherited. A plain `@theme` resolves against `:root`, where `--pt`
does not exist.

## The rule that catches everyone

**Every fixed thing on the page is paid for by the checkers.** `--avail-h` and `--avail-w` are a hand-maintained
count of the chrome — header row, status line, controls, footer, safe-area insets. If you add a row, a banner or a
line of text, subtract it there or the page starts scrolling; if you remove one, add the room back or the board
silently stays small. The reservations subtract `env(safe-area-inset-*)` where the padding they stand for does: the
page is `viewport-fit=cover`, so a board claiming its full width in landscape would otherwise claim the notch too.

Before and after any such change, check **three** cases — they are CSS-only, no resize observers, no JS breakpoints:

- **Portrait phone** (`≤640px` wide): the board is rotated a quarter turn. A board is twice as wide as it is tall,
  the worst fit for a portrait screen; rotating swaps the axes and buys ~50% larger points. `.board-label` turns the
  text back upright. Hit testing follows the transform, so clicks are unaffected.
- **Landscape phone** (the `compact` custom variant: landscape and `≤640px` tall): controls move into a column beside
  the board, primary buttons in a two-up grid, hint line dropped.
- **Anything roomier**: unchanged, `--pt` caps at 2.5rem.

## Things already tried, that are the way they are on purpose

- A checker fills 0.85 × `--pt` less the point's own border and padding, which are fixed pixels and eat a growing
  share as `--pt` shrinks. The old 0.68 was the single largest waste on the board.
- Points are 3.85 × `--pt` deep and deep stacks **overlap** rather than every point being sized for five flat
  checkers, which would cost the whole board ~20% for a case that arises on two or three points at a time.
- **How deep a stack is comes from a `data-stack` attribute the component writes**, not from `:has(> :nth-child(n))`.
  The CSS version read better and was wrong on WebKit: landing a checker did not re-evaluate it, so a point that grew
  to five kept the flat spacing and spilled past its border until something forced a full recalc. The attribute is
  invalidated by the same DOM write that changes the count, so the two cannot disagree. Do not "simplify" this back.
- **The dice are drawn on the board**, laid over the middle of the roller's half — the right half for you, the
  left for the player across the table — at `size-board-die` (0.78 × `--pt`). They used to be a cell of the
  `Controls` grid placed per layout, which put them somewhere different on every screen and outside the board the
  eye is on. The overlay takes no pointer events, so a checker under a die can still be picked up. Fullscreen
  draws the status and buttons across that same middle, each one half wide (`w-board-half`), so there the dice
  and the panel under them are stacked as one unit centred in the band (`--spacing-board-die-lift`). They cost no height anywhere; do not give them a row of chrome back.
- **Outside fullscreen the rows open apart by whatever the binding fit left over** (`--board-band`, capped at
  1.1 × `--pt`), so the dice land on felt where the screen allows it. It is paid from slack only — never raise the
  8.6 divisor to buy it, which would shrink every checker to clear the dice off a few. In portrait the wrapper's
  reserved width includes it.
- **A die is an SVG, not the ⚀..⚅ character.** A glyph's ink is a fraction of its em box, its outline weight is the
  font's choice and so is whether the platform draws it as text or emoji, so a bigger font size bought a smudge. The
  drawn face fills the box it is given.

- **The textures under the geometry are gradients, not images**, and their periods are `clamp()`ed multiples of
  `--pt` so a thread stays a thread from a 1rem board to a 9rem one. They are overlays only: the flat colour
  underneath is still the hex `contrast.test.ts` measures, and the alphas are low enough that a textured surface
  averages to it. A checker's contact shadow is a `filter`, because its rim is a `box-shadow` and Tailwind composes
  rings into that same property.

## Finishing

`pnpm --filter @backgammon/web test`, then `pnpm --filter @backgammon/web layout`. It starts its own dev server, opens
the app at two portrait phones, two landscape phones (568 × 320 is the tightest), a tablet and a desktop, before and
after the first roll, and fails if the page scrolls in any of them — it must fit the viewport exactly. It prints the
width of one point at each size and where it saved the screenshots; look at them, since fitting is not the same as
looking right, and compare the point widths before and after your change. In a cloud session it finds the
preinstalled Chromium on its own; locally, `pnpm --filter @backgammon/web exec playwright install chromium` once.

It also applies the standalone rule for `.status-bar-strip` (the strip that clears iOS's status-bar blur on a
home-screen install) and fails if the strip shows, moves the board or stops matching the canvas. It cannot emulate an
installed app itself (`display-mode: standalone`) or a notch's safe-area insets, so whether iOS still drops its blur,
and any change to the insets, still wants a real device. Record anything you learned the hard way in `DECISIONS.md`
under "Phone layout".
