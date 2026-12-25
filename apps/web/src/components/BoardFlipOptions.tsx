import { useBoardFlip, useIsBoardTurned, type BoardFlip } from '@/boardFlip';
import { CONTROL_BASE } from '@/components/Button';
import { cn } from '@/lib/cn';

/**
 * Drawn rather than typed: ↔ and ↕ are among the characters a phone is free to
 * show as emoji, a blue tile that takes no colour from the theme.
 */
const FlipIcon = ({ vertical }: { vertical: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={cn('size-6', vertical && 'rotate-90')}
  >
    <path d="M3 12h18M7 7l-5 5 5 5M17 7l5 5-5 5" />
  </svg>
);

/**
 * The two ways to turn the board round, each an arrow pointing the way it flips on
 * the screen being looked at. The words are only spoken: written out, "à
 * l'horizontale" took a line each to say what the arrow shows.
 *
 * On a portrait phone the frame is a quarter turn round, so its long axis is the
 * vertical one there and each arrow drives the other axis. What is stored is the
 * frame's axis, so rotating the phone turns the same board rather than rearranging
 * it, and the lit arrow changes with it.
 */
export const BoardFlipOptions = () => {
  const { flip, setFlip } = useBoardFlip();
  const turned = useIsBoardTurned();
  const options: { axis: keyof BoardFlip; vertical: boolean; name: string }[] = [
    { axis: turned ? 'y' : 'x', vertical: false, name: 'Inverser à l’horizontale' },
    { axis: turned ? 'x' : 'y', vertical: true, name: 'Inverser à la verticale' },
  ];

  return (
    <div role="group" aria-label="Sens du plateau" className="flex items-center gap-2 pl-2">
      <span aria-hidden="true" className="mr-auto pr-1 text-sm font-semibold text-muted">
        Inverser
      </span>
      {options.map(({ axis, vertical, name }) => (
        <button
          key={name}
          type="button"
          onClick={() => setFlip({ ...flip, [axis]: !flip[axis] })}
          aria-label={name}
          aria-pressed={flip[axis]}
          title={name}
          className={cn(
            CONTROL_BASE,
            'min-w-11 rounded-md',
            flip[axis] ? 'bg-accent text-accent-fg' : 'bg-neutral text-neutral-fg hover:bg-neutral-hover',
          )}
        >
          <FlipIcon vertical={vertical} />
        </button>
      ))}
    </div>
  );
};
