import { TICKS_PER_SECOND, createEngine } from './engine.js';
import { CHALLENGES } from './challenges.js';
import rules from './edition/rules.js';
import words from './edition/words.js';
import { drawBottle, drawNext, drawParty } from './render.js';

const { Bottle } = createEngine(rules);
const $ = (id) => document.getElementById(id);
const STEP = 1000 / TICKS_PER_SECOND;
const SHOWER_MS = 900;
const RESULTS_MS = 7000;
const FLASH_MS = 3000;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// One set of keys per player sharing this device, in seat order.
const KEYS = [
  { label: '← ↓ → move, ↑ or / turn', map: { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'cw', Slash: 'ccw' } },
  { label: 'A S D move, W or Q turn', map: { KeyA: 'left', KeyD: 'right', KeyS: 'down', KeyW: 'cw', KeyQ: 'ccw' } },
  { label: 'J K L move, I or U turn', map: { KeyJ: 'left', KeyL: 'right', KeyK: 'down', KeyI: 'cw', KeyU: 'ccw' } },
  { label: 'Numpad 4 5 6 move, 8 or 7 turn', map: { Numpad4: 'left', Numpad6: 'right', Numpad5: 'down', Numpad8: 'cw', Numpad7: 'ccw' } },
];

const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ }
  },
};

/** The high score board this device plays for. A family key is stored as plain text. */
const LINK = 'family';
function boardLink() {
  const saved = store.get(LINK);
  return typeof saved === 'string' ? { kind: 'family', key: saved } : saved ?? { kind: 'family', key: undefined };
}

let socket, me, room, leaving = false;
let online = false;
let reclaiming = null; // my seats as they were when the connection dropped
let startAt = 0;
let decideEnds = null; // when the last one standing must have chosen
let zoomed = null;     // seat id being watched up close
let lobbyEnds = null; // when the get-ready clock runs out
const games = new Map();     // seat id -> Bottle played on this device
const snapshots = new Map(); // seat id -> latest snapshot from elsewhere
const showers = new Map();   // seat id -> when rain last hit
const lastSent = new Map();  // seat id -> { text, at }
const cards = new Map();     // seat id -> DOM
const MAX_SEATS = 8;
const crowded = () => room.seats.length > 4; // everyone else's board is drawn small

const mySeats = () => (room?.seats ?? []).filter((s) => s.owner === me);
const send = (message) => socket?.readyState === 1 && socket.send(JSON.stringify(message));

/* ---------- Sound ---------- */

let audio, soundOn = store.get('sound', true);
function tone(from, to, length, type = 'triangle', delay = 0) {
  if (!soundOn) return;
  if (audio?.state !== 'running') return;
  const at = audio.currentTime + delay;
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + length);
  gain.gain.setValueAtTime(0.12, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + length);
}
// iOS only lets sound start from inside a tap or key press.
for (const gesture of ['pointerup', 'touchend', 'keydown']) {
  addEventListener(gesture, () => {
    audio ??= new AudioContext();
    if (audio.state !== 'running') audio.resume();
  }, { passive: true });
}
const sounds = {
  faster: () => [392, 523, 698].forEach((f, i) => tone(f, f, 0.08, 'square', i * 0.07)),
  gust: () => [0, 0.12, 0.26].forEach((d, i) => tone(240 + i * 60, 520 + i * 90, 0.28, 'sine', d)),
  lock: () => tone(170, 110, 0.07),
  burst: (chain) => tone(420 + chain * 90, 700 + chain * 120, 0.16),
  rain: () => [0, 0.06, 0.13, 0.19].forEach((d, i) => tone(1100 - i * 130, 600 - i * 60, 0.09, 'sine', d)),
  cleared: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.22, 'triangle', i * 0.11)),
  out: () => tone(300, 90, 0.5),
};

/* ---------- Connection ---------- */

// Lets this tab reclaim its win count after a dropped connection.
function tabKey() {
  try {
    let key = sessionStorage.getItem('key');
    if (!key) {
      key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem('key', key);
    }
    return key;
  } catch { return undefined; }
}

function connect(join) {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  socket.onopen = () => send({ t: 'join', key: tabKey(), board: boardLink().key, ...join });
  socket.onmessage = ({ data }) => receive(JSON.parse(data));
  socket.onclose = () => {
    if (leaving) return;
    if (!room) return showError("Can't reach the game server. Check that it's running, then try again.");
    // Keep my games. They wait, paused, for the connection to come back.
    online = false;
    for (const bottle of games.values()) for (const action of ['left', 'right', 'down']) bottle.release(action);
    for (const id of ['paused', 'decide', 'zoom', 'results', 'helping', 'challenges', 'board']) if ($(id).open) $(id).close();
    if (!$('offline').open) $('offline').showModal();
    const seats = mySeats().length ? mySeats() : join.seats;
    reclaiming = seats;
    const again = { room: room.code, rejoin: true, kept: true, solo: room.solo, seats };
    const bottle = games.get(seats[0].id);
    // Enough to carry on a solo game if the server itself was restarted.
    if (bottle && seats.length === 1 && room.starters === 1 && seats[0].status === 'playing') again.round = { germs: bottle.germs, score: bottle.score };
    setTimeout(() => connect(again), 1500);
  };
}

function receive(message) {
  if (message.t === 'error') {
    socket.onclose = null;
    socket.close();
    goHome(message.message);
  } else if (message.t === 'welcome') {
    me = message.you;
    online = true;
    if ($('offline').open) $('offline').close();
    if (message.resumed) resumeGames();
    else games.clear();
    reclaiming = null;
  } else if (message.t === 'room') updateRoom(message);
  else if (message.t === 'start') startRound(message.seed);
  else if (message.t === 'scored') showRank(message);
  else if (message.t === 'board') snapshots.set(message.seat, message.snapshot);
  else if (message.t === 'rain') {
    games.get(message.to)?.rainOn(message.colors);
    showers.set(message.to, performance.now());
    const name = (id) => room.seats.find((s) => s.id === id)?.name ?? 'Someone';
    flash(`${name(message.from)} rained on ${name(message.to)}`);
  }
}

/** My seats are mine again. Tell the server anything it missed, then count back in. */
function resumeGames() {
  startAt = performance.now() + 3000;
  lastSent.clear();
  for (const { id, status } of reclaiming ?? []) {
    if (status !== 'playing') continue;
    const bottle = games.get(id);
    if (bottle) share(id, bottle, true);
    if (!bottle || bottle.over) send({ t: 'end', seat: id, how: bottle?.over ?? 'out' });
  }
}

/** A passing message. Anything newer in its place is left alone. */
let flashTimer;
function flash(text) {
  $('feed').textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    if ($('feed').textContent === text) $('feed').textContent = '';
  }, FLASH_MS);
}

function startRound(seed) {
  for (const id of ['results', 'helping', 'challenges', 'board']) if ($(id).open) $(id).close();
  ranks.clear();
  games.clear();
  snapshots.clear();
  showers.clear();
  lastSent.clear();
  held.clear();
  document.activeElement?.blur();
  startAt = performance.now() + 3000;
  $('feed').textContent = '';
  for (const seat of mySeats()) {
    const bottle = new Bottle({
      seed, level: seat.level, speed: seat.speed, faster: seat.faster, challenges: seat.challenges,
      emit(event, detail) {
        sounds[event]?.(detail);
        if (event === 'faster') flash(games.size > 1 ? `${seat.name} speeds up!` : 'Speeding up!');
        if (event === 'combo') send({ t: 'combo', seat: seat.id, colors: detail });
        if (event === 'cleared' || event === 'out') {
          share(seat.id, bottle, true);
          send({ t: 'end', seat: seat.id, how: event });
        }
      },
    });
    games.set(seat.id, bottle);
  }
}

function share(id, bottle, now = false) {
  const last = lastSent.get(id);
  const at = performance.now();
  if (!now && last && at - last.at < (crowded() ? 100 : 50)) return; // each one goes to everybody
  const snapshot = bottle.snapshot();
  const text = JSON.stringify(snapshot);
  if (text === last?.text) return;
  lastSent.set(id, { text, at });
  send({ t: 'board', seat: id, snapshot });
}

/* ---------- Home ---------- */

const showError = (text) => { $('error').textContent = text; };

function goHome(error = '') {
  room = null;
  games.clear();
  sessionStorage.removeItem('room');
  if ($('offline').open) $('offline').close();
  $('room').hidden = true;
  $('home').hidden = false;
  showError(error);
}

function enter(code, solo = false, rejoin = false) {
  const saved = store.get('seats', []);
  const seat = { ...saved[0], name: $('name').value };
  store.set('seats', [seat, ...saved.slice(1)]);
  showError('');
  connect({ room: code, solo, rejoin, seats: [seat] });
}

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  // Enter should do the obvious thing: join if a code is typed, otherwise start.
  if (e.submitter === $('create') && document.activeElement !== $('code')) enter();
  else joinTyped();
});
$('enter').addEventListener('click', joinTyped);
$('solo').addEventListener('click', () => enter(undefined, true));
function joinTyped() {
  const code = $('code').value.trim().toUpperCase();
  if (code.length === 4) enter(code);
  else showError('Room codes are four letters.');
}

/* ---------- Room ---------- */

function updateRoom(next) {
  const before = room;
  const wasPaused = room?.paused;
  const wasPlaying = room?.phase === 'playing';
  room = next;
  if (sessionStorage.getItem('room') !== room.code) sessionStorage.setItem('room', room.code);
  sessionStorage.setItem('solo', room.solo ? 'yes' : '');
  if (location.hash.slice(1) !== room.code) history.replaceState(null, '', `#${room.code}`);
  $('home').hidden = true;
  $('room').hidden = false;
  $('room-code').textContent = room.code;

  const playing = room.phase === 'playing';
  // Someone sitting a round out keeps the lobby layout, with its settings form.
  document.body.classList.toggle('playing', playing && mySeats().some((s) => s.status !== 'waiting'));
  document.body.classList.toggle('crowd', crowded());
  document.body.classList.toggle('watching', playing && !mySeats().some(inRound));
  $('seats').style.setProperty('--mine', mySeats().length || 1);
  $('seats').style.setProperty('--columns', Math.ceil((room.seats.length - mySeats().length) / 2) || 1);
  // Room for the forecast, on every board so they stay lined up.
  document.body.classList.toggle('windy', room.seats.some((s) => s.challenges.includes('wind')));
  const mineActive = mySeats().some((s) => s.status === 'playing');
  $('pause').hidden = !mineActive;
  if (playing && wasPaused && !room.paused) startAt = performance.now() + 2000;
  if (playing && room.paused && mineActive) { if (!$('paused').open) $('paused').showModal(); }
  else if ($('paused').open) $('paused').close();
  const wasCounting = lobbyEnds !== null;
  lobbyEnds = room.startsIn === null ? null : performance.now() + room.startsIn;
  if (wasPlaying && !playing) {
    $('feed').textContent = roundSummary();
  }
  updateLastStand(before);
  if (wasPlaying) updateResults(before);
  if (!playing && !wasPlaying) {
    $('feed').textContent = room.seats.length < 2 ? (room.solo ? 'Press “I\'m ready” to play solo.' : 'You need at least two players.')
      : lobbyEnds !== null ? 'Starting soon with whoever is ready.'
      : wasCounting || room.seats.every((s) => s.status === 'waiting') ? 'The round starts when everyone is ready.' : $('feed').textContent;
  }
  renderSeats();
  const mine = mySeats();
  if (mine.length) {
    const saved = store.get('seats', []);
    mine.forEach(({ name, level, speed, faster, rain, challenges }, i) => { saved[i] = { name, level, speed, faster, rain, challenges }; });
    store.set('seats', saved);
  }
}

/** The last one standing has won already; they choose whether to play on. */
function updateLastStand(before) {
  const was = (seat) => before?.seats.find((s) => s.id === seat.id)?.status;
  decideEnds = room.decidesIn === null ? null : performance.now() + room.decidesIn;
  const deciding = room.seats.find((s) => s.status === 'deciding');
  if (deciding && was(deciding) !== 'deciding') {
    $('feed').textContent = `${deciding.name} is the last one standing and wins!`;
    if (deciding.owner === me) sounds.cleared();
  }
  const resumed = room.seats.find((s) => s.status === 'playing' && was(s) === 'deciding');
  if (resumed) {
    startAt = performance.now() + 2000;
    $('feed').textContent = resumed.owner === me ? `You won! Now finish that ${words.bottle}.` : `${resumed.name} won and is playing on.`;
  }
  if (deciding?.owner === me) {
    $('decide').querySelector('h2').textContent = `${deciding.name} wins!`;
    if (!$('decide').open) $('decide').showModal();
  } else if ($('decide').open) $('decide').close();
  // Watching ends when the round does, or if that player leaves.
  if ($('zoom').open && (room.phase !== 'playing' || !canWatch(room.seats.find((s) => s.id === zoomed)))) $('zoom').close();
}

/** Everyone who played gets a moment with the result before the menu comes back. */
function updateResults(before) {
  const mine = mySeats();
  const { winner } = room; // they may have left since
  const winning = room.seats.find((s) => s.id === winner?.id);
  const youWon = winning?.owner === me;
  const name = youWon && mine.length === 1 ? 'You' : winner?.name;
  if (room.phase === 'lobby') {
    const played = room.seats.filter((s) => s.status !== 'waiting');
    if (!mine.some((s) => s.status !== 'waiting')) return; // sat this one out
    const solo = room.starters === 1;
    const allClear = played.every((s) => s.status === 'cleared');
    if (solo) {
      return allClear ? showResults('You did it!', `${words.allClear} ${points(played[0].score)}.`, [], true)
        : showResults('So close!', `Just ${played[0].germs} ${played[0].germs === 1 ? words.germ : words.germs} left. ${points(played[0].score)}.`, [], false);
    }
    const order = played.sort((a, b) => (a.place ?? 9) - (b.place ?? 9) || a.germs - b.germs);
    return showResults(winner ? `${name} won!` : 'Round over', allClear ? `And everyone cleared their ${words.bottle}!` : '', order, Boolean(winner));
  }
  // Won while others play on. Don't cover the screen if one of them is on this device.
  const justWon = youWon && winning.status === 'cleared' && before.seats.find((s) => s.id === winner.id)?.status === 'playing';
  if (justWon && !mine.some(inRound)) showResults(`${name} won!`, 'The others are still playing.', [], true, 'Watch them finish');
}

let resultsTimer;
function showResults(title, detail, order, party, button = 'Next round') {
  const el = $('results');
  el.querySelector('h2').textContent = title;
  el.querySelector('p').textContent = detail;
  el.querySelector('ol').replaceChildren(...order.map((seat) => {
    const row = document.createElement('li');
    const name = document.createElement('b');
    name.textContent = seat.name;
    row.append(name, `${resultText(seat)}${order.length > 4 ? ' · ' : '\n'}${points(seat.score)}`);
    return row;
  }));
  el.querySelector('.rank').textContent = rankText();
  el.querySelector('button').textContent = button;
  el.classList.toggle('party', party);
  el.classList.toggle('long', order.length > 4);
  if (!el.open) el.showModal();
  clearTimeout(resultsTimer);
  resultsTimer = setTimeout(() => el.close(), RESULTS_MS);
}
/* ---------- High scores ---------- */

const points = (n) => `${(n ?? 0).toLocaleString()} points`;
const TOP = 10;
const ranks = new Map(); // my seat id -> where this round's score landed on the board

function rankText() {
  return mySeats().filter((s) => ranks.get(s.id) <= TOP).map((s) => {
    const rank = ranks.get(s.id);
    const who = mySeats().length > 1 ? `${s.name}: ` : '';
    const { kind } = boardLink();
    return who + (rank === 1 ? `New ${kind} high score!` : `Number ${rank} on the ${kind} board!`);
  }).join('\n');
}
function showRank({ seat, rank }) {
  ranks.set(seat, rank);
  if ($('results').open) $('results').querySelector('.rank').textContent = rankText();
  else if (rank <= TOP) flash(rankText());
}

/** Resolves to the top scores, or throws. Also hides the board from anyone without its link. */
async function loadScores() {
  const reply = await fetch('/scores', { headers: { 'x-board': boardLink().key } });
  const refused = reply.status === 403;
  for (const button of document.querySelectorAll('.scores')) button.hidden = refused;
  if (refused) store.set(LINK, null);
  if (!reply.ok) throw Object.assign(new Error('No scores'), { refused });
  return (await reply.json()).scores;
}

async function showBoard() {
  const note = $('board-note'), table = $('board').querySelector('table');
  note.textContent = 'Loading…';
  table.hidden = true;
  const { kind } = boardLink();
  $('board-kind').textContent = kind;
  $('share').textContent = `Copy ${kind} link`;
  $('board').showModal();
  try {
    const list = await loadScores();
    note.textContent = list.length ? '' : 'No scores yet. Be the first!';
    table.hidden = !list.length;
    table.tBodies[0].replaceChildren(...list.map(scoreRow));
  } catch (error) {
    note.textContent = error.refused ? `Your ${kind} link has changed. Ask for the new one.` : "Can't load the scores right now. Try again in a minute.";
  }
}
function scoreRow({ name, score, speed, challenges }, i) {
  const row = document.createElement('tr');
  const cells = [i + 1, name, score.toLocaleString(), ['Slow', 'Medium', 'Fast'][speed]].map((text) => {
    const cell = document.createElement('td');
    cell.textContent = text;
    return cell;
  });
  const twists = document.createElement('td');
  for (const id of challenges) {
    if (!CHALLENGES[id]) continue; // since removed from the game
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${CHALLENGES[id].icon}`);
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', CHALLENGES[id].name);
    icon.append(use);
    twists.append(icon);
  }
  row.append(...cells, twists);
  return row;
}
for (const button of document.querySelectorAll('.scores')) button.addEventListener('click', showBoard);
$('share').addEventListener('click', () => copy($('share'), `${location.origin}${location.pathname}#${boardLink().kind}=${boardLink().key}`));

$('results').querySelector('button').addEventListener('click', () => $('results').close());

// Panels close with their X, their main button, Escape, or a click outside.
for (const panel of [$('helping'), $('challenges'), $('board')]) {
  for (const button of panel.querySelectorAll('.x, .primary')) button.addEventListener('click', () => panel.close());
  panel.addEventListener('click', (e) => {
    const box = panel.getBoundingClientRect();
    const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
    if (e.target === panel && !inside) panel.close();
  });
}
for (const button of document.querySelectorAll('.help')) button.addEventListener('click', () => $('helping').showModal());

// One panel explains the challenges and sets them for whichever player opened it.
let challenger = null; // seat id
const challengeInputs = [...$('challenges').querySelectorAll('input')];
function renderChallenges() {
  const seat = mySeats().find((s) => s.id === challenger);
  if (!seat) return $('challenges').close();
  $('challenger').textContent = mySeats().length > 1 ? seat.name : 'you';
  for (const input of challengeInputs) input.checked = seat.challenges.includes(input.value);
}
for (const input of challengeInputs) {
  input.addEventListener('change', () => {
    send({ t: 'set', seat: challenger, prefs: { challenges: challengeInputs.filter((i) => i.checked).map((i) => i.value) } });
  });
}

const inRound = (seat) => seat?.status === 'playing' || seat?.status === 'deciding';
const canWatch = (seat) => inRound(seat) && seat.owner !== me && !mySeats().some(inRound);

function decide(keepPlaying) {
  const seat = mySeats().find((s) => s.status === 'deciding');
  if (seat) send({ t: 'decide', seat: seat.id, keepPlaying });
}
$('keep').addEventListener('click', () => decide(true));
$('finish').addEventListener('click', () => decide(false));
$('decide').addEventListener('cancel', (e) => e.preventDefault());
$('unzoom').addEventListener('click', () => $('zoom').close());
$('zoom').addEventListener('click', (e) => { if (e.target === $('zoom')) $('zoom').close(); }); // the backdrop
$('zoom').addEventListener('close', () => { zoomed = null; });

function roundSummary() {
  const survivor = room.seats.find((s) => s.status === 'survived');
  if (survivor) return `${survivor.name} is the last one standing and wins!`;
  if (room.starters === 1 && room.seats.length) return room.seats[0].status === 'cleared' ? `You cleared every ${words.germ}!` : 'So close. Have another go?';
  const { winner } = room;
  if (room.seats.length > 1 && room.seats.every((s) => s.status === 'cleared')) return `Everyone cleared their ${words.bottle}! ${winner?.name ?? ''} was first.`;
  return winner ? `${winner.name} wins the round.` : 'Nobody cleared it this time.';
}

function resultText(seat) {
  if (seat.status === 'survived' || seat.status === 'deciding') return 'Last one standing!';
  if (seat.status === 'cleared' && room.starters === 1) return 'All clear!';
  if (seat.status === 'cleared') return ['', 'Cleared first!', 'Cleared second', 'Cleared third', 'Cleared fourth', 'Cleared fifth', 'Cleared sixth', 'Cleared seventh', 'Cleared eighth'][seat.place];
  if (seat.status === 'out') return `Out with ${seat.germs} left`;
  return '';
}

function makeCard(seat) {
  const el = $('seat').content.firstElementChild.cloneNode(true);
  const form = el.querySelector('form');
  const set = (prefs) => send({ t: 'set', seat: seat.id, prefs });
  form.elements.name.addEventListener('change', (e) => set({ name: e.target.value }));
  form.elements.level.addEventListener('input', (e) => set({ level: Number(e.target.value) }));
  form.elements.speed.addEventListener('change', (e) => set({ speed: Number(e.target.value) }));
  form.elements.faster.addEventListener('change', (e) => set({ faster: e.target.checked }));
  form.querySelector('.twists').addEventListener('click', () => {
    challenger = seat.id;
    renderChallenges();
    $('challenges').showModal();
  });
  for (const radio of form.elements.rain) radio.addEventListener('change', () => set({ rain: radio.value === 'yes' }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const current = room.seats.find((s) => s.id === seat.id);
    set({ name: form.elements.name.value, ready: !current.ready });
  });
  el.querySelector('.closer').addEventListener('click', () => {
    zoomed = seat.id;
    $('zoom').showModal();
  });
  form.querySelector('.remove').addEventListener('click', () => send({ t: 'remove', seat: seat.id }));
  return el;
}

function renderSeats() {
  const list = $('seats');
  for (const [id, el] of cards) {
    if (room.seats.some((s) => s.id === id)) continue;
    el.remove();
    cards.delete(id);
    games.delete(id);
  }
  const mine = mySeats();
  for (const seat of room.seats) {
    if (!cards.has(seat.id)) {
      cards.set(seat.id, makeCard(seat));
      list.append(cards.get(seat.id));
    }
    const el = cards.get(seat.id);
    const q = (selector) => el.querySelector(selector);
    const isMine = seat.owner === me;
    const setup = seat.status === 'waiting' || room.phase === 'lobby';
    el.classList.toggle('mine', isMine);
    el.classList.toggle('done', seat.status !== 'playing');
    q('.name').textContent = seat.name;
    q('.wins').textContent = seat.wins ? `${seat.wins} ${seat.wins === 1 ? 'win' : 'wins'}` : '';
    q('.weather use').setAttribute('href', seat.rain ? '#cloud' : '#umbrella');
    q('.weather .sr').textContent = seat.rain ? 'Rain' : 'Umbrella: no rain';
    q('.keys').textContent = isMine ? KEYS[mine.indexOf(seat)].label : '';

    q('.closer').hidden = !canWatch(seat);
    q('.closer').setAttribute('aria-label', `Watch ${seat.name} up close`);

    const form = q('form');
    form.hidden = !(isMine && setup);
    q('.setup .result').textContent = resultText(seat);
    const fields = form.elements;
    if (document.activeElement !== fields.name) fields.name.value = seat.name;
    if (document.activeElement !== fields.level) fields.level.value = seat.level;
    fields.speed.value = seat.speed;
    fields.faster.checked = seat.faster;
    q('.chosen').textContent = challengeNames(seat) || 'None';
    fields.rain.value = seat.rain ? 'yes' : 'no';
    q('output').textContent = rules.germs(seat.level);
    q('.remove').hidden = mine.length < 2;
  }
  if ($('challenges').open) renderChallenges();
  renderEmpty(list);
}

function renderEmpty(list) {
  list.querySelector('.empty')?.remove();
  if (room.phase === 'playing' || room.seats.length >= MAX_SEATS) return;
  const box = document.createElement('div');
  box.className = 'empty';
  const text = document.createElement('p');
  const touch = matchMedia('(pointer: coarse)').matches; // one set of on-screen buttons, so one player
  text.textContent = `Send a friend the invite link${touch || mySeats().length >= KEYS.length ? '' : ', or share this keyboard'}.`;
  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = 'Add a player here';
  add.addEventListener('click', () => send({ t: 'add', prefs: { ...store.get('seats', [])[mySeats().length], ready: false } }));
  box.append(text);
  if (!touch && mySeats().length < KEYS.length) box.append(add);
  list.append(box);
}

const challengeNames = (seat) => seat.challenges.map((id) => CHALLENGES[id].name).join(', ');

function noteFor(seat, now) {
  if (seat.owner === me && !cards.get(seat.id).querySelector('form').hidden) return '';
  if (seat.status === 'waiting' || room.phase === 'lobby') {
    const speed = ['Slow', 'Medium', 'Fast'][seat.speed];
    const state = room.phase === 'playing' ? 'Joins next round' : seat.ready ? 'Ready!' : 'Getting ready…';
    if (crowded()) return state;
    return [resultText(seat), `${rules.germs(seat.level)} ${words.germs}, ${speed.toLowerCase()}${seat.faster ? ', speeds up' : ''}`, challengeNames(seat) && `Challenge: ${challengeNames(seat)}`, state].filter(Boolean).join('\n\n');
  }
  if (seat.away) return 'Reconnecting…';
  if (seat.status !== 'playing') return resultText(seat);
  if (room.paused) return 'Paused';
  if (now < startAt) return String(Math.ceil((startAt - now) / 1000));
  return '';
}

async function copy(button, link) {
  if (button.textContent === 'Copied!') return;
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(link);
    button.textContent = 'Copied!';
    setTimeout(() => { button.textContent = label; }, 1500);
  } catch {
    prompt('Copy this link:', link); // the clipboard needs https or localhost
  }
}
$('invite').addEventListener('click', () => copy($('invite'), location.href));
$('leave').addEventListener('click', () => {
  leaving = true;
  socket.close(1000); // a goodbye, so nobody waits for us
  sessionStorage.removeItem('room');
  location.href = location.pathname;
});
$('sound').addEventListener('click', () => { soundOn = !soundOn; store.set('sound', soundOn); showSound(); });
function showSound() {
  $('sound').textContent = soundOn ? 'Sound on' : 'Sound off';
  $('sound').setAttribute('aria-pressed', soundOn);
}
/* Dark mode follows the device until someone picks for themselves. */
const root = document.documentElement;
const deviceDark = matchMedia('(prefers-color-scheme: dark)');
function showTheme(theme) {
  root.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--sky').trim();
  for (const button of document.querySelectorAll('.theme')) button.setAttribute('aria-pressed', theme === 'dark');
}
for (const button of document.querySelectorAll('.theme')) {
  button.addEventListener('click', () => {
    const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    store.set('theme', theme);
    showTheme(theme);
  });
}
deviceDark.addEventListener('change', () => { if (!store.get('theme')) showTheme(deviceDark.matches ? 'dark' : 'light'); });
showTheme(root.dataset.theme);

const pause = (on) => send({ t: 'pause', on });
$('pause').addEventListener('click', () => pause(true));
$('resume').addEventListener('click', () => pause(false));
$('paused').addEventListener('cancel', (e) => { e.preventDefault(); pause(false); });
$('offline').addEventListener('cancel', (e) => e.preventDefault());
$('stop').addEventListener('click', () => {
  for (const seat of mySeats()) if (seat.status === 'playing') send({ t: 'end', seat: seat.id, how: 'out' });
  for (const [id, bottle] of games) snapshots.set(id, bottle.snapshot());
  games.clear();
  pause(false);
});

/* ---------- Controls ---------- */

const held = new Map(); // gamepad index -> actions held
const running = (now = performance.now()) => online && room?.phase === 'playing' && !room.paused && now >= startAt;
function control(player, action, down) {
  const seat = mySeats()[player];
  const bottle = games.get(seat?.id);
  if (!bottle) return;
  if (!down) bottle.release(action);
  else if (running() && seat.status === 'playing') bottle.press(action);
}

function onKey(e) {
  if (!room || e.target.matches?.('input, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  const down = e.type === 'keydown';
  if (e.code === 'Escape' && down && !e.repeat && !$('pause').hidden && !room.paused) {
    e.preventDefault();
    return pause(true);
  }
  const player = KEYS.findIndex((k) => e.code in k.map);
  if (player < 0 || !games.has(mySeats()[player]?.id)) return;
  if (room.phase === 'playing') e.preventDefault();
  if (!e.repeat) control(player, KEYS[player].map[e.code], down);
}
addEventListener('keydown', onKey);
addEventListener('keyup', onKey);
addEventListener('blur', () => {
  for (const bottle of games.values()) for (const action of ['left', 'right', 'down']) bottle.release(action);
});

for (const button of $('touch').children) {
  const { action } = button.dataset;
  button.addEventListener('pointerdown', (e) => { e.preventDefault(); control(0, action, true); });
  for (const up of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(up, () => control(0, action, false));
  button.addEventListener('contextmenu', (e) => e.preventDefault());
}

// Controller 1 plays the first seat on this device, controller 2 the second, and so on.
function pollGamepads() {
  const pads = [...(navigator.getGamepads?.() ?? [])].filter(Boolean);
  pads.forEach((pad, player) => {
    const on = (i) => pad.buttons[i]?.pressed;
    const [x = 0, y = 0] = pad.axes;
    const now = { left: on(14) || x < -0.5, right: on(15) || x > 0.5, down: on(13) || y > 0.6, cw: on(0), ccw: on(1) };
    const before = held.get(player) ?? {};
    for (const action in now) if (Boolean(now[action]) !== Boolean(before[action])) control(player, action, Boolean(now[action]));
    held.set(player, now);
  });
}

/* ---------- Loop ---------- */

let last = performance.now(), owed = 0;
function advance() {
  const now = performance.now();
  // Hidden tabs only tick about once a second; catch up rather than pause.
  owed += Math.min(now - last, 2000);
  last = now;
  if (!running(now)) { owed = 0; pollGamepads(); }
  else {
    pollGamepads();
    const live = mySeats().filter((s) => s.status === 'playing' && games.has(s.id)).map((s) => games.get(s.id));
    for (; owed >= STEP; owed -= STEP) for (const bottle of live) bottle.step();
  }
  for (const [id, bottle] of games) if (!bottle.over) share(id, bottle);
}

const demo = new Bottle({ seed: 7, level: 9 }).snapshot();
function draw() {
  const now = performance.now();
  const time = calm.matches ? 0 : now;
  if (!room) drawBottle($('demo'), demo, { time });
  else for (const seat of room.seats) {
    const el = cards.get(seat.id);
    const snapshot = games.get(seat.id)?.snapshot() ?? snapshots.get(seat.id);
    const wet = (now - (showers.get(seat.id) ?? -Infinity)) / SHOWER_MS;
    drawBottle(el.querySelector('.board'), snapshot, { time, rain: wet < 1 && !calm.matches ? wet : null });
    drawNext(el.querySelector('.next'), seat.status === 'playing' ? snapshot?.next : null);
    showWind(el.querySelector('.wind'), seat, snapshot);
    const germs = String(seat.status === 'playing' ? snapshot?.germs ?? seat.germs : seat.germs ?? rules.germs(seat.level));
    const left = lobbyEnds === null ? null : Math.max(0, Math.ceil((lobbyEnds - now) / 1000));
    const label = seat.ready ? (left === null ? 'Ready! (tap to undo)' : `Ready! Starting in ${left}`)
      : left === null ? "I'm ready" : `I'm ready (${left}s left)`;
    const button = el.querySelector('.ready');
    if (button.textContent !== label) button.textContent = label;
    const count = el.querySelector('.germs b');
    if (count.textContent !== germs) count.textContent = germs;
    // Fewest left comes first where a crowd is shown as a list. Out is last.
    const standing = String(seat.status === 'out' ? 999 : Number(germs));
    if (el.style.getPropertyValue('--standing') !== standing) el.style.setProperty('--standing', standing);
    // Points while playing, wins between rounds.
    const scoring = room.phase === 'playing' && seat.status !== 'waiting';
    const score = el.querySelector('.score');
    const total = scoring ? points(seat.status === 'playing' ? snapshot?.score : seat.score) : '';
    if (score.textContent !== total) score.textContent = total;
    score.hidden = !scoring;
    el.querySelector('.wins').hidden = scoring;
    const note = el.querySelector('.note');
    const text = noteFor(seat, now);
    if (note.textContent !== text) note.textContent = text;
    note.hidden = !text;
    note.classList.toggle('count', /^\d$/.test(text));
  }
}
/** The forecast above a board. */
function showWind(el, seat, snapshot) {
  const wind = seat.status === 'playing' ? snapshot?.wind : null;
  const [dir, wait] = wind ?? [];
  const arrow = dir > 0 ? '→' : '←';
  const text = !wind ? (seat.status === 'playing' && !seat.challenges.includes('wind') ? 'No wind' : '') : wait === 0 ? `${arrow} Whoosh! ${arrow}` : wait === 1 ? `${arrow} Wind next! ${arrow}` : `${arrow} Wind in ${wait}`;
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('soon', wait <= 2);
}
function drawZoom() {
  const seat = room?.seats.find((s) => s.id === zoomed);
  if (!seat) return;
  const snapshot = snapshots.get(seat.id);
  const zoom = $('zoom');
  $('zoom-name').textContent = seat.name;
  zoom.querySelector('b').textContent = snapshot?.germs ?? seat.germs;
  drawBottle(zoom.querySelector('.board'), snapshot, { time: calm.matches ? 0 : performance.now() });
  drawNext(zoom.querySelector('.next'), snapshot?.next);
  showWind(zoom.querySelector('.wind'), seat, snapshot);
}
function frame() {
  advance();
  draw();
  drawZoom();
  if ($('results').open && !calm.matches && $('results').classList.contains('party')) drawParty($('results').querySelector('canvas'), performance.now());
  if (decideEnds !== null) $('finish').textContent = `End the round (${Math.max(0, Math.ceil((decideEnds - performance.now()) / 1000))})`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { if (document.hidden) advance(); }, 100);

/* ---------- Start ---------- */

showSound();
$('name').value = store.get('seats', [])[0]?.name ?? '';
// A board's link leaves its key on this device, then drops it from the address bar so
// it can't end up in a room invite. The part after # is never sent to the server.
const [, kind, key] = location.hash.match(/^#(family|stream)=([\w-]+)$/) ?? [];
if (key) {
  store.set(LINK, kind === 'family' ? key : { kind, key });
  history.replaceState(null, '', location.pathname);
}
if (boardLink().key) {
  loadScores().catch((error) => { if (key && error.refused) showError(`That ${kind} link doesn't work. Ask for a new one.`); });
}
const linked = location.hash.slice(1).toUpperCase();
if (linked) {
  $('code').value = linked;
  if (sessionStorage.getItem('room') === linked) enter(linked, sessionStorage.getItem('solo') === 'yes', true); // a refresh, not a new visit
}
addEventListener('hashchange', () => location.reload());
