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
  double: vi.fn(),
  undo: vi.fn(),
  respond: vi.fn(),
  clearSelection: vi.fn(),
});

/**
 * The row's width is fixed by CSS; what has to hold in the markup is that the
 * count never changes, because an extra control is what wrapped the row onto a
 * second line on a phone and moved every button under it 52px down the screen.
 */
const controlCount = (container: HTMLElement) => container.querySelectorAll('button, input').length;

describe('TurnControls — the row that must not grow', () => {
  it('is two controls while there is nothing to answer', () => {
    const { container } = render(<TurnControls controls={controlsAt()} />);
    expect(controlCount(container)).toBe(2);
    // Undo holds the first slot even with nothing to undo: Roll used to stand
    // there, and Double must not slide under a thumb that still goes for it.
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Défaire', 'Doubler']);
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

  it('is two controls with a checker in hand — cancel stands in for double', () => {
    const c = controlsAt({ isHolding: true });
    const { container } = render(<TurnControls controls={c} />);

    expect(controlCount(container)).toBe(2);
    // Doubling is impossible mid-move, which is what makes the slot free.
    expect(screen.queryByRole('button', { name: /^doubler$/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^annuler/i }));
    expect(c.clearSelection).toHaveBeenCalled();
  });

  it('is two controls while a double waits on you — take and drop stand in', () => {
    const c = controlsAt({ isDoubleToYou: true });
    const { container } = render(<TurnControls controls={c} />);

    expect(controlCount(container)).toBe(2);
    // Neither undoing nor doubling can happen until this is answered.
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

  it('keeps undo disabled until a checker has moved', () => {
    const c = controlsAt({ canRoll: false, canDouble: false, isMoving: true });
    const { container, rerender } = render(<TurnControls controls={c} />);

    expect(controlCount(container)).toBe(2);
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
