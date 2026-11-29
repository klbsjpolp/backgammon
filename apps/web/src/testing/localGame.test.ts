import { describe, expect, it } from 'vitest';
import { createInitialState, nextAiAction, rollDice } from '@backgammon/core';
import { riggedDice, scriptedAi } from './localGame';

// The hook's tests set up their boards with these, so a helper that rolled the
// wrong dice or never fell back to the real AI would pass them for the wrong reason.
describe('the local game test helpers', () => {
  it('rig every roll to the same two dice, however many are thrown', () => {
    const rng = riggedDice(6, 5);
    for (let i = 0; i < 3; i++) expect(rollDice(rng)).toEqual([6, 5]);
    expect(rollDice(riggedDice(1, 1))).toEqual([1, 1]);
  });

  it('script the AI where the script has an answer, and leave the rest to the real one', () => {
    const state = createInitialState('white');
    const ai = scriptedAi((_, player) => (player === 'black' ? { type: 'offerDouble' } : undefined));
    expect(ai(state, 'black')).toEqual({ type: 'offerDouble' });
    expect(ai(state, 'white')).toEqual(nextAiAction(state, 'white'));
  });
});
