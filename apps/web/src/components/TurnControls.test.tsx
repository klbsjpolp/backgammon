import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Move } from '@backgammon/core';
import { TurnControls, type ButtonControls } from './TurnControls';

/** What the row is shown in the referee's terms, spelt as the moments the row has to handle. */
interface Moment {
  canRoll?: boolean;
  canDouble?: boolean;
  /** It is this player's move and they have rolled. */
  isMoving?: boolean;
  canUndo?: boolean;
  isDoubleToYou?: boolean;
  isHolding?: boolean;
}

const MOVE: Move = { from: 5, to: 2, die: 3, hit: false };

const controlsAt = ({
  canRoll = true,
  canDouble = true,
  isMoving = false,
  canUndo = false,
  isDoubleToYou = false,
  isHolding = false,
}: Moment = {}): ButtonControls => ({
  allowed: { roll: canRoll, double: canDouble, undo: canUndo, respond: isDoubleToYou, moves: isMoving ? [MOVE] : [] },
  selectedFrom: isHolding ? MOVE.from : null,
  autoRoll: false,
  setAutoRoll: vi.fn(),
  rollDice: vi.fn(),
  double: vi.fn(),
  undo: vi.fn(),
  respond: vi.fn(),
  clearSelection: vi.fn(),
});

/**
 * The row's width is fixed by CSS; what has to hold in the markup is that the
 * count never changes, because a fourth control is what wrapped the row onto a
 * second line on a phone and moved every button under it 52px down the screen.
 */
const controlCount = (container: HTMLElement) => container.querySelectorAll('button, input[type="checkbox"]').length;

describe('TurnControls — the row that must not grow', () => {
  it('is three controls while there is nothing to answer', () => {
    const { container } = render(<TurnControls controls={controlsAt()} />);
    expect(controlCount(container)).toBe(3);
    expect(screen.getByRole('button', { name: /^lancer$/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /^doubler$/i })).toBeDefined();
  });

  it('keeps one spoken name for auto-roll, whichever half of its label the screen shows', () => {
    // The visible text is "Lancer auto" with room and "Auto" without it, because
    // three controls need 342px and a 360px phone gives the row 328 — the width
    // that used to wrap it. Which half CSS shows cannot decide the accessible
    // name: no stylesheet runs here, and a name that moved with the viewport
    // would strand a speech-input user on the narrow one. So it is pinned, and
    // it contains "Auto", which is what WCAG 2.5.3 asks of a shortened label.
    const c = controlsAt();
    render(<TurnControls controls={c} />);

    const auto = screen.getByRole('checkbox', { name: 'Lancer auto' });
    fireEvent.click(auto);
    expect(c.setAutoRoll).toHaveBeenCalledWith(true);
  });

  it('names the cancel button so a speech-input user can say what they see', () => {
    // WCAG 2.5.3: the accessible name has to contain the visible label, or
    // "click Cancel" reaches nothing — on the one control for putting a held
    // checker back down.
    render(<TurnControls controls={controlsAt({ isHolding: true })} />);
    const cancel = screen.getByRole('button', { name: /^annuler/i });
    expect(cancel.textContent).toBe('Annuler');
    expect(cancel.getAttribute('aria-label')).toMatch(/^Annuler\b/);
  });

  it('is three controls with a checker in hand — cancel stands in for double', () => {
    const c = controlsAt({ isHolding: true });
    const { container } = render(<TurnControls controls={c} />);

    expect(controlCount(container)).toBe(3);
    // Doubling is impossible mid-move, which is what makes the slot free.
    expect(screen.queryByRole('button', { name: /^doubler$/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^annuler/i }));
    expect(c.clearSelection).toHaveBeenCalled();
  });

  it('is three controls while a double waits on you — take and drop stand in', () => {
    const c = controlsAt({ isDoubleToYou: true });
    const { container } = render(<TurnControls controls={c} />);

    expect(controlCount(container)).toBe(3);
    // Neither rolling nor doubling can happen until this is answered.
    expect(screen.queryByRole('button', { name: /^lancer$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^doubler$/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^prendre$/i }));
    expect(c.respond).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: /^refuser$/i }));
    expect(c.respond).toHaveBeenCalledWith(false);
  });

  it('answers the double before it clears a selection, since a held checker is stale by then', () => {
    render(<TurnControls controls={controlsAt({ isDoubleToYou: true, isHolding: true })} />);
    expect(screen.getByRole('button', { name: /^refuser$/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^annuler/i })).toBeNull();
  });

  it('stands undo in for roll while the dice are being played, disabled until a checker has moved', () => {
    const c = controlsAt({ canRoll: false, canDouble: false, isMoving: true });
    const { container, rerender } = render(<TurnControls controls={c} />);

    expect(controlCount(container)).toBe(3);
    expect(screen.queryByRole('button', { name: /^lancer$/i })).toBeNull();
    const undo = screen.getByRole('button', { name: /^défaire/i });
    expect(undo.textContent).toBe('Défaire');
    expect((undo as HTMLButtonElement).disabled).toBe(true);

    rerender(<TurnControls controls={{ ...c, allowed: { ...c.allowed, undo: true } }} />);
    fireEvent.click(screen.getByRole('button', { name: /^défaire/i }));
    expect(c.undo).toHaveBeenCalled();
  });

  it('keeps undo out of the slot that puts a held checker down', () => {
    // A second tap where "Annuler" just was would otherwise take a move back.
    render(<TurnControls controls={controlsAt({ canRoll: false, isMoving: true, canUndo: true, isHolding: true })} />);
    const buttons = [...document.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Défaire', 'Annuler']);
  });
});
