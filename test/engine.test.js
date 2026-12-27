import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GERM, SINGLE, LEFT, RIGHT, TOP, BOTTOM,
  cell, colorOf, createEngine, kindOf, rng, unpackBoard,
} from '../public/engine.js';
import rules from '../editions/pills/rules.js';

const { Bottle, W, H, dropOnce, findRuns, makeBoard } = createEngine(rules);
const at = (x, y) => y * W + x;
const empty = () => new Array(W * H).fill(0);

function bottle(board, events = []) {
  const b = new Bottle({ seed: 1, level: 0, emit: (name, detail) => events.push([name, detail]) });
  b.board = board;
  b.germs = board.filter((c) => c && kindOf(c) === GERM).length;
  return b;
}
function run(b, until, limit = 5000) {
  while (!until() && limit--) b.step();
  assert.ok(limit > 0, 'ran out of ticks');
}

test('every level has the right germs and no starting matches', () => {
  for (let level = 0; level <= rules.maxLevel; level++) {
    for (let seed = 0; seed < 20; seed++) {
      const board = makeBoard(level, rng(seed));
      assert.equal(board.filter(Boolean).length, rules.germs(level));
      assert.equal(findRuns(board).length, 0);
    }
  }
});

test('runs need four, in either direction', () => {
  const board = empty();
  for (let x = 0; x < 3; x++) board[at(x, 15)] = cell(SINGLE, 0);
  assert.equal(findRuns(board).length, 0);
  board[at(3, 15)] = cell(GERM, 0);
  for (let y = 5; y < 10; y++) board[at(7, y)] = cell(SINGLE, 2);
  assert.deepEqual(findRuns(board).map((r) => [r.color, r.cells.length]), [[0, 4], [2, 5]]);
});

test('joined capsules fall together; germs float', () => {
  const board = empty();
  board[at(0, 10)] = cell(GERM, 0);
  board[at(2, 10)] = cell(LEFT, 0);
  board[at(3, 10)] = cell(RIGHT, 1);
  board[at(3, 15)] = cell(GERM, 1);
  board[at(5, 3)] = cell(TOP, 1);
  board[at(5, 4)] = cell(BOTTOM, 2);
  while (dropOnce(board));
  assert.ok(board[at(0, 10)]);
  assert.equal(kindOf(board[at(2, 14)]), LEFT);
  assert.equal(kindOf(board[at(3, 14)]), RIGHT);
  assert.equal(kindOf(board[at(5, 14)]), TOP);
  assert.equal(kindOf(board[at(5, 15)]), BOTTOM);
});

test('rotating goes full circle and nudges off the right wall', () => {
  const b = bottle(empty());
  b.move(0, 3);
  const start = { ...b.piece };
  for (let i = 0; i < 4; i++) b.press('cw');
  assert.deepEqual(b.piece, start);
  b.press('cw');
  while (b.move(1, 0));
  assert.equal(b.piece.x, 7);
  b.press('cw');
  assert.equal(b.piece.x, 6);
});

test('two lines at once report a combo, then play goes on', () => {
  const events = [];
  const board = empty();
  for (const y of [13, 14, 15]) {
    board[at(3, y)] = cell(SINGLE, 0);
    board[at(4, y)] = cell(SINGLE, 1);
  }
  board[at(0, 15)] = cell(GERM, 2);
  const b = bottle(board, events);
  Object.assign(b.piece, { a: 0, b: 1 });
  run(b, () => b.dropped === 2);
  assert.deepEqual(events.find(([n]) => n === 'combo')[1], [0, 1]);
  assert.equal(b.board.filter(Boolean).length, 1);
});

test('one line is not a combo, and its leftover half comes loose', () => {
  const events = [];
  const board = empty();
  for (const y of [13, 14, 15]) board[at(3, y)] = cell(SINGLE, 0);
  board[at(0, 15)] = cell(GERM, 2);
  const b = bottle(board, events);
  Object.assign(b.piece, { a: 0, b: 1 });
  run(b, () => b.dropped === 2);
  assert.ok(!events.some(([n]) => n === 'combo'));
  assert.equal(b.board[at(4, 15)], cell(SINGLE, 1));
});

test('clearing the last germ wins', () => {
  const board = empty();
  board[at(3, 15)] = cell(GERM, 0);
  for (const y of [13, 14]) board[at(3, y)] = cell(SINGLE, 0);
  const b = bottle(board);
  Object.assign(b.piece, { a: 0, b: 1 });
  run(b, () => b.over);
  assert.equal(b.over, 'cleared');
  assert.equal(b.germs, 0);
});

test('rain waits for the capsule to land, then falls as loose halves', () => {
  const board = empty();
  board[at(0, 15)] = cell(GERM, 2);
  const events = [];
  const b = bottle(board, events);
  Object.assign(b.piece, { a: 0, b: 1 });
  b.rainOn([0, 1, 2]);
  b.step();
  assert.equal(b.board.filter(Boolean).length, 1);
  run(b, () => b.dropped === 2);
  assert.equal(b.board.filter((c) => c && kindOf(c) === SINGLE).length, 3);
  assert.equal(b.pending.length, 0);
});

test('a blocked neck ends the round', () => {
  const board = empty();
  for (let y = 1; y < H; y++) board[at(3, y)] = cell(GERM, y % 3);
  const b = bottle(board);
  run(b, () => b.over);
  assert.equal(b.over, 'out');
});

test('random play keeps capsule halves paired and the germ count honest', () => {
  for (let seed = 0; seed < 60; seed++) {
    const b = new Bottle({ seed, level: seed % 21, speed: 2 });
    const random = rng(seed + 99);
    const actions = ['left', 'right', 'down', 'cw', 'ccw'];
    for (let i = 0; i < 20000 && !b.over; i++) {
      const action = actions[Math.floor(random() * 5)];
      if (random() < 0.2) b.press(action);
      if (random() < 0.2) b.release(action);
      if (random() < 0.001) b.rainOn([0, 1, 2, 0].slice(0, 2 + Math.floor(random() * 3)));
      b.step();
      b.board.forEach((c, j) => {
        if (!c) return;
        const want = { [LEFT]: [1, RIGHT], [RIGHT]: [-1, LEFT], [TOP]: [W, BOTTOM], [BOTTOM]: [-W, TOP] }[kindOf(c)];
        if (want) assert.equal(kindOf(b.board[j + want[0]]), want[1]);
      });
      assert.equal(b.board.filter((c) => c && kindOf(c) === GERM).length, b.germs);
    }
    assert.deepEqual(unpackBoard(b.snapshot().board), b.board);
    assert.ok(b.board.every((c) => !c || colorOf(c) < 3));
  }
});

test('speeds match the original: a step every tenth capsule, 49 at most', () => {
  for (const [speed, start, first, end] of [[0, 40, 38, 4], [1, 20, 19, 2], [2, 14, 13, 1]]) {
    let cues = 0;
    const b = new Bottle({ seed: 1, level: 0, speed, emit: (name) => { if (name === 'faster') cues++; } });
    assert.equal(b.gravity(), start);
    while (b.dropped < 8) b.spawn();
    assert.equal(b.gravity(), start);
    b.spawn(); // the tenth is now "next"
    assert.equal(b.gravity(), first);
    while (b.dropped < 600) b.spawn();
    assert.equal(b.gravity(), end);
    assert.equal(cues, 49);
  }
});

test('with speeding up turned off, the speed never changes', () => {
  const b = new Bottle({ seed: 1, level: 0, speed: 1, faster: false });
  while (b.dropped < 600) b.spawn();
  assert.equal(b.gravity(), 20);
});

test('wind is a challenge: off by default, and it only moves loose halves', () => {
  assert.equal(new Bottle({ seed: 1 }).snapshot().wind, undefined);
  const b = new Bottle({ seed: 1, level: 0, challenges: ['wind'] });
  b.board = empty();
  b.board[at(0, 15)] = cell(LEFT, 0);
  b.board[at(1, 15)] = cell(RIGHT, 1);
  b.board[at(5, 15)] = cell(SINGLE, 2);
  b.windDir = 1;
  b.piece = null;
  b.dropped = 8;
  assert.equal(b.snapshot().wind[1], 1);
  b.endTurn();
  while (b.dropped === 8) b.step();
  assert.deepEqual([0, 1, 5, 6].map((x) => b.board[at(x, 15)]), [cell(LEFT, 0), cell(RIGHT, 1), 0, cell(SINGLE, 2)]);
});
