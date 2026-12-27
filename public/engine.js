// How the game works, for any edition: createEngine(rules) gives the board helpers and
// the Bottle class for that edition's rules. No DOM, no network: call step() 60 times a second.

export const TICKS_PER_SECOND = 60;

// A cell is 0 (empty) or 1 + kind * 3 + colour, so a board packs into a string.
export const GERM = 0, SINGLE = 1, LEFT = 2, RIGHT = 3, BOTTOM = 4, TOP = 5, BURST = 6;
export const cell = (kind, color) => 1 + kind * 3 + color;
export const kindOf = (c) => Math.floor((c - 1) / 3);
export const colorOf = (c) => (c - 1) % 3;

const SOFT_DROP = 2;
const REPEAT_DELAY = 11, REPEAT_RATE = 4;
const BURST_TICKS = 18, SETTLE_TICKS = 5, GUST_TICKS = 40;
export const PIECES_PER_GUST = 8;

/**
 * Only germs score. Faster speeds are worth more, and each extra germ in the same
 * move is worth double the one before, up to the sixth.
 */
export const germPoints = (nth, speed) => 100 * (speed + 1) * 2 ** (Math.min(nth, 6) - 1);

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** The two cells a capsule covers. o: 0 = a left, 1 = a top, 2 = a right, 3 = a bottom. */
export function capsuleCells({ x, y, o, a, b }) {
  if (o === 0) return [[x, y, cell(LEFT, a)], [x + 1, y, cell(RIGHT, b)]];
  if (o === 1) return [[x, y - 1, cell(TOP, a)], [x, y, cell(BOTTOM, b)]];
  if (o === 2) return [[x, y, cell(LEFT, b)], [x + 1, y, cell(RIGHT, a)]];
  return [[x, y - 1, cell(TOP, b)], [x, y, cell(BOTTOM, a)]];
}

export const unpackBoard = (text) => Array.from(text, (ch) => ch.charCodeAt(0) - 48);

export function createEngine(rules) {
  const { width: W, height: H } = rules;
  const NECK = W / 2 - 1; // left column of a new piece
  const at = (x, y) => y * W + x;

  /** Fill a board with germs. No two of a colour sit two apart, so nothing starts near-matched. */
  function makeBoard(level, random) {
    const rows = rules.rows(level);
    const want = rules.germs(level);
    for (;;) {
      const board = new Array(W * H).fill(0);
      const spots = [];
      for (let y = H - rows; y < H; y++) for (let x = 0; x < W; x++) spots.push([x, y]);
      let placed = 0;
      for (const [x, y] of shuffle(spots, random)) {
        const near = [[x - 2, y], [x + 2, y], [x, y - 2], [x, y + 2]]
          .filter(([a, b]) => a >= 0 && a < W && b >= 0 && b < H)
          .map(([a, b]) => board[at(a, b)])
          .filter(Boolean)
          .map(colorOf);
        const color = [0, 1, 2].map((i) => (placed + i) % 3).find((c) => !near.includes(c));
        if (color === undefined) continue;
        board[at(x, y)] = cell(GERM, color);
        if (++placed === want) return board;
      }
    }
  }

  /** Every horizontal or vertical run of four or more of one colour. */
  function findRuns(board) {
    const runs = [];
    const scan = (count, length, index) => {
      for (let i = 0; i < count; i++) {
        let start = 0;
        for (let j = 1; j <= length; j++) {
          const first = board[index(i, start)];
          const here = j < length ? board[index(i, j)] : 0;
          if (first && here && colorOf(first) === colorOf(here)) continue;
          if (first && j - start >= 4) {
            const cells = [];
            for (let k = start; k < j; k++) cells.push(index(i, k));
            runs.push({ color: colorOf(first), cells });
          }
          start = j;
        }
      }
    };
    scan(H, W, (y, x) => at(x, y));
    scan(W, H, (x, y) => at(x, y));
    return runs;
  }

  /** Drop everything unsupported by one row. Returns whether anything moved. */
  function dropOnce(board) {
    let moved = false;
    for (let y = H - 2; y >= 0; y--) {
      for (let x = 0; x < W; x++) {
        const c = board[at(x, y)];
        if (!c) continue;
        const kind = kindOf(c);
        if (kind === GERM || kind === RIGHT || board[at(x, y + 1)]) continue;
        if (kind === LEFT) {
          if (board[at(x + 1, y + 1)]) continue;
          board[at(x + 1, y + 1)] = board[at(x + 1, y)];
          board[at(x + 1, y)] = 0;
        }
        // Bottom halves go first, so the top half of an upright capsule follows by itself.
        board[at(x, y + 1)] = c;
        board[at(x, y)] = 0;
        moved = true;
      }
    }
    return moved;
  }

  /**
   * Push the top piece of each column one step, if the space beside it is free. Pieces
   * still joined, and anything under a germ, stay put. Whatever is now unsupported
   * falls as usual.
   */
  function blow(board, dir) {
    let moved = false;
    // Start at the far side, so a piece can follow into space its neighbour just left.
    for (let i = 0; i < W; i++) {
      const x = dir > 0 ? W - 1 - i : i;
      let y = 0;
      while (y < H && !board[at(x, y)]) y++;
      if (y === H || kindOf(board[at(x, y)]) !== SINGLE) continue;
      const to = x + dir;
      if (to < 0 || to >= W || board[at(to, y)]) continue;
      board[at(to, y)] = board[at(x, y)];
      board[at(x, y)] = 0;
      moved = true;
    }
    return moved;
  }

  class Bottle {
    /** emit(name, detail) reports: faster, gust, lock, burst, combo, rain, cleared, out. */
    constructor({ seed, level = rules.defaultLevel, speed = 1, faster = true, challenges = [], emit = () => {} }) {
      this.emit = emit;
      this.speed = speed;
      this.faster = faster; // speed up as the round goes on?
      this.speedups = 0;
      this.challenges = new Set(challenges); // see challenges.js
      this.capsules = rng(seed); // same capsules for everyone in a round
      this.weather = rng(seed ^ 0x5eed);
      this.board = makeBoard(level, rng(seed + 1));
      this.germs = rules.germs(level);
      this.held = { left: false, right: false, down: false };
      this.dir = 0;
      this.repeat = 0;
      this.timer = 0;
      this.combo = [];
      this.score = 0;
      this.popped = 0; // germs so far in this move
      this.pending = [];
      this.raining = false; // is what's falling now someone else's rain?
      this.rained = false;  // at most one shower and one gust per turn
      this.blown = false;
      this.gusts = rng(seed ^ 0x817d); // the same wind for everyone in a round
      this.windDir = this.turnWind();
      this.dropped = 0;
      this.over = null;
      this.piece = null;
      this.next = this.draw();
      this.spawn();
    }

    draw() {
      const pick = () => Math.floor(this.capsules() * 3);
      return { a: pick(), b: pick() };
    }

    turnWind() {
      return this.gusts() < 0.5 ? -1 : 1;
    }

    /** Pieces still to land before the next gust, counting this one. */
    windIn() {
      return PIECES_PER_GUST - ((this.dropped - 1) % PIECES_PER_GUST);
    }

    spawn() {
      this.raining = this.rained = this.blown = false;
      this.held.down = false; // a held soft drop must not carry into the next capsule
      this.timer = 0;
      if (this.board[at(NECK, 0)] || this.board[at(NECK + 1, 0)]) return this.finish('out');
      this.piece = { x: NECK, y: 0, o: 0, ...this.next };
      this.next = this.draw();
      this.dropped++;
      // It happens when, say, the tenth piece shows up as "next".
      if (this.faster && this.speedups < rules.maxSpeedups && (this.dropped + 1) % rules.piecesPerSpeedup === 0) {
        this.speedups++;
        this.emit('faster');
      }
      this.phase = 'fall';
    }

    finish(how) {
      this.over = how;
      this.piece = null;
      this.emit(how);
    }

    fits(piece) {
      return capsuleCells(piece).every(
        ([x, y]) => x >= 0 && x < W && y < H && (y < 0 || !this.board[at(x, y)]),
      );
    }

    move(dx, dy) {
      if (!this.piece) return false;
      const moved = { ...this.piece, x: this.piece.x + dx, y: this.piece.y + dy };
      if (!this.fits(moved)) return false;
      this.piece = moved;
      return true;
    }

    rotate(turn) {
      if (!this.piece) return;
      const turned = { ...this.piece, o: (this.piece.o + turn + 4) % 4 };
      for (const dx of [0, -1]) {
        const tried = { ...turned, x: turned.x + dx };
        if (this.fits(tried)) {
          this.piece = tried;
          return;
        }
        if (turned.o % 2) return; // only lying down against a wall gets a nudge
      }
    }

    press(action) {
      if (this.over) return;
      if (action === 'cw') this.rotate(1);
      else if (action === 'ccw') this.rotate(-1);
      else {
        this.held[action] = true;
        if (action !== 'down') {
          this.dir = action === 'left' ? -1 : 1;
          this.repeat = REPEAT_DELAY;
          this.move(this.dir, 0);
        }
      }
    }

    release(action) {
      if (!(action in this.held)) return;
      this.held[action] = false;
      if (action !== 'down') {
        this.dir = this.held.left ? -1 : this.held.right ? 1 : 0;
        this.repeat = REPEAT_DELAY;
      }
    }

    /** Queue single halves to fall after the current capsule lands. */
    rainOn(colors) {
      if (!this.over) this.pending.push(colors);
    }

    gravity() {
      return rules.gravity(this.speed, this.speedups);
    }

    step() {
      if (this.over) return;
      if (this.phase === 'fall') {
        if (this.dir && --this.repeat <= 0) {
          this.move(this.dir, 0);
          this.repeat = REPEAT_RATE;
        }
        if (++this.timer >= (this.held.down ? Math.min(SOFT_DROP, this.gravity()) : this.gravity())) {
          this.timer = 0;
          if (!this.move(0, 1)) this.lock();
        }
      } else if (this.phase === 'burst') {
        if (++this.timer >= BURST_TICKS) {
          this.timer = 0;
          this.board = this.board.map((c) => (c && kindOf(c) === BURST ? 0 : c));
          this.phase = 'settle';
        }
      } else if (this.phase === 'gust') {
        if (++this.timer >= GUST_TICKS) {
          this.timer = 0;
          blow(this.board, this.windDir);
          this.windDir = this.turnWind();
          this.phase = 'settle';
        }
      } else if (++this.timer >= SETTLE_TICKS) {
        this.timer = 0;
        if (!dropOnce(this.board)) this.resolve();
      }
    }

    lock() {
      const cells = capsuleCells(this.piece);
      const cutOff = cells.some(([, y]) => y < 0);
      for (const [x, y, c] of cells) {
        if (y >= 0) this.board[at(x, y)] = cutOff || !rules.linked ? cell(SINGLE, colorOf(c)) : c;
      }
      this.piece = null;
      this.emit('lock');
      if (rules.linked) return this.resolve();
      this.phase = 'settle'; // each half finds its own footing before anything matches
      this.timer = 0;
    }

    resolve() {
      const runs = findRuns(this.board);
      if (!runs.length) return this.endTurn();
      const partner = { [LEFT]: 1, [RIGHT]: -1, [TOP]: W, [BOTTOM]: -W };
      const hit = new Set(runs.flatMap((run) => run.cells));
      for (const i of hit) {
        const kind = kindOf(this.board[i]);
        if (kind === GERM) {
          this.germs--;
          this.score += germPoints(++this.popped, this.speed);
        }
        const other = i + partner[kind];
        if (partner[kind] && !hit.has(other)) {
          this.board[other] = cell(SINGLE, colorOf(this.board[other]));
        }
      }
      for (const i of hit) this.board[i] = cell(BURST, colorOf(this.board[i]));
      this.combo.push(...runs.map((run) => run.color));
      this.emit('burst', this.combo.length);
      if (this.germs === 0) return this.finish('cleared');
      this.phase = 'burst';
      this.timer = 0;
    }

    endTurn() {
      // Matches made by someone else's rain don't rain back.
      if (this.combo.length >= 2 && !this.raining) this.emit('combo', this.combo.slice(0, 4));
      this.combo = [];
      this.popped = 0;
      this.raining = false;
      if (this.pending.length && !this.rained) return this.shower();
      if (this.challenges.has('wind') && !this.blown && this.dropped % PIECES_PER_GUST === 0) return this.gust();
      this.spawn();
    }

    gust() {
      this.blown = true;
      this.phase = 'gust';
      this.timer = 0;
      this.emit('gust', this.windDir);
    }

    shower() {
      this.raining = this.rained = true;
      const colors = this.pending.shift();
      const everyOther = Array.from({ length: Math.floor(W / 2) }, (_, i) => i * 2);
      const offset = Math.floor(this.weather() * 2);
      const columns = shuffle(everyOther, this.weather).map((x) => x + offset);
      colors.forEach((color, i) => {
        if (!this.board[at(columns[i], 0)]) this.board[at(columns[i], 0)] = cell(SINGLE, color);
      });
      this.emit('rain', colors);
      this.phase = 'settle';
      this.timer = 0;
    }

    /** Everything another screen needs to draw this bottle. */
    snapshot() {
      const p = this.piece;
      return {
        board: this.board.map((c) => String.fromCharCode(48 + c)).join(''),
        piece: p && [p.x, p.y, p.o, p.a, p.b],
        next: [this.next.a, this.next.b],
        germs: this.germs,
        score: this.score,
        pending: this.pending.length,
        // Which way the wind will blow, and in how many pieces. 0 means it's blowing now.
        ...(this.challenges.has('wind') && { wind: [this.windDir, this.phase === 'gust' ? 0 : this.windIn()] }),
      };
    }
  }

  return { W, H, makeBoard, findRuns, dropOnce, blow, Bottle };
}
