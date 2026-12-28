import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createGameServer } from '../server.js';
import { createEngine } from '../public/engine.js';
import rules from '../editions/pills/rules.js';

const { Bottle } = createEngine(rules);

let app, port;
before(async () => {
  app = await createGameServer({ readyMs: 300, decideMs: 300, holdMs: 400 });
  app.http.listen(0);
  await once(app.http, 'listening');
  port = app.http.address().port;
});
after(() => {
  for (const s of app.sockets.clients) s.terminate();
  app.http.close();
});

async function connect(join) {
  const socket = new WebSocket(`ws://localhost:${port}`);
  const inbox = [], all = [];
  const waiting = [];
  socket.on('message', (data) => {
    inbox.push(JSON.parse(data));
    all.push(inbox.at(-1));
    for (const check of [...waiting]) check();
  });
  await once(socket, 'open');
  const client = {
    socket, inbox, all,
    send: (m) => socket.send(JSON.stringify(m)),
    until: (match) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out; got ${JSON.stringify(inbox.slice(-3))}`)), 2000);
      const check = () => {
        const i = inbox.findIndex(match);
        if (i < 0) return;
        clearTimeout(timer);
        waiting.splice(waiting.indexOf(check), 1);
        resolve(inbox.splice(0, i + 1).at(-1));
      };
      waiting.push(check);
      check();
    }),
  };
  client.send({ t: 'join', ...join });
  return client;
}
const room = (check = () => true) => (m) => m.t === 'room' && check(m);

/** One connection per entry in `rain`, all started. */
async function game(rain) {
  const clients = [];
  let code;
  for (const r of rain) {
    const c = await connect({ room: code, seats: [{ rain: r }] });
    code = (await c.until(room())).code;
    clients.push(c);
  }
  clients.forEach((c, i) => c.send({ t: 'set', seat: i + 1, prefs: { ready: true } }));
  await Promise.all(clients.map((c) => c.until((m) => m.t === 'start')));
  return clients;
}

test('serves the page but nothing outside it', async () => {
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);
  assert.equal((await fetch(`http://localhost:${port}/server.js`)).status, 404);
});

test('an unknown code is refused; a ninth player is refused', async () => {
  const lost = await connect({ room: 'ZZZZ' });
  assert.match((await lost.until((m) => m.t === 'error')).message, /no room/);
  const host = await connect({ seats: [{}, {}, {}, {}] });
  const { code, seats } = await host.until(room());
  assert.equal(seats.length, 4);
  host.send({ t: 'add' }); // no keys left on that device
  assert.equal((await host.until(room())).seats.length, 4);
  const friends = await connect({ room: code, seats: [{}, {}, {}, {}] });
  assert.equal((await friends.until(room())).seats.length, 8);
  const ninth = await connect({ room: code });
  assert.match((await ninth.until((m) => m.t === 'error')).message, /is full/);
});

test('one player cannot start alone; two ready players share a seed', async () => {
  const a = await connect({});
  const { code } = await a.until(room());
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  await a.until(room((m) => m.seats[0].ready && m.phase === 'lobby'));
  const b = await connect({ room: code });
  await b.until(room());
  b.send({ t: 'set', seat: 2, prefs: { ready: true } });
  const [x, y] = await Promise.all([a, b].map((c) => c.until((m) => m.t === 'start')));
  assert.equal(x.seed, y.seed);
});

test('starting a round describes the room once', async () => {
  const a = await connect({});
  const { code } = await a.until(room());
  const b = await connect({ room: code });
  await a.until(room((m) => m.seats.length === 2));
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  await a.until(room((m) => m.seats[0].ready));
  b.send({ t: 'set', seat: 2, prefs: { ready: true } });
  b.send({ t: 'combo', seat: 2, colors: [0, 1] }); // its rain comes after anything about the start
  await a.until((m) => m.t === 'rain');
  assert.deepEqual(a.all.slice(-3).map((m) => m.t), ['room', 'start', 'rain']);
});

test('rain takes turns and skips anyone with an umbrella', async () => {
  const [a, , c] = await game([true, false, true, true]);
  for (let i = 0; i < 4; i++) a.send({ t: 'combo', seat: 1, colors: [0, 1] });
  const hit = [];
  for (let i = 0; i < 4; i++) hit.push((await c.until((m) => m.t === 'rain')).to);
  assert.deepEqual(hit, [3, 4, 3, 4]);
});

test('an umbrella keeps its owner dry, but their clears still rain on others', async () => {
  const [a, b] = await game([false, true]);
  b.send({ t: 'combo', seat: 2, colors: [0, 1] }); // nobody to rain on
  b.send({ t: 'set', seat: 2, prefs: { name: 'Bo' } });
  await a.until(room((m) => m.seats[1].name === 'Bo'));
  assert.ok(!a.inbox.some((m) => m.t === 'rain') && !b.inbox.some((m) => m.t === 'rain'));
  a.send({ t: 'combo', seat: 1, colors: [0, 1] });
  assert.deepEqual(await b.until((m) => m.t === 'rain'), { t: 'rain', from: 1, to: 2, colors: [0, 1] });
});

test('the round runs until everyone is done, and first to clear wins', async () => {
  const [a, b, c] = await game([true, true, true]);
  b.send({ t: 'end', seat: 2, how: 'cleared' });
  assert.equal((await a.until(room((m) => m.seats[1].status === 'cleared'))).phase, 'playing');
  a.send({ t: 'end', seat: 1, how: 'cleared' });
  await a.until(room((m) => m.seats[0].status === 'cleared'));
  c.send({ t: 'end', seat: 3, how: 'out' });
  const done = await a.until(room((m) => m.phase === 'lobby'));
  assert.deepEqual(done.seats.map((s) => [s.place, s.wins]), [[2, 0], [1, 1], [null, 0]]);
});

test('leaving mid-round does not strand the others', async () => {
  const [a, b] = await game([true, true]);
  a.send({ t: 'pause', on: true });
  await b.until(room((m) => m.paused));
  a.socket.close();
  const done = await b.until(room((m) => m.seats.length === 1));
  assert.deepEqual([done.paused, done.phase, done.seats[0].status, done.seats[0].wins], [false, 'playing', 'deciding', 1]);
});

test('boards relay when valid; nobody can act for another seat', async () => {
  const [a, b] = await game([true, true]);
  const snapshot = new Bottle({ seed: 3, level: 20 }).snapshot();
  a.send({ t: 'board', seat: 2, snapshot });
  a.send({ t: 'board', seat: 1, snapshot: { ...snapshot, board: 'nope' } });
  a.send({ t: 'end', seat: 2, how: 'out' });
  a.send({ t: 'board', seat: 1, snapshot });
  const got = await b.until((m) => m.t === 'board');
  assert.deepEqual(got, { t: 'board', seat: 1, snapshot });
});

test('garbage input does not take the server down', async () => {
  const a = await connect({});
  await a.until(room());
  for (const junk of ['{', 'null', '[]', '{"t":"set"}', '{"t":"add","prefs":null}', '{"t":"join","seats":[null]}']) a.socket.send(junk);
  await a.until(room((m) => m.seats.length === 2));
});

test('a solo room starts with one player, and friends can still join', async () => {
  const a = await connect({ solo: true });
  const { code } = await a.until(room());
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  await a.until((m) => m.t === 'start');
  a.send({ t: 'end', seat: 1, how: 'cleared' });
  const done = await a.until(room((m) => m.phase === 'lobby' && m.seats[0].status === 'cleared'));
  assert.equal(done.seats[0].wins, 0);
  const b = await connect({ room: code });
  assert.equal((await b.until(room())).seats.length, 2);
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  assert.equal((await a.until(room((m) => m.seats[0].ready))).phase, 'lobby');
});

/** Three players, one left standing and asked to choose. */
async function lastStand() {
  const [a, b, c] = await game([true, false, true]);
  a.send({ t: 'end', seat: 1, how: 'out' });
  assert.equal((await b.until(room((m) => m.seats[0].status === 'out'))).phase, 'playing');
  c.send({ t: 'end', seat: 3, how: 'out' });
  const asked = await b.until(room((m) => m.seats[1].status === 'deciding'));
  assert.equal(asked.seats[1].wins, 1);
  assert.ok(asked.decidesIn > 0);
  return [a, b, c];
}
const result = ({ status, wins, place }) => [status, wins, place];

test('the last one standing wins and can end the round', async () => {
  const [a, b] = await lastStand();
  a.send({ t: 'decide', seat: 2, keepPlaying: true }); // not theirs to choose
  b.send({ t: 'decide', seat: 2, keepPlaying: false });
  const done = await b.until(room((m) => m.phase === 'lobby'));
  assert.deepEqual(result(done.seats[1]), ['survived', 1, 1]);
});

test('not choosing ends the round', async () => {
  const [a] = await lastStand();
  await a.until(room((m) => m.phase === 'lobby'));
});

for (const [how, status] of [['cleared', 'cleared'], ['out', 'survived']]) {
  test(`playing on until ${how} keeps the one win`, async () => {
    const [, b] = await lastStand();
    b.send({ t: 'decide', seat: 2, keepPlaying: true });
    await b.until(room((m) => m.seats[1].status === 'playing' && m.decidesIn === null));
    await new Promise((r) => setTimeout(r, 400)); // past the time to choose
    assert.ok(!b.inbox.some((m) => m.phase === 'lobby'));
    b.send({ t: 'end', seat: 2, how });
    const done = await b.until(room((m) => m.phase === 'lobby'));
    assert.deepEqual(result(done.seats[1]), [status, 1, 1]);
  });
}

test('if the last one standing leaves, the round ends', async () => {
  const [a, b] = await lastStand();
  b.socket.close();
  await a.until(room((m) => m.phase === 'lobby' && m.seats.length === 2));
});

test('if someone already cleared, the last player may still finish', async () => {
  const [a, b, c] = await game([true, true, true]);
  a.send({ t: 'end', seat: 1, how: 'cleared' });
  b.send({ t: 'end', seat: 2, how: 'out' });
  assert.equal((await c.until(room((m) => m.seats[1].status === 'out'))).phase, 'playing');
  c.send({ t: 'end', seat: 3, how: 'cleared' });
  const done = await c.until(room((m) => m.phase === 'lobby'));
  assert.deepEqual(done.seats.map((s) => s.wins), [1, 0, 0]);
});

test('two ready players start the clock, and the third sits out', async () => {
  const a = await connect({ seats: [{}, {}, {}] });
  await a.until(room());
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  assert.equal((await a.until(room((m) => m.seats[0].ready))).startsIn, null);
  a.send({ t: 'set', seat: 2, prefs: { ready: true } });
  assert.ok((await a.until(room((m) => m.seats[1].ready))).startsIn > 0);
  const begun = await a.until(room((m) => m.phase === 'playing'));
  assert.deepEqual(begun.seats.map((s) => s.status), ['playing', 'playing', 'waiting']);
  await a.until((m) => m.t === 'start');
});

test('undoing ready stops the clock', async () => {
  const a = await connect({ seats: [{}, {}, {}] });
  await a.until(room());
  for (const seat of [1, 2]) a.send({ t: 'set', seat, prefs: { ready: true } });
  await a.until(room((m) => m.startsIn !== null));
  a.send({ t: 'set', seat: 2, prefs: { ready: false } });
  await a.until(room((m) => m.startsIn === null));
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(!a.inbox.some((m) => m.t === 'start'));
});

test('the winner stays the winner after their computer goes to sleep', async () => {
  const [a, b] = await game([true, true]);
  a.send({ t: 'end', seat: 1, how: 'cleared' });
  await b.until(room((m) => m.seats[0].status === 'cleared'));
  a.socket.terminate();
  const alone = await b.until(room((m) => m.seats.length === 1));
  assert.equal(alone.seats[0].status, 'playing');
  b.send({ t: 'end', seat: 2, how: 'cleared' });
  const done = await b.until(room((m) => m.phase === 'lobby'));
  assert.deepEqual([done.winner.id, done.starters], [1, 2]);
  assert.deepEqual(result(done.seats[0]), ['cleared', 0, 2]);
});

test('coming back after a dropped connection keeps your wins, and only yours', async () => {
  const key = 'a-long-enough-private-key';
  const a = await connect({ key });
  const { code } = await a.until(room());
  const b = await connect({ room: code });
  await b.until(room());
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  b.send({ t: 'set', seat: 2, prefs: { ready: true } });
  await b.until((m) => m.t === 'start');
  a.send({ t: 'end', seat: 1, how: 'cleared' });
  await b.until(room((m) => m.seats[0].wins === 1));
  a.socket.terminate();
  await b.until(room((m) => m.seats.length === 1));
  const stranger = await connect({ room: code, key: 'someone-elses-private-key' });
  assert.equal((await stranger.until(room())).seats.at(-1).wins, 0);
  const again = await connect({ room: code, key });
  const { seats } = await again.until(room());
  assert.equal(seats.at(-1).wins, 1);
  assert.ok(!JSON.stringify(seats).includes(key));
});

test('each player picks their own challenges, before the round', async () => {
  const [a, b] = await game([true, true]);
  a.send({ t: 'set', seat: 1, prefs: { challenges: ['wind'] } }); // too late for this round
  a.send({ t: 'end', seat: 1, how: 'cleared' });
  b.send({ t: 'end', seat: 2, how: 'cleared' });
  const done = await a.until(room((m) => m.phase === 'lobby'));
  assert.deepEqual(done.seats.map((s) => s.challenges), [[], []]);
  a.send({ t: 'set', seat: 1, prefs: { challenges: ['wind', 'made-up', 'wind', 7] } });
  const set = await b.until(room((m) => m.seats[0].challenges.length));
  assert.deepEqual(set.seats.map((s) => s.challenges), [['wind'], []]);
});

const KEY = 'a-private-key-for-one-tab';
/** Ada, with a private key, mid-round with a friend. */
async function keyedGame() {
  const a = await connect({ key: KEY, seats: [{ name: 'Ada' }] });
  const { code } = await a.until(room());
  const b = await connect({ room: code, seats: [{ name: 'Bo' }] });
  await b.until(room());
  a.send({ t: 'set', seat: 1, prefs: { ready: true } });
  b.send({ t: 'set', seat: 2, prefs: { ready: true } });
  await b.until((m) => m.t === 'start');
  return { a, b, code };
}

test('a dropped player gets their seat back mid-round, with no ghost', async () => {
  const { a, b, code } = await keyedGame();
  a.socket.terminate();
  const gone = await b.until(room((m) => m.seats[0].away));
  assert.equal(gone.seats[0].status, 'playing');
  const again = await connect({ room: code, rejoin: true, kept: true, key: KEY, seats: [{ id: 1, name: 'Ada' }] });
  assert.equal((await again.until((m) => m.t === 'welcome')).resumed, true);
  const back = await b.until(room((m) => !m.seats[0].away));
  assert.deepEqual(back.seats.map((s) => [s.id, s.name, s.status]), [[1, 'Ada', 'playing'], [2, 'Bo', 'playing']]);
  again.send({ t: 'end', seat: 1, how: 'cleared' });
  assert.equal((await b.until(room((m) => m.winner))).winner.name, 'Ada');
  await new Promise((resolve) => setTimeout(resolve, 500)); // the old hold must not remove them later
  assert.equal(b.inbox.filter((m) => m.t === 'room').at(-1)?.seats.length ?? 2, 2);
});

test('coming back before the server notices the drop works too', async () => {
  const { b, code } = await keyedGame();
  const again = await connect({ room: code, rejoin: true, kept: true, key: KEY, seats: [{ id: 1 }] });
  assert.equal((await again.until((m) => m.t === 'welcome')).resumed, true);
  assert.equal((await again.until(room())).seats.length, 2);
  await b.until(room((m) => m.seats.length === 2 && m.seats[0].status === 'playing'));
});

test('nobody else can claim a held seat, and it is given up after a while', async () => {
  const { a, b, code } = await keyedGame();
  a.socket.terminate();
  await b.until(room((m) => m.seats[0].away));
  const thief = await connect({ room: code, rejoin: true, kept: true, key: 'someone-elses-private-key', seats: [{ id: 1 }] });
  assert.equal((await thief.until((m) => m.t === 'welcome')).resumed, undefined);
  const left = await b.until(room((m) => !m.seats.some((s) => s.id === 1)));
  assert.equal(left.winner.name, 'Bo');
});

test('leaving on purpose, or reloading, does not hold a seat', async () => {
  const first = await keyedGame();
  first.a.socket.close(1000);
  await first.b.until(room((m) => m.seats.length === 1));
  const second = await keyedGame();
  second.a.socket.terminate();
  await second.b.until(room((m) => m.seats[0].away));
  await connect({ room: second.code, rejoin: true, key: KEY, seats: [{ name: 'Ada' }] });
  const now = await second.b.until(room((m) => m.seats.some((s) => s.id === 3)));
  assert.deepEqual(now.seats.map((s) => s.id), [2, 3]);
});

test('a solo game carries on after the server restarts', async () => {
  const join = { room: 'QQQQ', rejoin: true, solo: true, key: KEY, seats: [{ id: 3, name: 'Ada', level: 5, speed: 2 }] };
  const a = await connect({ ...join, round: { germs: 10, score: 4200 } });
  assert.equal((await a.until((m) => m.t === 'welcome')).resumed, true);
  const { phase, seats: [seat] } = await a.until(room());
  assert.deepEqual([phase, seat.id, seat.status, seat.germs, seat.score, seat.speed], ['playing', 3, 'playing', 10, 4200, 2]);
  a.send({ t: 'end', seat: 3, how: 'out' });
  await a.until(room((m) => m.phase === 'lobby'));
  const odd = await connect({ ...join, room: 'QQQZ', round: { germs: 999, score: 1 } });
  assert.equal((await odd.until(room())).phase, 'lobby');
});

test('a page that lost its games starts fresh instead of resuming', async () => {
  const { a, code } = await keyedGame();
  a.socket.terminate();
  const again = await connect({ room: code, rejoin: true, key: KEY, seats: [{ id: 1, name: 'Ada' }] });
  assert.equal((await again.until((m) => m.t === 'welcome')).resumed, undefined);
  assert.deepEqual((await again.until(room((m) => m.seats.length === 2))).seats.map((s) => s.id), [2, 3]);
});

test('a solo game can be picked up even after its place was given up', async () => {
  const solo = { solo: true, key: KEY, seats: [{ name: 'Ada', level: 5 }] };
  const a = await connect(solo);
  const { code } = await a.until(room());
  const friend = await connect({ room: code });
  await friend.until(room());
  a.socket.close(1000);
  await friend.until(room((m) => m.seats.length === 1));
  friend.socket.close(1000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const back = await connect({ ...solo, room: code, rejoin: true, kept: true, seats: [{ id: 1, name: 'Ada', level: 5 }], round: { germs: 7, score: 500 } });
  assert.equal((await back.until((m) => m.t === 'welcome')).resumed, true);
  assert.equal((await back.until(room())).seats[0].germs, 7);
});
