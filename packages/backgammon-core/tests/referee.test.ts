import { describe, expect, it } from 'vitest';
import {
  allowedFor,
  applyRoll,
  chooseTurn,
  CHECKERS_PER_SIDE,
  createInitialState,
  createRng,
  currentLegalMoves,
  nextAiAction,
  offerDouble,
  opponent,
  playAction,
  playMove,
  respondDouble,
  shouldDouble,
  shouldTakeDouble,
  type Action,
  type GameState,
  type Player,
  type Refusal,
} from '../src/index.js';

const rolled = applyRoll(createInitialState('white'), [3, 1]);
const firstMove = currentLegalMoves(rolled)[0];
const midTurn = playMove(rolled, firstMove);
const doubled = offerDouble(createInitialState('white'));
const dropped = respondDouble(doubled, false);

const legal = (s: GameState): Action => {
  const [m] = currentLegalMoves(s);
  return { type: 'move', from: m.from, to: m.to, die: m.die };
};
/** No 6 was rolled, so this is never legal in `rolled`; elsewhere it is refused before legality is asked. */
const illegal: Action = { type: 'move', from: 23, to: 17, die: 6 };

const roll: Action = { type: 'roll' };
const undo: Action = { type: 'undo' };
const double: Action = { type: 'offerDouble' };
const take: Action = { type: 'respondDouble', accept: true };

type Row = [phase: string, state: GameState, player: Player, action: Action, expected: 'ok' | Refusal];

/*
 * Every phase, both players, every kind of action. The refusal is the first rule
 * broken, in the order the host has always checked them — it maps each one back
 * to the message a guest's test reads, so the order is part of the contract.
 */
const table: Row[] = [
  ['rolling', createInitialState('white'), 'white', roll, 'ok'],
  ['rolling', createInitialState('white'), 'white', double, 'ok'],
  ['rolling', createInitialState('white'), 'white', undo, 'nothingToUndo'],
  ['rolling', createInitialState('white'), 'white', illegal, 'cannotMoveNow'],
  ['rolling', createInitialState('white'), 'white', take, 'noDoubleToRespondTo'],
  ['rolling', createInitialState('white'), 'black', roll, 'notYourTurn'],
  ['rolling', createInitialState('white'), 'black', illegal, 'notYourTurn'],
  ['rolling', createInitialState('white'), 'black', undo, 'nothingToUndo'],
  ['rolling', createInitialState('white'), 'black', double, 'cannotDouble'],
  ['rolling', createInitialState('white'), 'black', take, 'noDoubleToRespondTo'],

  ['moving', rolled, 'white', roll, 'cannotRollNow'],
  ['moving', rolled, 'white', legal(rolled), 'ok'],
  ['moving', rolled, 'white', illegal, 'illegalMove'],
  ['moving', rolled, 'white', undo, 'nothingToUndo'],
  ['moving', rolled, 'white', double, 'cannotDouble'],
  ['moving', rolled, 'white', take, 'noDoubleToRespondTo'],
  ['moving', rolled, 'black', roll, 'notYourTurn'],
  ['moving', rolled, 'black', legal(rolled), 'notYourTurn'],
  ['moving', rolled, 'black', double, 'cannotDouble'],

  ['mid-turn', midTurn, 'white', undo, 'ok'],
  ['mid-turn', midTurn, 'black', undo, 'nothingToUndo'],

  ['doubleOffered', doubled, 'white', roll, 'cannotRollNow'],
  ['doubleOffered', doubled, 'white', illegal, 'cannotMoveNow'],
  ['doubleOffered', doubled, 'white', double, 'cannotDouble'],
  ['doubleOffered', doubled, 'white', take, 'notYourDoubleToAnswer'],
  ['doubleOffered', doubled, 'black', roll, 'notYourTurn'],
  ['doubleOffered', doubled, 'black', double, 'cannotDouble'],
  ['doubleOffered', doubled, 'black', take, 'ok'],
  ['doubleOffered', doubled, 'black', { type: 'respondDouble', accept: false }, 'ok'],

  ['gameOver', dropped, 'white', roll, 'cannotRollNow'],
  ['gameOver', dropped, 'white', illegal, 'cannotMoveNow'],
  ['gameOver', dropped, 'white', undo, 'nothingToUndo'],
  ['gameOver', dropped, 'white', double, 'cannotDouble'],
  ['gameOver', dropped, 'white', take, 'noDoubleToRespondTo'],
  ['gameOver', dropped, 'black', roll, 'notYourTurn'],
  ['gameOver', dropped, 'black', take, 'noDoubleToRespondTo'],
];

describe('the referee', () => {
  it.each(table)('%s: %s %j → %s', (_phase, state, player, action, expected) => {
    const ruling = playAction(state, player, action, createRng(1));
    expect(ruling.ok ? 'ok' : ruling.refusal).toBe(expected);
  });

  it('leaves the state it was handed untouched when it refuses', () => {
    const before = structuredClone(rolled);
    playAction(rolled, 'white', illegal);
    playAction(rolled, 'black', legal(rolled));
    expect(rolled).toEqual(before);
  });

  it('plays the engine’s own move, so whether it hits is not the caller’s to say', () => {
    // 6-5 from the opening: the back checker's 6 lands on an empty point.
    const s = applyRoll(createInitialState('white'), [6, 5]);
    const ruling = playAction(s, 'white', { type: 'move', from: 23, to: 17, die: 6 });
    expect(ruling.ok).toBe(true);
    if (ruling.ok) expect(ruling.state.played?.moves).toEqual([{ from: 23, to: 17, die: 6, hit: false }]);
  });

  it('draws on the rng for a roll and nothing else', () => {
    let draws = 0;
    const rng = () => {
      draws++;
      return 0.5;
    };
    playAction(rolled, 'white', legal(rolled), rng);
    playAction(createInitialState('white'), 'white', double, rng);
    expect(draws).toBe(0);
    playAction(createInitialState('white'), 'white', roll, rng);
    expect(draws).toBe(2);
  });
});

/** Play a seeded game between two AIs through the referee, calling `visit` on every state on the way. */
const playOut = (seed: number, visit: (s: GameState) => void): GameState => {
  const rng = createRng(seed);
  let s = createInitialState(seed % 2 === 0 ? 'white' : 'black');
  for (let step = 0; step < 2000 && s.phase !== 'gameOver'; step++) {
    visit(s);
    const actor = s.phase === 'doubleOffered' ? opponent(s.doubleOfferedBy ?? s.turn) : s.turn;
    const action = nextAiAction(s, actor);
    if (!action) throw new Error(`the AI on ${actor} had nothing to do in ${s.phase}`);
    const ruling = playAction(s, actor, action, rng);
    if (!ruling.ok) throw new Error(`the referee refused the AI's own ${action.type}: ${ruling.refusal}`);
    s = ruling.state;
  }
  visit(s);
  return s;
};

const checkers = (s: GameState, p: Player) =>
  s.board.points.reduce((n, c) => n + (p === 'white' ? Math.max(c, 0) : Math.max(-c, 0)), 0) +
  s.board.bar[p] +
  s.board.off[p];

describe('the record and the ruling', () => {
  // The record enables the controls and the ruling decides what they do; if the
  // two ever disagreed, a button would be lit that refuses, or one dark that the
  // referee would have accepted. Checked on every state of real games rather
  // than on hand-built ones, because the positions that matter are the ones play
  // actually reaches.
  it('never disagree, on any state of twenty seeded games', () => {
    let states = 0;
    for (let seed = 0; seed < 20; seed++) {
      const end = playOut(seed, (s) => {
        states++;
        for (const player of ['white', 'black'] as const) {
          const allowed = allowedFor(s, player);
          const ok = (action: Action) => playAction(s, player, action, createRng(seed)).ok;
          expect(ok(roll)).toBe(allowed.roll);
          expect(ok(double)).toBe(allowed.double);
          expect(ok(undo)).toBe(allowed.undo);
          expect(ok(take)).toBe(allowed.respond);
          for (const m of allowed.moves) expect(ok({ type: 'move', from: m.from, to: m.to, die: m.die })).toBe(true);
          if (allowed.moves.length === 0) expect(ok(illegal)).toBe(false);
        }
        expect(checkers(s, 'white')).toBe(CHECKERS_PER_SIDE);
        expect(checkers(s, 'black')).toBe(CHECKERS_PER_SIDE);
      });
      expect(end.phase).toBe('gameOver');
    }
    expect(states).toBeGreaterThan(1000);
  });
});

describe('nextAiAction', () => {
  it('has nothing to decide on the other player’s turn, or while its own double waits', () => {
    expect(nextAiAction(createInitialState('white'), 'black')).toBeNull();
    expect(nextAiAction(rolled, 'black')).toBeNull();
    expect(nextAiAction(doubled, 'white')).toBeNull();
    expect(nextAiAction(dropped, 'white')).toBeNull();
    expect(nextAiAction(dropped, 'black')).toBeNull();
  });

  it('answers a double offered to it the way the cube strategy says', () => {
    expect(nextAiAction(doubled, 'black')).toEqual({
      type: 'respondDouble',
      accept: shouldTakeDouble(doubled, 'black'),
    });
  });

  it('doubles or rolls on its own roll, as the cube strategy says', () => {
    const s = createInitialState('white');
    expect(nextAiAction(s, 'white')).toEqual(shouldDouble(s, 'white') ? { type: 'offerDouble' } : { type: 'roll' });
  });

  it('plays the first move of the turn it would choose', () => {
    const [m] = chooseTurn(rolled);
    expect(nextAiAction(rolled, 'white')).toEqual({ type: 'move', from: m.from, to: m.to, die: m.die });
  });
});
