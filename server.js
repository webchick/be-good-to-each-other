// Serves the page and runs the rooms. Each browser plays its own bottles and
// reports them; the server owns who is in a room, who rains on whom, and results.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { BURST, PIECES_PER_GUST, cell, germPoints } from './public/engine.js';
import { CHALLENGES } from './public/challenges.js';
import { openScores } from './scores.js';

const MAX_SEATS = 8;
const MAX_SEATS_EACH = 4; // on one device: there are four sets of keys
const MAX_ROOMS = 1000;
const MAX_REMEMBERED = 20; // departed players per room
const READY_MS = 30_000;
const DECIDE_MS = 20_000;
const MIN_ROUND_MS = 3000; // the countdown alone takes this long
const EMPTY_ROOM_MS = 5 * 60_000;
const HOLD_MS = 30_000; // how long a dropped player's round waits for them, when others are playing
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, no accidental words

const FILES = {
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/client.js': ['public/client.js', 'text/javascript; charset=utf-8'],
  '/engine.js': ['public/engine.js', 'text/javascript; charset=utf-8'],
  '/challenges.js': ['public/challenges.js', 'text/javascript; charset=utf-8'],
  '/render.js': ['public/render.js', 'text/javascript; charset=utf-8'],
};
const EDITION_FILES = {
  'rules.js': 'text/javascript; charset=utf-8',
  'look.js': 'text/javascript; charset=utf-8',
  'words.js': 'text/javascript; charset=utf-8',
  'skin.css': 'text/css; charset=utf-8',
  'icon.svg': 'image/svg+xml',
};

/** An edition is a folder in editions/ holding its rules, art, words and colours. */
async function loadEdition(name) {
  if (!/^[a-z]+$/.test(name)) throw new Error(`Not an edition name: ${name}`);
  const [rules, words] = await Promise.all(
    ['rules', 'words'].map(async (file) => (await import(`./editions/${name}/${file}.js`)).default),
  );
  const files = { ...FILES };
  for (const [file, type] of Object.entries(EDITION_FILES)) files[`/edition/${file}`] = [`editions/${name}/${file}`, type];
  return { rules, words, files };
}

/** index.html with the edition's {{words}} filled in. */
async function renderPage({ rules, words }) {
  const html = await readFile(new URL('public/index.html', import.meta.url), 'utf8');
  const each = (draw) => Object.entries(CHALLENGES).map(([id, { name, icon }]) => {
    if (!words.challenges[id]?.short || !words.challenges[id].full) throw new Error(`words.js doesn't describe this challenge: ${id}`);
    return draw(id, name, `<svg><use href="#${icon}"/></svg>`);
  }).join('');
  const values = {
    ...words,
    maxLevel: rules.maxLevel,
    challengeHelp: each((id, name, icon) => `<dt>${icon}${name}</dt><dd>${words.challenges[id].short}</dd>`),
    challengeSwitches: each((id, name, icon) => `<label class="challenge">${icon}<b>${name}</b><span id="about-${id}">${words.challenges[id].full}</span><input value="${id}" aria-label="${name}" aria-describedby="about-${id}" type="checkbox" role="switch"></label>`),
  };
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`index.html needs a word this edition lacks: ${key}`);
    return values[key];
  });
}

// Cells are packed as characters from '0' (empty) to the last kind and colour.
const BOARD_CHARACTERS = new RegExp(`^[0-${String.fromCharCode(48 + cell(BURST, 2))}]*$`);
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const isColors = (list, lo, hi) =>
  Array.isArray(list) && isInt(list.length, lo, hi) && list.every((c) => isInt(c, 0, 2));

/** Could someone have scored this? Browsers report their own scores, so rule out the impossible. */
export function believable({ score, speed, popped }) {
  let most = 0;
  for (let nth = 1; nth <= popped; nth++) most += germPoints(nth, speed); // all in one move
  return score % germPoints(1, speed) === 0 && score >= popped * germPoints(1, speed) && score <= most;
}

const cleanName = (name) =>
  typeof name === 'string' ? name.replace(/\p{C}/gu, '').trim().slice(0, 14) : '';

function cleanSnapshot(s, rules) {
  const { width, height } = rules;
  if (typeof s?.board !== 'string' || s.board.length !== width * height) return null;
  if (!BOARD_CHARACTERS.test(s.board)) return null;
  const piece = s.piece ?? null;
  if (piece !== null) {
    if (!Array.isArray(piece) || piece.length !== 5) return null;
    const [x, y, o, a, b] = piece;
    if (!isInt(x, 0, width - 1) || !isInt(y, 0, height - 1) || !isInt(o, 0, 3) || !isColors([a, b], 2, 2)) return null;
  }
  if (!isColors(s.next, 2, 2) || !isInt(s.germs, 0, rules.germs(rules.maxLevel)) || !isInt(s.pending, 0, 999)) return null;
  const score = s.score ?? 0; // a page opened before scoring existed doesn't send one
  if (!isInt(score, 0, 1e7)) return null;
  const snapshot = { board: s.board, piece, next: s.next, germs: s.germs, score, pending: s.pending };
  if (s.wind !== undefined) {
    if (!Array.isArray(s.wind) || s.wind.length !== 2) return null;
    const [dir, wait] = s.wind;
    if ((dir !== 1 && dir !== -1) || !isInt(wait, 0, PIECES_PER_GUST)) return null;
    snapshot.wind = [dir, wait];
  }
  return snapshot;
}

/** What a page says about the solo round it still has: null unless it makes sense. */
function cleanRound(round, seat, rules) {
  if (!isInt(seat.level, 0, rules.maxLevel) || !isInt(round?.germs, 0, rules.germs(seat.level)) || !isInt(round.score, 0, 1e7)) return null;
  return { germs: round.germs, score: round.score };
}

class Room {
  constructor(code, { rules, solo, readyMs, decideMs, holdMs, record }) {
    this.record = record; // called with each seat as its round ends
    this.code = code;
    this.rules = rules;
    this.solo = solo; // may start with one player; friends can still join
    this.readyMs = readyMs;
    this.decideMs = decideMs;
    this.holdMs = holdMs;
    this.clock = null; // running once enough players are ready but not all
    this.starters = 0;
    // Kept apart from the seats, so a winner who drops out has still won.
    this.winner = null;
    this.finishers = 0;
    this.pastWins = new Map(); // a departed player's key -> wins, in case they return
    this.members = new Set();
    this.seats = [];
    this.phase = 'lobby';
    this.paused = false;
    this.nextSeat = 1;
    this.emptySince = Date.now();
  }

  send(message) {
    const text = JSON.stringify(message);
    for (const socket of this.members) if (socket.readyState === 1) socket.send(text);
  }

  sync() {
    this.send({
      t: 'room', code: this.code, startsIn: this.clock ? Math.max(0, this.startsAt - Date.now()) : null,
      decidesIn: this.seats.some((s) => s.status === 'deciding') ? Math.max(0, this.decideBy - Date.now()) : null,
      winner: this.winner, starters: this.starters,
      solo: this.solo, phase: this.phase, paused: this.paused,
      seats: this.seats.map(({ id, owner, name, level, speed, faster, rain, challenges, ready, status, place, wins, germs, score }) =>
        ({ id, owner: owner.id, away: Boolean(owner.hold), name, level, speed, faster, rain, challenges, ready, status, place, wins, germs, score })),
    });
  }

  addSeat(owner, prefs = {}, wins = 0) {
    if (this.seats.length >= MAX_SEATS || this.seats.filter((s) => s.owner === owner).length >= MAX_SEATS_EACH) return;
    const id = this.nextSeat++;
    const seat = {
      id, owner, name: `Player ${id}`, level: this.rules.defaultLevel, speed: 1, faster: true, rain: true, challenges: [],
      ready: false, status: 'waiting', place: null, wins, germs: null, score: 0, rained: 0,
    };
    this.seats.push(seat);
    if (this.clock) this.startClock(); // give a newcomer the full time
    this.configure(seat, prefs);
  }

  configure(seat, prefs) {
    if (cleanName(prefs.name)) seat.name = cleanName(prefs.name);
    // The rest is fixed while this seat is mid-round.
    if (seat.status === 'playing' || seat.status === 'deciding') return;
    if (isInt(prefs.level, 0, this.rules.maxLevel)) seat.level = prefs.level;
    if (isInt(prefs.speed, 0, 2)) seat.speed = prefs.speed;
    if (typeof prefs.faster === 'boolean') seat.faster = prefs.faster;
    if (typeof prefs.rain === 'boolean') seat.rain = prefs.rain;
    if (Array.isArray(prefs.challenges)) seat.challenges = Object.keys(CHALLENGES).filter((id) => prefs.challenges.includes(id));
    if (typeof prefs.ready === 'boolean') seat.ready = prefs.ready;
  }

  /**
   * Call after anything that could end a round, start one, or run the get-ready clock.
   * Then tells everyone how the room is now.
   */
  update() {
    this.maybeEnd();
    if (this.phase === 'lobby' && this.checkReady()) return this.start();
    this.sync();
  }

  /** Whether everyone is ready. If only some are, the clock runs. */
  checkReady() {
    const ready = this.seats.filter((s) => s.ready).length;
    const enough = ready >= (this.solo && this.seats.length === 1 ? 1 : 2);
    if (enough && ready === this.seats.length) return true;
    if (!enough) this.stopClock();
    else if (!this.clock) this.startClock();
    return false;
  }

  startClock() {
    this.stopClock();
    this.startsAt = Date.now() + this.readyMs;
    this.clock = setTimeout(() => this.start(), this.readyMs);
  }

  stopClock() {
    clearTimeout(this.clock);
    this.clock = null;
  }

  /** Whoever is ready plays; anyone else sits this one out. */
  start() {
    this.stopClock();
    this.phase = 'playing';
    this.paused = false;
    this.startedAt = Date.now();
    this.starters = this.seats.filter((s) => s.ready).length;
    this.winner = null;
    this.finishers = 0;
    for (const s of this.seats) {
      Object.assign(s, s.ready
        ? { status: 'playing', germs: this.rules.germs(s.level), score: 0, rained: 0 }
        : { status: 'waiting', germs: null });
      s.ready = false;
      s.place = null;
    }
    this.sync();
    this.send({ t: 'start', seed: randomInt(2 ** 31) });
  }

  /** An umbrella keeps its owner dry, but their big clears still rain on others. */
  rain(from, colors) {
    const targets = this.seats.filter((s) => s !== from && s.rain && s.status === 'playing' && !s.owner.hold);
    if (!targets.length) return;
    const to = targets[from.rained++ % targets.length]; // take turns, so nobody is singled out
    this.send({ t: 'rain', from: from.id, to: to.id, colors });
  }

  end(seat, how) {
    if (seat.status !== 'playing') return;
    if (how === 'cleared') {
      seat.germs = 0;
      if (!seat.place) this.finish(seat);
    }
    // Someone who had already won as the last one standing keeps that win.
    seat.status = how === 'out' && seat.place ? 'survived' : how;
    this.record(seat, this);
    this.update();
  }

  /** Give a seat the next finishing place. The first one wins. */
  finish(seat) {
    seat.place = ++this.finishers;
    if (seat.place > 1) return;
    this.winner = { id: seat.id, name: seat.name };
    if (this.starters > 1) seat.wins++; // beating nobody isn't a win
  }

  maybeEnd() {
    if (this.phase !== 'playing') return;
    const left = this.seats.filter((s) => s.status === 'playing' || s.status === 'deciding');
    if (left.length === 1 && this.starters > 1 && !this.winner) {
      // The last one standing wins, then chooses whether to finish their bottle.
      this.finish(left[0]);
      left[0].status = 'deciding';
      this.paused = false;
      this.decideBy = Date.now() + this.decideMs;
      this.decision = setTimeout(() => this.decide(left[0], false), this.decideMs);
      return;
    }
    if (left.length) return;
    clearTimeout(this.decision);
    this.phase = 'lobby';
    this.paused = false;
  }

  decide(seat, keepPlaying) {
    if (seat.status !== 'deciding') return;
    clearTimeout(this.decision);
    seat.status = keepPlaying ? 'playing' : 'survived';
    if (!keepPlaying) this.record(seat, this);
    this.update();
  }

  /** The connection dropped without a goodbye. Mid-round, keep their place for a while. */
  drop(socket) {
    const midRound = this.seats.some((s) => s.owner === socket && (s.status === 'playing' || s.status === 'deciding'));
    // Someone else holding the same key means this player is already back.
    const back = [...this.members].some((m) => m !== socket && m.key === socket.key);
    if (!socket.key || !midRound || back) return this.leave(socket);
    this.members.delete(socket);
    if (!this.members.size) this.emptySince = Date.now();
    this.paused = false;
    // Playing alone keeps nobody waiting, so there's no hurry.
    socket.hold = setTimeout(() => this.leave(socket), this.starters === 1 ? EMPTY_ROOM_MS : this.holdMs);
    socket.hold.unref(); // don't keep a stopping server alive
    this.sync();
  }

  /** Hand a returning player the seats they had. ids are the seats their page remembers. */
  resume(socket, ids) {
    const seat = this.seats.find((s) => s.owner !== socket && s.owner.key === socket.key && ids.includes(s.id));
    if (!seat) return false;
    const old = seat.owner;
    clearTimeout(old.hold);
    this.members.delete(old);
    old.room = null; // the server may not have noticed yet that this one is dead
    old.terminate();
    for (const s of this.seats) if (s.owner === old) s.owner = socket;
    this.members.add(socket);
    return true;
  }

  /** A solo game outlives a server restart: the page still has it, so carry on from there. */
  restoreSolo(seat, { germs, score }) {
    this.phase = 'playing';
    this.starters = 1;
    this.startedAt = 0;
    Object.assign(seat, { status: 'playing', germs, score });
  }

  leave(socket) {
    clearTimeout(socket.hold);
    this.members.delete(socket);
    if (socket.key) {
      this.pastWins.set(socket.key, this.seats.filter((s) => s.owner === socket).map((s) => s.wins));
      if (this.pastWins.size > MAX_REMEMBERED) this.pastWins.delete(this.pastWins.keys().next().value);
    }
    this.seats = this.seats.filter((s) => s.owner !== socket);
    if (!this.members.size) this.emptySince = Date.now();
    this.paused = false; // whoever paused may be the one who left
    this.update();
  }
}

export async function createGameServer({ edition = 'pills', readyMs = READY_MS, decideMs = DECIDE_MS, minRoundMs = MIN_ROUND_MS, holdMs = HOLD_MS, familyKey, streamKey, databaseUrl } = {}) {
  const { rules, words, files } = await loadEdition(edition);
  await renderPage({ rules, words }); // fail now, not on the first visit, if a word is missing
  const rooms = new Map();

  // Only people with a board's link can see it or add to it. A new stream key starts a
  // new, empty board; the family's scores stay whatever its key is.
  const digest = (text) => createHash('sha256').update(String(text)).digest();
  const boards = [];
  if (familyKey) boards.push({ kind: 'family', id: 'family', key: digest(familyKey) });
  if (streamKey) boards.push({ kind: 'stream', id: `stream-${digest(streamKey).toString('hex').slice(0, 12)}`, key: digest(streamKey) });
  const scores = boards.length ? openScores(edition, databaseUrl) : null;
  const boardFor = (key) => boards.find((board) => timingSafeEqual(digest(key), board.key));

  async function record(seat, room) {
    const { id, owner, name, score, level, speed, challenges } = seat;
    const popped = rules.germs(level) - seat.germs;
    if (!owner.board || !score || Date.now() - room.startedAt < minRoundMs || !believable({ score, speed, popped })) return;
    try {
      const rank = await scores.add(owner.board.id, { name, score, level, speed, challenges: [...challenges] });
      if (owner.readyState === 1) owner.send(JSON.stringify({ t: 'scored', seat: id, rank }));
    } catch (error) {
      console.error('A score was not saved:', error.message);
    }
  }

  async function sendScores(req, res) {
    const reply = (status, body) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    // Pages opened before there were several boards say family, and forget their key if refused.
    const board = boardFor(req.headers['x-board'] ?? req.headers['x-family']);
    if (!board) return reply(403, {});
    try {
      reply(200, { board: board.kind, scores: await scores.top(board.id) });
    } catch (error) {
      console.error('The scores could not be read:', error.message);
      reply(503, {});
    }
  }
  let nextSocket = 1;

  const http = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/scores' && req.method === 'GET') return sendScores(req, res);
    const file = path === '/' ? [null, 'text/html; charset=utf-8'] : Object.hasOwn(files, path) && files[path];
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    try {
      const body = path === '/' ? await renderPage({ rules, words }) : await readFile(new URL(file[0], import.meta.url));
      res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' }).end(body);
    } catch {
      res.writeHead(500).end();
    }
  });

  const newCode = () => {
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (rooms.has(code));
    return code;
  };

  function join(socket, message) {
    if (socket.room) return;
    let code = typeof message.room === 'string' ? message.room.toUpperCase() : null;
    let room = code && rooms.get(code);
    const claimed = Array.isArray(message.seats) ? message.seats.slice(0, MAX_SEATS_EACH) : [];
    // The key is private to one browser tab, so only its owner can claim these seats and wins.
    if (typeof message.key === 'string' && message.key.length >= 16 && message.key.length <= 64) socket.key = message.key;
    socket.board = boardFor(message.board ?? message.family);
    if (room && socket.key && message.rejoin === true) {
      // kept: this page still has its games. Without them there's nothing to resume.
      if (message.kept === true && room.resume(socket, claimed.map((s) => s?.id))) {
        socket.room = room;
        socket.send(JSON.stringify({ t: 'welcome', you: socket.id, resumed: true }));
        return room.sync();
      }
      // They reloaded the page, so that round is gone. Don't leave its ghost behind.
      for (const { owner } of [...room.seats]) if (owner.hold && owner.key === socket.key) room.leave(owner);
    }
    // Rooms live in memory, so a reconnecting player may rebuild one after a restart.
    const mayCreate = !code || (message.rejoin === true && /^[A-Z]{4}$/.test(code));
    // The room may be gone, or empty because its player was away too long.
    const restoring = !room?.seats.length && message.rejoin === true && message.solo === true && claimed.length === 1
      && isInt(claimed[0]?.id, 1, 1e6) && cleanRound(message.round, claimed[0], rules);
    if (!room) {
      if (!mayCreate) return socket.send(JSON.stringify({ t: 'error', message: `There's no room called ${code.slice(0, 8)}. Check the code, or start a new room.` }));
      if (rooms.size >= MAX_ROOMS) return socket.send(JSON.stringify({ t: 'error', message: 'The server is full. Try again in a few minutes.' }));
      code ??= newCode();
      room = new Room(code, { rules, solo: message.solo === true, readyMs, decideMs, holdMs, record });
      rooms.set(code, room);
    }
    if (room.seats.length >= MAX_SEATS) return socket.send(JSON.stringify({ t: 'error', message: `Room ${code} is full. Try another code, or start a new room.` }));
    socket.room = room;
    room.members.add(socket);
    socket.send(JSON.stringify({ t: 'welcome', you: socket.id, ...(restoring && { resumed: true }) }));
    const seats = claimed.length ? claimed : [{}];
    if (restoring) room.nextSeat = claimed[0].id;
    const wins = room.pastWins.get(socket.key) ?? [];
    room.pastWins.delete(socket.key);
    seats.forEach((prefs, i) => room.addSeat(socket, { ...prefs, ready: false }, wins[i]));
    if (restoring) room.restoreSolo(room.seats[0], restoring);
    room.sync();
  }

  function handle(socket, message) {
    if (message.t === 'join') return join(socket, message);
    const { room } = socket;
    if (!room) return;
    if (message.t === 'add') {
      room.addSeat(socket, message.prefs ?? {});
      return room.sync();
    }
    if (message.t === 'pause') {
      if (room.phase !== 'playing' || typeof message.on !== 'boolean') return;
      room.paused = message.on;
      return room.sync();
    }
    const seat = room.seats.find((s) => s.id === message.seat && s.owner === socket);
    if (!seat) return;
    if (message.t === 'set') {
      room.configure(seat, message.prefs ?? {});
      room.update();
    } else if (message.t === 'remove') {
      if (room.seats.filter((s) => s.owner === socket).length < 2) return;
      room.seats = room.seats.filter((s) => s !== seat);
      room.update();
    } else if (message.t === 'decide') {
      room.decide(seat, message.keepPlaying === true);
    } else if (seat.status !== 'playing') {
      return;
    } else if (message.t === 'board') {
      const snapshot = cleanSnapshot(message.snapshot, rules);
      if (!snapshot) return;
      seat.germs = snapshot.germs;
      seat.score = snapshot.score;
      const text = JSON.stringify({ t: 'board', seat: seat.id, snapshot });
      for (const other of room.members) if (other !== socket && other.readyState === 1) other.send(text);
    } else if (message.t === 'combo') {
      if (isColors(message.colors, 2, 4)) room.rain(seat, message.colors);
    } else if (message.t === 'end') {
      if (message.how !== 'cleared' && message.how !== 'out') return;
      room.end(seat, message.how);
    }
  }

  const sockets = new WebSocketServer({ server: http, maxPayload: 4096 });
  sockets.on('connection', (socket) => {
    socket.id = nextSocket++;
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => {}); // 'close' always follows
    // Leaving and closing the page say goodbye (1000, 1001). A lost connection can't.
    socket.on('close', (code) => (code === 1000 || code === 1001 ? socket.room?.leave(socket) : socket.room?.drop(socket)));
    socket.on('message', (data) => {
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message && typeof message === 'object') handle(socket, message);
    });
  });

  const sweep = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!socket.alive) { socket.terminate(); continue; }
      socket.alive = false;
      socket.ping();
    }
    for (const [code, room] of rooms) {
      if (!room.members.size && Date.now() - room.emptySince > EMPTY_ROOM_MS) rooms.delete(code);
    }
  }, 10_000);
  http.on('close', () => { clearInterval(sweep); scores?.close(); });
  return { http, sockets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const edition = process.env.EDITION || 'pills';
  const databaseUrl = process.env.DATABASE_URL;
  const keyFrom = (name) => {
    const key = process.env[name];
    if (!key || key.length >= 16) return key;
    console.error(`${name} is too short to be private, so its high score board is off. Use 16 characters or more.`);
  };
  const familyKey = keyFrom('FAMILY_KEY'), streamKey = keyFrom('STREAM_KEY');
  const { http } = await createGameServer({ edition, familyKey, streamKey, databaseUrl });
  http.listen(port, () => {
    console.log(`Be Good to Each Other (${edition}) is running at http://localhost:${port}`);
    console.log(!familyKey && !streamKey ? 'High scores are off: FAMILY_KEY is not set.' : databaseUrl ? 'High scores are saved in the database.' : 'High scores only last until the server stops: DATABASE_URL is not set.');
    for (const nets of Object.values(networkInterfaces())) {
      for (const net of nets) {
        if (net.family === 'IPv4' && !net.internal) console.log(`  on your network: http://${net.address}:${port}`);
      }
    }
  });
}
