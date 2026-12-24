/** Who is played against: the AI, someone on this same device, or someone online. */
export type Mode = 'local' | 'shared' | 'online';

/** localStorage: the mode last chosen. */
export const MODE_STORAGE_KEY = 'backgammon:mode';

/**
 * The mode to open on. A shared game is restored on reload like the one against
 * the AI, and opening on the other board would make it look lost — so would the
 * reload that takes an update. Online is not reopened: its room does not survive
 * a reload, so there is nothing there to come back to.
 */
export const loadMode = (): Mode => {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === 'shared' ? 'shared' : 'local';
  } catch {
    return 'local';
  }
};

export const saveMode = (mode: Mode) => {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Storage unavailable: the next visit opens on the AI, as every visit used to.
  }
};
