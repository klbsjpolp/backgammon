import { useBoardFlip, useIsBoardTurned, type BoardFlip } from '@/boardFlip';
import { Checkbox } from '@/components/Checkbox';

/**
 * The two ways to turn the board round, named for what happens on the screen
 * being looked at. On a portrait phone the frame is a quarter turn round, so its
 * long axis is the vertical one there and each option drives the other axis.
 *
 * What is stored is the frame's axis, so rotating the phone turns the same board
 * rather than rearranging it — and the tick moves to the other word with it.
 */
export const BoardFlipOptions = () => {
  const { flip, setFlip } = useBoardFlip();
  const turned = useIsBoardTurned();
  const horizontal: keyof BoardFlip = turned ? 'y' : 'x';
  const vertical: keyof BoardFlip = turned ? 'x' : 'y';

  return (
    <div role="group" aria-label="Sens du plateau" className="flex flex-col items-start">
      <Checkbox checked={flip[horizontal]} onChange={(on) => setFlip({ ...flip, [horizontal]: on })}>
        Inverser à l’horizontale
      </Checkbox>
      <Checkbox checked={flip[vertical]} onChange={(on) => setFlip({ ...flip, [vertical]: on })}>
        Inverser à la verticale
      </Checkbox>
    </div>
  );
};
