import { WHITE_AND_BLACK, type SideNames } from '@/lib/french';

/**
 * The catalogue the switcher renders and the storage plumbing behind it. The
 * colours themselves live in `themes.css`, keyed by the same ids.
 */
export type ThemeId = 'classic' | 'midnight' | 'casino' | 'slate' | 'parchment' | 'blossom' | 'ink' | 'carnival';

export interface ThemeDefinition {
  id: ThemeId;
  /** Name shown in the switcher. */
  label: string;
  /** One-line description, used as the swatch's tooltip. */
  blurb: string;
  /**
   * Which group the picker files it under. Mirrors the block's `color-scheme`;
   * "a light board" is the thing someone squinting at a phone in the sun is
   * actually looking for, so it is worth a heading of its own.
   */
  scheme: 'dark' | 'light';
  /**
   * Browser/OS chrome colour on mobile. Mirrors the theme's `--canvas`; it has
   * to be a literal because the `<meta>` tag cannot read a CSS variable.
   */
  themeColor: string;
  /** What the turn line, the trays and the screen reader call each side. */
  sides: SideNames;
}

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: 'classic',
    label: 'Classique',
    blurb: 'Feutre vert et laiton, le style tournoi',
    themeColor: '#03130d',
    scheme: 'dark',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'midnight',
    label: 'Minuit',
    blurb: 'Indigo froid, pour jouer lumières éteintes',
    themeColor: '#080b16',
    scheme: 'dark',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'casino',
    label: 'Casino',
    blurb: 'Feutre bordeaux et laque noire, la salle de jeu',
    themeColor: '#140507',
    scheme: 'dark',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'slate',
    label: 'Ardoise',
    blurb: 'Graphite neutre, sans ornement',
    themeColor: '#0e0f11',
    scheme: 'dark',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'parchment',
    label: 'Parchemin',
    blurb: 'Papier crème et plateau de bois',
    themeColor: '#f5ecd9',
    scheme: 'light',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'blossom',
    label: 'Cerisier',
    blurb: 'Rose pâle et bois de cerisier',
    themeColor: '#fbf1f2',
    scheme: 'light',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'ink',
    label: 'Encre',
    blurb: 'Encre et papier, le contraste maximal',
    themeColor: '#f7f7f2',
    scheme: 'light',
    sides: WHITE_AND_BLACK,
  },
  {
    id: 'carnival',
    label: 'Carnaval',
    blurb: 'Feutre soleil, pointes corail et turquoise, pions rose et bleu',
    themeColor: '#fff6e3',
    scheme: 'light',
    /*
     * Not "fuchsia" and "bleu nuit", which are what the checkers are: both are
     * invariable, so the turn line would read "les fuchsia jouent", and a
     * two-word name does not fit the status line on a phone.
     */
    sides: {
      white: { one: 'rose', many: 'roses' },
      black: { one: 'bleu', many: 'bleus' },
    },
  },
];

export const DEFAULT_THEME_ID: ThemeId = 'classic';

/**
 * Namespaced so it cannot collide with anything else this origin stores — on
 * GitHub Pages every app of the account shares one origin.
 *
 * Duplicated by the pre-paint script in `index.html`; change both together.
 */
export const THEME_STORAGE_KEY = 'backgammon:theme';

export const isThemeId = (value: unknown): value is ThemeId => THEMES.some((theme) => theme.id === value);

/**
 * The stored choice, or null when there is none — including when the value is
 * a theme that no longer exists, so removing a theme degrades to the default
 * instead of leaving the app unstyled.
 */
export const readStoredTheme = (): ThemeId | null => {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(stored) ? stored : null;
  } catch {
    // Storage disabled (Safari private browsing, hardened settings): the theme
    // still switches for this session, it just does not survive a reload.
    return null;
  }
};

export const storeTheme = (id: ThemeId): void => {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // See readStoredTheme: not being able to remember is not worth failing over.
  }
};

export const sidesOf = (id: ThemeId): SideNames => THEMES.find((theme) => theme.id === id)?.sides ?? WHITE_AND_BLACK;

/** Points the whole document at one palette. */
export const applyTheme = (id: ThemeId): void => {
  document.documentElement.dataset.theme = id;

  const theme = THEMES.find((candidate) => candidate.id === id);
  if (theme) {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.themeColor);
  }
};
