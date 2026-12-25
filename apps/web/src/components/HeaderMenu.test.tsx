import { useState } from 'react';
import { createPortal } from 'react-dom';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { HeaderSlot } from '@/headerSlot';
import { HeaderMenu } from '@/components/HeaderMenu';

/**
 * Stands in for `LocalPanel`/`OnlinePanel`: portals one button into whatever slot
 * the menu hands out, and closes the menu on the same click a real confirm would
 * — see `LocalPanel.startNewGame`.
 */
const Harness = () => {
  const [slot, setSlot] = useState<HeaderSlot | null>(null);
  return (
    <>
      <HeaderMenu onSlotChange={setSlot} />
      {slot && createPortal(<button onClick={() => slot.closeMenu()}>Nouvelle partie</button>, slot.node)}
    </>
  );
};

/**
 * Stands in for `OnlinePanel.handleLeave`: the confirmed action changes state
 * that removes the button itself in the very same batch as `closeMenu()` fires, the
 * way `g.leave()` and `headerSlot.closeMenu()` do together.
 */
const RaceHarness = () => {
  const [hasAction, setHasAction] = useState(true);
  const [slot, setSlot] = useState<HeaderSlot | null>(null);
  return (
    <>
      <HeaderMenu onSlotChange={setSlot} />
      {slot &&
        hasAction &&
        createPortal(
          <button
            onClick={() => {
              setHasAction(false);
              slot.closeMenu();
            }}
          >
            Quitter
          </button>,
          slot.node,
        )}
    </>
  );
};

const trigger = () => screen.queryByRole('button', { name: 'Actions' });
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
const expanded = () => trigger()?.getAttribute('aria-expanded');

describe('HeaderMenu', () => {
  it('shows the trigger, closed', () => {
    render(<Harness />);
    expect(expanded()).toBe('false');
    // A disclosure, not a menu: `aria-haspopup` would promise arrow-key
    // navigation the panel does not have.
    expect(trigger()?.hasAttribute('aria-haspopup')).toBe(false);
  });

  it('opens on the first option, not on the button that throws the game away', () => {
    render(<Harness />);
    openMenu();

    expect(expanded()).toBe('true');
    expect(screen.getByRole('button', { name: 'Nouvelle partie' })).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: /horizontale/ }));
  });

  it('closes when the portaled action confirms, and returns focus to the trigger', () => {
    render(<Harness />);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Nouvelle partie' }));

    expect(expanded()).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });

  it('closes on Escape and returns focus to the trigger', () => {
    render(<Harness />);
    openMenu();
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(expanded()).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });

  it('ignores any other key', () => {
    render(<Harness />);
    openMenu();
    fireEvent.keyDown(document, { key: 'Enter' });

    expect(expanded()).toBe('true');
  });

  it('stays open on a mousedown inside the trigger or the panel itself', () => {
    render(<Harness />);
    openMenu();

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Actions' }));
    expect(expanded()).toBe('true');

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Nouvelle partie' }));
    expect(expanded()).toBe('true');
  });

  it('closes on an outside click, without stealing focus back', () => {
    render(
      <>
        <Harness />
        <button>Elsewhere</button>
      </>,
    );
    openMenu();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    fireEvent.mouseDown(elsewhere);
    elsewhere.focus();

    expect(expanded()).toBe('false');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('keeps focus when the confirmed action takes its own button away', () => {
    render(<RaceHarness />);
    openMenu();
    const quit = screen.getByRole('button', { name: 'Quitter' });
    quit.focus();
    fireEvent.click(quit);

    expect(screen.queryByRole('button', { name: 'Quitter' })).toBeNull();
    expect(expanded()).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });
});
