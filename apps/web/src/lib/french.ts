import type { Player, WinKind } from '@backgammon/core';

/**
 * The words for the values the engine speaks in. `core` names the seats
 * `white` / `black` and the win kinds `single` / `gammon` / `backgammon`, and
 * those names reach the screen — in the turn line, on the trays, in the cube's
 * owner. Translating them at the point of use is how a colour ends up said
 * three different ways, so every sentence that names one comes here.
 */

/**
 * What a theme calls one side: `one` mid-sentence ("videau ×2 (noir)"), `many`
 * for its checkers ("vous jouez les noirs"). Plurals are spelled out rather than
 * derived because French ones are not all an added s.
 */
export interface SideName {
  one: string;
  many: string;
}

export type SideNames = Record<Player, SideName>;

/**
 * The seats are named after the checkers on screen, so the names belong to the
 * theme: "les blancs jouent" over a board of pink checkers makes the player
 * translate on every turn, and someone following by screen reader beside a
 * sighted player hears a colour neither of them can see. These are the names
 * every theme with white-and-black checkers shares.
 */
export const WHITE_AND_BLACK: SideNames = {
  white: { one: 'blanc', many: 'blancs' },
  black: { one: 'noir', many: 'noirs' },
};

/** The one-letter tag in the pip count: "pips B 167 / N 167". */
export const sideInitial = (name: SideName): string => name.one.charAt(0).toUpperCase();

/**
 * Carries its article, because the three kinds do not share one: a French
 * template with the article written into it is wrong for a third of the
 * results it renders.
 */
export const WIN_KIND: Record<WinKind, string> = {
  single: 'une partie simple',
  gammon: 'un gammon',
  backgammon: 'un backgammon',
};

/**
 * A sentence starting on a word from the tables above. The turn line used to
 * lean on CSS `capitalize` for this, which title-cases *every* word — right
 * for an English headline, wrong for a French sentence ("Noir Gagne Un
 * Gammon").
 */
export const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
