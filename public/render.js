// Canvas drawing. Each colour also has its own germ shape and capsule mark,
// so the game never depends on telling colours apart.
import {
  W, H, GERM, LEFT, RIGHT, TOP, BOTTOM, BURST,
  capsuleCells, cell, colorOf, kindOf, unpackBoard,
} from './engine.js';

const FILL = ['#ffcb3d', '#ff6f61', '#55b8ff'];
const SHADE = ['#a86f00', '#a3261b', '#0a5c9e'];
const INK = '#14243a';

function fit(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * ratio);
  const h = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, w, h);
  return [g, w, h];
}

function mark(g, color, cx, cy, s) {
  g.fillStyle = SHADE[color];
  g.beginPath();
  if (color === 0) g.arc(cx, cy, s * 0.15, 0, Math.PI * 2);
  else if (color === 1) {
    g.rect(cx - s * 0.2, cy - s * 0.065, s * 0.4, s * 0.13);
    g.rect(cx - s * 0.065, cy - s * 0.2, s * 0.13, s * 0.4);
  } else {
    g.moveTo(cx, cy - s * 0.22);
    g.lineTo(cx + s * 0.19, cy);
    g.lineTo(cx, cy + s * 0.22);
    g.lineTo(cx - s * 0.19, cy);
  }
  g.fill();
}

function half(g, kind, color, x, y, s) {
  const gap = s * 0.05, round = s * 0.42, flat = s * 0.06;
  const joined = { [LEFT]: 'r', [RIGHT]: 'l', [TOP]: 'b', [BOTTOM]: 't' }[kind];
  const l = x + (joined === 'l' ? 0 : gap), r = x + s - (joined === 'r' ? 0 : gap);
  const t = y + (joined === 't' ? 0 : gap), b = y + s - (joined === 'b' ? 0 : gap);
  const corner = (...sides) => (sides.includes(joined) ? flat : round);
  g.fillStyle = FILL[color];
  g.beginPath();
  g.roundRect(l, t, r - l, b - t, [corner('t', 'l'), corner('t', 'r'), corner('b', 'r'), corner('b', 'l')]);
  g.fill();
  mark(g, color, x + s / 2, y + s / 2, s);
}

function germ(g, color, x, y, s, time) {
  const cx = x + s / 2, cy = y + s / 2;
  const sway = Math.sin(time / 380 + x * 3 + y) * s * 0.03;
  g.fillStyle = FILL[color];
  g.beginPath();
  if (color === 0) { // spiky
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + sway * 0.15;
      const r = s * (i % 2 ? 0.35 : 0.48);
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  } else if (color === 1) { // horned
    g.moveTo(x + s * 0.12, y + s * 0.05 + sway);
    g.lineTo(x + s * 0.36, y + s * 0.22);
    g.lineTo(x + s * 0.64, y + s * 0.22);
    g.lineTo(x + s * 0.88, y + s * 0.05 - sway);
    g.lineTo(x + s * 0.92, y + s * 0.66);
    g.quadraticCurveTo(cx, y + s * 1.14, x + s * 0.08, y + s * 0.66);
  } else { // drip
    g.moveTo(cx + sway * 2, y + s * 0.02);
    g.bezierCurveTo(x + s * 0.62, y + s * 0.26, x + s * 0.93, y + s * 0.34, x + s * 0.93, y + s * 0.6);
    g.bezierCurveTo(x + s * 0.93, y + s * 1.08, x + s * 0.07, y + s * 1.08, x + s * 0.07, y + s * 0.6);
    g.bezierCurveTo(x + s * 0.07, y + s * 0.34, x + s * 0.38, y + s * 0.26, cx + sway * 2, y + s * 0.02);
  }
  g.closePath();
  g.fill();

  const blink = (time / 90 + x * 7 + y * 3) % 47 < 1.5;
  for (const side of [-1, 1]) {
    const ex = cx + side * s * 0.15, ey = cy + s * (color === 2 ? 0.04 : -0.04);
    g.fillStyle = blink ? SHADE[color] : '#fff';
    g.beginPath();
    g.ellipse(ex, ey, s * 0.115, blink ? s * 0.025 : s * 0.13, 0, 0, Math.PI * 2);
    g.fill();
    if (blink) continue;
    g.fillStyle = INK;
    g.beginPath();
    g.arc(ex + sway, ey + s * 0.02, s * 0.06, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = SHADE[color];
  g.lineWidth = s * 0.07;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(cx, cy + s * 0.32, s * 0.1, Math.PI * 1.15, Math.PI * 1.85);
  g.stroke();
}

function burst(g, color, x, y, s) {
  g.strokeStyle = FILL[color];
  g.lineWidth = s * 0.12;
  g.beginPath();
  g.arc(x + s / 2, y + s / 2, s * 0.3, 0, Math.PI * 2);
  g.stroke();
}

function drawCell(g, c, x, y, s, time) {
  const kind = kindOf(c), color = colorOf(c);
  if (kind === GERM) germ(g, color, x, y, s, time);
  else if (kind === BURST) burst(g, color, x, y, s);
  else half(g, kind, color, x, y, s);
}

/** rain: 0..1 progress of a shower to draw over the board, or null. */
export function drawBottle(canvas, snapshot, { time = 0, rain = null } = {}) {
  const [g, w, h] = fit(canvas);
  if (!snapshot || !w) return;
  const s = w / W;
  g.fillStyle = 'rgba(255,255,255,.025)';
  for (let y = 0; y < H; y++) for (let x = y % 2; x < W; x += 2) g.fillRect(x * s, y * s, s, s);
  unpackBoard(snapshot.board).forEach((c, i) => {
    if (c) drawCell(g, c, (i % W) * s, Math.floor(i / W) * s, s, time);
  });
  if (snapshot.piece) {
    const [x, y, o, a, b] = snapshot.piece;
    for (const [cx, cy, c] of capsuleCells({ x, y, o, a, b })) drawCell(g, c, cx * s, cy * s, s, time);
  }
  if (rain !== null) {
    g.strokeStyle = `rgba(190,225,255,${0.75 * (1 - rain)})`;
    g.lineWidth = s * 0.07;
    g.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      const x = ((i * 0.381966) % 1) * w;
      const y = (((i * 0.754878) % 1) + rain * 1.6) % 1 * h;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - s * 0.12, y + s * 0.75);
      g.stroke();
    }
  }
}

export function drawNext(canvas, next) {
  const [g, w, h] = fit(canvas);
  if (!next || !w) return;
  const s = Math.min(w / 2, h);
  const x = (w - s * 2) / 2, y = (h - s) / 2;
  drawCell(g, cell(LEFT, next[0]), x, y, s, 0);
  drawCell(g, cell(RIGHT, next[1]), x + s, y, s, 0);
}

/** Capsules tumbling down the whole screen, for a win. */
export function drawParty(canvas, time) {
  const [g, w, h] = fit(canvas);
  if (!w) return;
  const s = Math.max(w, h) / 34;
  for (let i = 0; i < 48; i++) {
    const speed = 0.09 + ((i * 0.569840) % 1) * 0.12; // screens per second
    const y = ((((i * 0.754878) % 1) + (time / 1000) * speed) % 1) * (h + s * 4) - s * 2;
    g.save();
    g.translate(((i * 0.381966) % 1) * w, y);
    g.rotate(i + (time / 1000) * (i % 2 ? 1 : -1) * (0.6 + speed * 5));
    drawCell(g, cell(LEFT, i % 3), -s, -s / 2, s, 0);
    drawCell(g, cell(RIGHT, Math.floor(i / 3) % 3), 0, -s / 2, s, 0);
    g.restore();
  }
}
