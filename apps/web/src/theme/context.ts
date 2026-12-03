import { createContext, useContext } from 'react';
import type { SideNames } from '@/lib/french';
import { DEFAULT_THEME_ID, sidesOf, type ThemeId } from '@/theme/themes';

export interface ThemeContextValue {
  theme: ThemeId;
  /** Applies a theme and remembers it for the next visit. */
  setTheme: (id: ThemeId) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export const useTheme = (): ThemeContextValue => {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error('useTheme must be used inside a <ThemeProvider>');
  return value;
};

/**
 * The side names of the active theme. Tolerates a missing provider, unlike
 * `useTheme`: the board and the turn line are rendered bare in their own tests,
 * and naming the sides is not worth making every one of those wrap a provider
 * to learn that the default theme says "blanc".
 */
export const useSideNames = (): SideNames => sidesOf(useContext(ThemeContext)?.theme ?? DEFAULT_THEME_ID);
