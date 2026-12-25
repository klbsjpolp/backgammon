import { createContext, useContext, useMemo, useState, useSyncExternalStore } from 'react';

/**
 * Which way round the board is laid out, along the frame's own two axes: `x` is
 * its long side (the trays go to the other end), `y` its short one (the two rows
 * change places). Neither says "horizontal" or "vertical", because a portrait
 * phone turns the frame a quarter turn and the two words swap — see
 * {@link useIsBoardTurned}. The words belong to the menu, the axes to the board.
 */
export interface BoardFlip {
  x: boolean;
  y: boolean;
}

export interface BoardFlipSetting {
  flip: BoardFlip;
  setFlip: (flip: BoardFlip) => void;
}

const UNFLIPPED: BoardFlip = { x: false, y: false };

/** localStorage: how this device lays the board out. Never on the wire: each player looks at their own. */
export const BOARD_FLIP_STORAGE_KEY = 'backgammon:board-flip';

const loadBoardFlip = (): BoardFlip => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(BOARD_FLIP_STORAGE_KEY) ?? 'null');
    if (typeof saved !== 'object' || saved === null) return UNFLIPPED;
    return { x: 'x' in saved && saved.x === true, y: 'y' in saved && saved.y === true };
  } catch {
    return UNFLIPPED;
  }
};

const saveBoardFlip = (flip: BoardFlip) => {
  try {
    localStorage.setItem(BOARD_FLIP_STORAGE_KEY, JSON.stringify(flip));
  } catch {
    // Storage unavailable: the choice holds until the page goes.
  }
};

/** Has a default, so a board rendered bare in a test is simply the usual way round. */
export const BoardFlipContext = createContext<BoardFlipSetting>({ flip: UNFLIPPED, setFlip: () => {} });

export const useBoardFlip = (): BoardFlipSetting => useContext(BoardFlipContext);

/** The setting itself, for `App` to own and provide. */
export const useStoredBoardFlip = (): BoardFlipSetting => {
  const [flip, setFlipState] = useState(loadBoardFlip);
  return useMemo(
    () => ({
      flip,
      setFlip: (next) => {
        saveBoardFlip(next);
        setFlipState(next);
      },
    }),
    [flip],
  );
};

/**
 * The query `index.css` turns the board on (`portrait-phone`), and it has to stay
 * the same one. Read in JS only to name the two options after what they do on
 * screen; the turn itself is still CSS alone.
 */
export const BOARD_TURNED_QUERY = '(orientation: portrait) and (max-width: 640px)';

const turnedQuery = () => (typeof window.matchMedia === 'function' ? window.matchMedia(BOARD_TURNED_QUERY) : null);

const subscribeTurned = (onChange: () => void) => {
  const query = turnedQuery();
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};

/** Whether the frame is drawn a quarter turn round, its long side running down the screen. */
export const useIsBoardTurned = (): boolean =>
  useSyncExternalStore(subscribeTurned, () => turnedQuery()?.matches ?? false);
