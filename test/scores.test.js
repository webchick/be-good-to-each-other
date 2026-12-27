import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { openScores } from '../scores.js';
import { believable, createGameServer } from '../server.js';
import { SINGLE, GERM, cell, createEngine, germPoints } from '../public/engine.js';
import rules from '../editions/pills/rules.js';

const { Bottle, W, H } = createEngine(rules);
const KEY = 'a-family-key-for-tests';
const entry = (name, score, more) => ({ name, score, level: 5, speed: 1, challenges: [], ...more });

test('each extra germ in a move doubles, up to the sixth, and speed multiplies', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => germPoints(n, 0)), [100, 200, 400, 800, 1600, 3200, 3200]);
  assert.equal(germPoints(2, 2), 600);
});

test('a bottle scores germs, not capsules, and starts over with each move', () => {
  const b = new Bottle({ seed: 1, level: 0, speed: 1 });
  const row = (kinds) => { kinds.forEach((kind, x) => { b.board[(H - 1) * W + x] = cell(kind, 0); }); };
  const turn = () => { const n = b.dropped; b.piece = null; b.resolve(); while (b.dropped === n && !b.over) b.step(); };
  b.board.fill(0);
  b.germs = 9;
  row([GERM, GERM, SINGLE, SINGLE]);
  turn();
  assert.equal(b.score, 200 + 400);
  row([SINGLE, SINGLE, SINGLE, SINGLE]);
  turn();
  assert.equal(b.score, 600);
  row([GERM, SINGLE, SINGLE, SINGLE]);
  turn();
  assert.equal(b.score, 800);
  assert.equal(b.snapshot().score, 800);
});

test('impossible scores are not believed', () => {
  assert.ok(believable({ score: 600, speed: 1, popped: 2 }));
  assert.ok(believable({ score: 400, speed: 1, popped: 2 }));
  assert.ok(!believable({ score: 800, speed: 1, popped: 2 })); // more than two germs can give
  assert.ok(!believable({ score: 200, speed: 1, popped: 2 })); // less than two must give
  assert.ok(!believable({ score: 450, speed: 1, popped: 2 }));
  assert.ok(!believable({ score: 100, speed: 0, popped: 0 }));
});

test('every score a real game can reach is believed', () => {
  for (let seed = 0; seed < 60; seed++) {
    const speed = seed % 3, level = seed % 21;
    const b = new Bottle({ seed, level, speed, challenges: seed % 2 ? ['wind'] : [] });
    for (let i = 0; i < 20000 && !b.over; i++) {
      if (i % 7 === 0) b.press(['left', 'right', 'cw', 'down'][(i * 31 + seed) % 4]);
      if (i % 11 === 0) for (const a of ['left', 'right', 'down']) b.release(a);
      b.step();
    }
    if (b.score) assert.ok(believable({ score: b.score, speed, popped: rules.germs(level) - b.germs }));
  }
});

async function checkBoard(open) {
  const scores = open('pills'), other = open('clouds');
  assert.deepEqual(await scores.top(), []);
  assert.equal(await scores.add(entry('Ada', 500)), 1);
  assert.equal(await scores.add(entry('Cy', 900, { speed: 2, challenges: ['wind'] })), 1);
  assert.equal(await scores.add(entry('Di', 500)), 3); // ties go to whoever was first
  assert.equal(await other.add(entry('Bo', 100)), 1); // each edition has its own board
  const top = await scores.top();
  assert.deepEqual(top.map((s) => s.name), ['Cy', 'Ada', 'Di']);
  assert.deepEqual(top[0], entry('Cy', 900, { speed: 2, challenges: ['wind'] }));
  for (let i = 0; i < 12; i++) await scores.add(entry("Robert'); --", 1000 + i));
  assert.equal((await scores.top()).length, 10);
  assert.equal(await scores.add(entry('Late', 10)), 16);
  await Promise.all([scores.close(), other.close()]);
}
test('the board in memory', () => checkBoard((edition) => openScores(edition)));

// Needs an empty database: TEST_DATABASE_URL=postgres://... npm test
const url = process.env.TEST_DATABASE_URL;
test('the board in Postgres, which outlives the server', { skip: !url }, async () => {
  // Several servers may meet the empty database at the same moment.
  const first = Array.from({ length: 6 }, () => openScores('pills', url));
  await Promise.all(first.map((s) => s.top()));
  await Promise.all(first.map((s) => s.close()));
  await checkBoard((edition) => openScores(edition, url));
  const again = openScores('clouds', url);
  assert.deepEqual((await again.top()).map((s) => s.name), ['Bo']);
  await again.close();
});

async function serve(options) {
  const app = await createGameServer({ readyMs: 300, minRoundMs: 0, ...options });
  app.http.listen(0);
  await once(app.http, 'listening');
  const { port } = app.http.address();
  return {
    read: (key) => fetch(`http://localhost:${port}/scores`, { headers: key ? { 'x-family': key } : {} }),
    /** Play one solo round that pops a germ, and resolve to every message received. */
    async play(family, cheat = {}) {
      const socket = new WebSocket(`ws://localhost:${port}`);
      const got = [];
      const say = (m) => socket.send(JSON.stringify(m));
      const until = async (type) => { while (!got.some((m) => m.t === type)) await once(socket, 'message'); };
      socket.on('message', (data) => got.push(JSON.parse(data)));
      await once(socket, 'open');
      say({ t: 'join', solo: true, family, seats: [{ name: 'Ada', level: 0, speed: 0 }] });
      say({ t: 'set', seat: 1, prefs: { ready: true } });
      await until('start');
      say({ t: 'board', seat: 1, snapshot: { ...new Bottle({ seed: 1, level: 0 }).snapshot(), germs: 3, score: 100, ...cheat } });
      say({ t: 'end', seat: 1, how: 'out' });
      await new Promise((resolve) => setTimeout(resolve, 60));
      socket.terminate();
      return got;
    },
    close() { for (const s of app.sockets.clients) s.terminate(); app.http.close(); },
  };
}

test('only the family can see the board or add to it', async () => {
  const site = await serve({ familyKey: KEY });
  assert.equal((await site.read()).status, 403);
  assert.equal((await site.read('a-family-key-for-tesTs')).status, 403);
  assert.ok(!(await site.play(undefined)).some((m) => m.t === 'scored'));
  assert.ok(!(await site.play('wrong')).some((m) => m.t === 'scored'));
  assert.deepEqual((await site.play(KEY)).find((m) => m.t === 'scored'), { t: 'scored', seat: 1, rank: 1 });
  assert.ok(!(await site.play(KEY, { score: 9_999_900 })).some((m) => m.t === 'scored'));
  assert.deepEqual((await (await site.read(KEY)).json()).scores, [entry('Ada', 100, { level: 0, speed: 0 })]);
  site.close();
});

test('a round shorter than the countdown does not count', async () => {
  const site = await serve({ familyKey: KEY, minRoundMs: 3000 });
  assert.ok(!(await site.play(KEY)).some((m) => m.t === 'scored'));
  site.close();
});

test('without a family key there is no board; without a database the game still runs', async () => {
  const off = await serve({});
  assert.equal((await off.read('undefined')).status, 403);
  off.close();
  const broken = await serve({ familyKey: KEY, databaseUrl: 'postgres://nobody@localhost:1/none' });
  const { error } = console;
  console.error = () => {};
  assert.equal((await broken.read(KEY)).status, 503);
  assert.ok((await broken.play(KEY)).some((m) => m.t === 'room' && m.seats[0].status === 'out'));
  console.error = error;
  broken.close();
});
