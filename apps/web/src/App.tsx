import { useCallback, useState } from 'react';
import { UpdateBanner, UpdateRequiredOverlay, UpdatedNotice, VersionLine } from '@/components/AppUpdates';
import { FullscreenButton } from '@/components/FullscreenButton';
import { HeaderMenu } from '@/components/HeaderMenu';
import { LocalPanel, SharedPanel } from '@/components/LocalPanel';
import { OnlinePanel } from '@/components/OnlinePanel';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { FullscreenContext } from '@/fullscreen';
import { HeaderSlotContext, type HeaderSlot } from '@/headerSlot';
import { cn } from '@/lib/cn';
import { loadMode, saveMode, type Mode } from '@/lib/savedMode';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { useAppUpdates } from '@/useAppUpdates';
import { useFullscreen } from '@/useFullscreen';

const MODE_LABEL: Record<Mode, string> = { local: "Contre l'IA", shared: 'Local', online: 'En ligne' };

export const App = () => {
  const [mode, setMode] = useState<Mode>(loadMode);
  const [isOnlineBusy, setIsOnlineBusy] = useState(false);
  /*
   * Whether the online panel currently has something to abandon — a room to
   * leave, a game in progress — as opposed to the plain "host or join" screen,
   * which has nothing. Deliberately not the same signal as `isOnlineBusy` above:
   * that one also covers `connecting`, which today offers no way to leave at all,
   * and conflating the two would make the menu's visibility a side effect of the
   * update-deferral logic rather than its own honest question.
   */
  const [hasOnlineLeaveAction, setHasOnlineLeaveAction] = useState(false);
  /*
   * A local game has something in the header menu for as long as it is in
   * progress; once it is over, "Nouvelle partie" moves out to stand next to the
   * result instead (see `LocalPanel`), and the menu has nothing left to open on.
   */
  const [hasLocalHeaderAction, setHasLocalHeaderAction] = useState(true);
  const hasLeaveAction = mode === 'online' ? hasOnlineLeaveAction : hasLocalHeaderAction;
  /*
   * The header hands the panels a slot for their abandon-the-game controls via
   * `HeaderMenu`, always in the same place — see `headerSlot.ts`.
   *
   * State rather than a `useRef`: the panel portals into this node, and a ref set
   * during commit does not re-render the consumer that has to read it.
   */
  const [headerSlot, setHeaderSlot] = useState<HeaderSlot | null>(null);
  /*
   * Read once, here, and handed down: fullscreen decides where two things are
   * *drawn* rather than how they look, and neither move is one CSS can make —
   * see `fullscreen.ts`.
   */
  const fullscreen = useFullscreen();
  // A local game is always live on screen. It survives a reload now — see
  // `savedGame.ts` — but one that fires on its own still pulls the board out from
  // under a hand halfway through a move; online only has something to lose once
  // a room is joined. Either way the update lands on the next deliberate start —
  // see `applyPendingUpdate`.
  const updates = useAppUpdates({ deferUpdate: mode !== 'online' || isOnlineBusy });
  const { applyUpdate, isUpdateAvailable, isUpdateRequired } = updates;

  /**
   * Starting a game is a lossless moment: whatever a reload would have discarded
   * is being discarded anyway. Returns true when the reload is under way, so the
   * caller drops the start it was about to perform.
   */
  const applyPendingUpdate = useCallback((): boolean => {
    if (!isUpdateAvailable && !isUpdateRequired) return false;
    applyUpdate();
    return true;
  }, [applyUpdate, isUpdateAvailable, isUpdateRequired]);

  /*
   * Drawn in the footer or in the header's third column — never in both.
   * Rendering it twice and hiding one with a media query would put a second
   * "Rechercher une mise à jour" in the accessible tree, which is the rule the
   * dice and the abandon buttons already follow.
   *
   * One *variable*, not one element across the move: the two positions differ,
   * so React rebuilds `VersionLine` on a fullscreen toggle and its "À jour"
   * flash is dropped if one is showing. That flash is two seconds of cosmetic
   * feedback about a check the player just ran by hand, so it is not worth
   * lifting state out of the component to preserve; the announcer that has to
   * survive a relocation is handled properly instead — see `TurnAnnouncer`.
   */
  const versionLine = (
    <VersionLine
      version={updates.currentVersion}
      isUpdateAvailable={updates.isUpdateAvailable}
      isChecking={updates.isChecking}
      onCheck={updates.checkNow}
      onUpdate={updates.applyUpdate}
    />
  );

  return (
    <ThemeProvider>
      <FullscreenContext.Provider value={fullscreen}>
        <div
          className={cn(
            'mx-auto flex min-h-full w-full max-w-3xl flex-col items-center gap-4 px-4 text-fg',
            // The page is `viewport-fit=cover`, so the home indicator is drawn over
            // its bottom, and on a home-screen install the top has the status bar's
            // glass edge effect to stay clear of — `--inset-top` in `index.css`.
            // Every variant below repeats both rather than using `py-*`: a
            // `max-sm:py-2` is emitted after the base `pb-[…]` and replaced it
            // outright, so the bottom inset the height budgets in `index.css`
            // subtract was never actually padded. Those budgets subtract both
            // for this reason.
            'pt-[calc(1rem+var(--inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))]',
            // The page is `viewport-fit=cover`, so in landscape the notch eats into
            // 100vw. It never used to matter — nothing came near the edge — but the
            // board now claims the width it is given, and would claim that too.
            'pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))]',
            // Every gap here is height the board does not get: on a phone the page
            // is scaled around the board, not the other way round.
            'max-sm:gap-2',
            'max-sm:pt-[calc(0.5rem+var(--inset-top))] max-sm:pb-[calc(0.5rem+env(safe-area-inset-bottom))]',
            'compact:max-w-none compact:gap-1',
            'compact:pt-[calc(0.25rem+var(--inset-top))] compact:pb-[calc(0.25rem+env(safe-area-inset-bottom))]',
            // Fullscreen leaves exactly one row outside the board — see the header
            // below, which takes the title and the version line onto the switches'
            // line — so the page's own gap is spent once rather than three times.
            'fullscreen:max-w-none fullscreen:gap-2',
            'fullscreen:pt-[calc(0.5rem+var(--inset-top))] fullscreen:pb-[calc(0.5rem+env(safe-area-inset-bottom))]',
          )}
        >
          {/*
           * Phones put the title and both switches on one line, and this row must
           * never become two: the portrait board budgets a fixed 19.875rem of page
           * chrome in `index.css`, so a second row is ~36px the board never gets
           * back and the controls under it fall past the fold.
           *
           * The French labels are wider than the English ones they replaced, which
           * spends the title's room rather than the board's — see below.
           *
           * Rather than tune the widths until they happen to fit — which depends on
           * the system font's metrics, so it can only ever be true of the phones you
           * measured — the row is nowrap and the title is the part that gives. It
           * needs `min-w-0` to be allowed to shrink at all (a flex item will not go
           * below its content otherwise), and then it ellipsises. Losing the tail of
           * a heading the browser tab already shows beats losing the board. On a
           * portrait phone it gave until three letters were left, and there it is
           * not drawn at all.
           *
           * Fullscreen makes the same row a three-column grid — title, switches,
           * version — because it is then the only thing outside the board, and the
           * two lines it absorbs are two lines the board gets. A grid rather than
           * `justify-between`, or the switches would only be centred on the page
           * when the title and the version happened to be the same width.
           */}
          <div
            className={cn(
              // `relative` so the theme panel can centre itself under the whole
              // row rather than hang off its trigger — see `ThemeSwitcher`.
              'relative flex w-full flex-col items-center gap-3',
              'max-sm:flex-row max-sm:justify-center max-sm:gap-2',
              'compact:flex-row compact:justify-between compact:gap-2',
              'fullscreen:grid fullscreen:grid-cols-[1fr_auto_1fr] fullscreen:items-center fullscreen:gap-3',
            )}
          >
            {/* Out of sight on a phone rather than out of the page: the tab and the
              home-screen icon already say where you are, and at 375px the row
              had room for "Bac…", which says nothing. A reader still lands on
              the heading. */}
            <header className="flex min-w-0 items-center max-sm:sr-only fullscreen:justify-self-start">
              <h1 className="min-w-0 truncate text-3xl font-bold tracking-tight text-heading compact:text-base fullscreen:text-xl">
                Backgammon
              </h1>
            </header>

            {/* Never the item that gives: without `shrink-0` the row stays one line
              but the mode buttons wrap their own labels instead, which costs the
              same height. `max-sm:gap-1` because the header menu (see `HeaderMenu`)
              is now a permanent fourth member of this row where a phone used to
              carry three — width handed back to the title wherever it is still
              drawn in this row, before it has to ellipsise. */}
            <div className="flex shrink-0 items-center gap-2 max-sm:gap-1">
              <div className="inline-flex rounded-lg bg-surface p-1 text-sm">
                {(['local', 'shared', 'online'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setMode(m);
                      saveMode(m);
                    }}
                    className={cn(
                      'touch-manipulation rounded-md px-4 py-1.5 font-semibold transition select-none',
                      'max-sm:px-2',
                      'compact:px-2 compact:py-0.5',
                      mode === m ? 'bg-accent text-accent-fg' : 'text-muted hover:text-fg',
                    )}
                  >
                    {MODE_LABEL[m]}
                  </button>
                ))}
              </div>

              <ThemeSwitcher />
              <FullscreenButton />

              {/*
               * Last in the row, so the switches beside it keep their position
               * whatever it currently holds. `HeaderMenu` itself renders nothing —
               * not even its trigger — while `hasLeaveAction` is false, for the
               * same reason an empty flex child used to be skipped: it would still
               * spend the row's `gap-2`.
               */}
              <HeaderMenu hasAction={hasLeaveAction} onSlotChange={setHeaderSlot} />
            </div>

            {/* Fullscreen's third column. `justify-self-end` also stops the `1fr`
              track stretching it, so the line stays its own width and the
              switches beside it stay on the page's centre. */}
            {fullscreen.isFullscreen && <div className="justify-self-end">{versionLine}</div>}
          </div>

          {updates.justUpdatedFrom && (
            <UpdatedNotice
              version={updates.currentVersion}
              previousVersion={updates.justUpdatedFrom}
              onDismiss={updates.dismissJustUpdated}
            />
          )}

          {updates.shouldShowUpdateBanner && (
            <UpdateBanner
              version={updates.latestVersion}
              onUpdate={updates.applyUpdate}
              onDismiss={updates.dismissUpdate}
            />
          )}

          {/* Null until `HeaderMenu` has somewhere to portal into — the panels keep
            their controls inline (in tests, mainly) until told otherwise. */}
          <HeaderSlotContext.Provider value={headerSlot}>
            {mode === 'local' ? (
              <LocalPanel applyPendingUpdate={applyPendingUpdate} onHeaderActionChange={setHasLocalHeaderAction} />
            ) : mode === 'shared' ? (
              <SharedPanel applyPendingUpdate={applyPendingUpdate} onHeaderActionChange={setHasLocalHeaderAction} />
            ) : (
              <OnlinePanel
                applyPendingUpdate={applyPendingUpdate}
                onBusyChange={setIsOnlineBusy}
                onLeaveActionChange={setHasOnlineLeaveAction}
              />
            )}
          </HeaderSlotContext.Provider>

          {/* A landscape phone has no height to give a footer; the same line is one
            rotation away, and an update that matters still banners itself.
            Fullscreen does not drop it — it moved up into the header row.

            A portrait phone drops it for the same reason. Its board is bound by
            the screen's length, so the line and the gap above it were 28px of
            board length, ~1.7px on every point, spent on a link that is used
            once in a while and is a quarter turn away. */}
          {!fullscreen.isFullscreen && <div className="w-full compact:hidden portrait-phone:hidden">{versionLine}</div>}

          {updates.isUpdateRequired && updates.minimumSupportedVersion && (
            <UpdateRequiredOverlay
              currentVersion={updates.currentVersion}
              minimumVersion={updates.minimumSupportedVersion}
              latestVersion={updates.latestVersion}
              onUpdate={updates.applyUpdate}
            />
          )}
        </div>
      </FullscreenContext.Provider>
    </ThemeProvider>
  );
};
