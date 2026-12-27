import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { GERM, SINGLE, LEFT, RIGHT, cell, createEngine, kindOf, rng } from '../public/engine.js';
import rules from '../editions/clouds/rules.js';
import { createGameServer } from '../server.js';

const { Bottle, W, H, blow, findRuns, makeBoard } = createEngine(rules);
const at = (x, y) => y * W + x;
const empty = () => new Array(W * H).fill(0);
const kite = (color) => cell(SINGLE, color);

test('every level has the right clouds and no starting matches', () => {
  for (let level = 0; level <= rules.maxLevel; level++) {
    for (let seed = 0; seed < 20; seed++) {
      const board = makeBoard(level, rng(seed));
      assert.equal(board.filter(Boolean).length, rules.germs(level));
      assert.equal(findRuns(board).length, 0);
      assert.ok(board.slice(0, W * 3).every((c) => !c), 'room at the top');
    }
  }
});

test('wind moves only the top kite of each column, one step', () => {
  const board = empty();
  board[at(2, 13)] = kite(0);
  board[at(2, 14)] = kite(1);
  blow(board, 1);
  assert.equal(board[at(3, 13)], kite(0));
  assert.equal(board[at(2, 14)], kite(1));
  assert.equal(board.filter(Boolean).length, 2);
});

test('wind stops at walls, neighbours and clouds, and moves a row together', () => {
  const board = empty();
  board[at(W - 1, 14)] = kite(0); // against the wall
  board[at(W - 2, 14)] = kite(1); // blocked by it
  board[at(0, 14)] = kite(2);
  board[at(1, 14)] = kite(0); // both have room, once the front one goes
  board[at(5, 10)] = cell(GERM, 1); // clouds never move
  board[at(5, 14)] = kite(2); // and shelter what is under them
  blow(board, 1);
  assert.deepEqual([W - 1, W - 2, 1, 2, 5].map((x) => board[at(x, 14)]), [kite(0), kite(1), kite(2), kite(0), kite(2)]);
  assert.equal(board[at(0, 14)], 0);
  assert.equal(board[at(5, 10)], cell(GERM, 1));
});

test('wind leaves joined pieces alone', () => {
  const board = empty();
  board[at(2, 14)] = cell(LEFT, 0);
  board[at(3, 14)] = cell(RIGHT, 1);
  assert.equal(blow(board, 1), false);
});

/** Steer nothing; just run until `count` pairs have appeared. */
function drop(b, count) {
  let limit = 20000;
  while (b.dropped < count && !b.over && limit--) {
    if (b.phase === 'fall') b.held.down = true;
    b.step();
  }
}

test('a pair separates when it lands', () => {
  const b = new Bottle({ seed: 1, level: 0 });
  b.board = empty();
  b.board[at(4, 14)] = cell(GERM, 0);
  b.board[at(0, 14)] = cell(GERM, 1);
  b.germs = 2;
  Object.assign(b.piece, { a: 1, b: 2 });
  drop(b, 2);
  assert.equal(b.board[at(4, 13)], kite(1));
  assert.equal(b.board[at(5, 14)], kite(2));
});

test('the forecast counts down, is the same for everyone, and comes true', () => {
  const gusts = [[], []];
  const games = gusts.map((log, i) => new Bottle({
    seed: 11, level: i * 3, speed: i, challenges: ['wind'], emit: (name, dir) => { if (name === 'gust') log.push(dir); },
  }));
  for (const b of games) {
    b.board = empty();
    b.board[at(0, 14)] = cell(GERM, 0);
    b.germs = 1;
    const forecast = [];
    while (b.dropped < 17) {
      const [dir, wait] = b.snapshot().wind;
      forecast.push(wait);
      const log = gusts[games.indexOf(b)], before = log.length;
      // Keep the sky clear so the round goes on.
      drop(b, b.dropped + 1);
      if (wait === 1) assert.deepEqual(log.slice(before), [dir]);
      else assert.equal(log.length, before);
      b.board = empty();
      b.board[at(0, 14)] = cell(GERM, 0);
    }
    assert.deepEqual(forecast, [8, 7, 6, 5, 4, 3, 2, 1, 8, 7, 6, 5, 4, 3, 2, 1]);
  }
  assert.deepEqual(gusts[0], gusts[1]);
});

test('without wind, nothing blows and there is no forecast', () => {
  const events = [];
  const b = new Bottle({ seed: 11, level: 0, emit: (name) => events.push(name) });
  drop(b, 12);
  assert.ok(b.dropped >= 9 && !events.includes('gust'));
  assert.equal(b.snapshot().wind, undefined);
});

test('two lines made by the wind count as a combo', () => {
  const events = [];
  const b = new Bottle({ seed: 1, level: 0, challenges: ['wind'], emit: (n, d) => events.push([n, d]) });
  b.board = empty();
  b.board[at(0, 5)] = cell(GERM, 2);
  for (const y of [12, 13, 14]) {
    b.board[at(6, y)] = kite(0);
    b.board[at(9, y)] = kite(1);
  }
  b.board[at(7, 12)] = cell(GERM, 2); // keeps the first stack from being blown over
  b.board[at(5, 11)] = kite(0); // each is about to be blown onto a stack
  b.board[at(8, 11)] = kite(1);
  b.germs = 2;
  b.windDir = 1;
  b.piece = null;
  b.dropped = 8;
  b.endTurn();
  while (b.dropped === 8) b.step();
  assert.deepEqual(events.filter(([n]) => n === 'combo').map(([, d]) => d.sort()), [[0, 1]]);
});

test('random play never loses track of the clouds', () => {
  for (let seed = 0; seed < 60; seed++) {
    const b = new Bottle({ seed, level: seed % 16, speed: 2, challenges: seed % 2 ? ['wind'] : [] });
    const random = rng(seed + 99);
    const actions = ['left', 'right', 'down', 'cw', 'ccw'];
    for (let i = 0; i < 20000 && !b.over; i++) {
      const action = actions[Math.floor(random() * 5)];
      if (random() < 0.2) b.press(action);
      if (random() < 0.2) b.release(action);
      if (random() < 0.001) b.rainOn([0, 1, 2, 0].slice(0, 2 + Math.floor(random() * 3)));
      b.step();
      assert.equal(b.board.filter((c) => c && kindOf(c) === GERM).length, b.germs);
    }
    assert.ok(b.over, 'the round ends');
  }
});

test('the storm cloud server is all clouds, and plays by its own rules', async (t) => {
  const app = await createGameServer({ edition: 'clouds' });
  app.http.listen(0);
  await once(app.http, 'listening');
  t.after(() => { for (const s of app.sockets.clients) s.terminate(); app.http.close(); });
  const { port } = app.http.address();
  for (const path of ['', 'edition/rules.js', 'edition/look.js', 'edition/words.js', 'edition/skin.css', 'edition/icon.svg']) {
    const res = await fetch(`http://localhost:${port}/${path}`);
    assert.equal(res.status, 200, path);
    const text = await res.text();
    assert.doesNotMatch(text, /mario|\bnes\b|\bpill|capsule/i, path);
    if (!path) assert.doesNotMatch(text.replace(/<[^>]+>/g, ' '), /germ|bottle/i); // what people read
  }
  const inbox = [];
  const sockets = await Promise.all([1, 2].map(async () => {
    const s = new WebSocket(`ws://localhost:${port}`);
    s.on('message', (d) => inbox.push([s, JSON.parse(d)]));
    await once(s, 'open');
    return s;
  }));
  const until = async (find) => {
    for (let i = 0; i < 200; i++) {
      const hit = inbox.find(([s, m]) => find(s, m));
      if (hit) return hit[1];
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('timed out');
  };
  const say = (s, m) => s.send(JSON.stringify(m));
  say(sockets[0], { t: 'join' });
  const { code, seats } = await until((s, m) => m.t === 'room');
  assert.equal(seats[0].level, rules.defaultLevel);
  assert.deepEqual(seats[0].challenges, []);
  say(sockets[1], { t: 'join', room: code });
  await until((s, m) => s === sockets[1] && m.t === 'room');
  say(sockets[0], { t: 'set', seat: 1, prefs: { ready: true } });
  say(sockets[1], { t: 'set', seat: 2, prefs: { ready: true } });
  await until((s, m) => m.t === 'start');
  const snapshot = new Bottle({ seed: 3, challenges: ['wind'] }).snapshot();
  say(sockets[0], { t: 'board', seat: 1, snapshot: { ...snapshot, wind: [2, 1] } });
  say(sockets[0], { t: 'board', seat: 1, snapshot });
  const got = await until((s, m) => s === sockets[1] && m.t === 'board');
  assert.deepEqual(got.snapshot, snapshot);
});
