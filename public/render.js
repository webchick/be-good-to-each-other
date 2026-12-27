// Canvas drawing shared by every edition. The edition's look.js draws the cells.
import { LEFT, RIGHT, capsuleCells, cell, unpackBoard } from './engine.js';
import rules from './edition/rules.js';
import { drawBackground, drawCell } from './edition/look.js';

const { width: W, height: H } = rules;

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

/** rain: 0..1 progress of a shower to draw over the board, or null. */
export function drawBottle(canvas, snapshot, { time = 0, rain = null } = {}) {
  const [g, w, h] = fit(canvas);
  if (!snapshot || !w) return;
  const s = w / W;
  drawBackground(g, W, H, s);
  unpackBoard(snapshot.board).forEach((c, i) => {
    if (c) drawCell(g, c, (i % W) * s, Math.floor(i / W) * s, s, time);
  });
  if (snapshot.piece) {
    const [x, y, o, a, b] = snapshot.piece;
    for (const [cx, cy, c] of capsuleCells({ x, y, o, a, b })) drawCell(g, c, cx * s, cy * s, s, time);
  }
  if (snapshot.wind?.[1] === 0 && time) drawGust(g, w, h, s, snapshot.wind[0], time);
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

function drawGust(g, w, h, s, dir, time) {
  g.strokeStyle = 'rgba(255,255,255,.7)';
  g.lineWidth = s * 0.07;
  g.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    const length = s * (1.5 + (i % 3));
    const along = (((i * 0.381966) % 1) + (time / 1000) * (1.6 + (i % 4) * 0.3)) % 1;
    const x = dir > 0 ? along * (w + length) - length : w - along * (w + length);
    const y = (((i * 0.618034) % 1) * 0.9 + 0.05) * h;
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + length * 0.3, y - s * 0.2, x + length * 0.7, y + s * 0.2, x + length, y);
    g.stroke();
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
