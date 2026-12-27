// How the pill bottle edition draws one cell. Each colour also has its own germ shape
// and capsule mark, so the game never depends on telling colours apart.
import { GERM, LEFT, RIGHT, TOP, BOTTOM, BURST, colorOf, kindOf } from '/engine.js';

const FILL = ['#ffcb3d', '#ff6f61', '#55b8ff'];
const SHADE = ['#a86f00', '#a3261b', '#0a5c9e'];
const INK = '#14243a';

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

/** Draw cell c with its top left corner at (x, y) and sides of length s. */
export function drawCell(g, c, x, y, s, time) {
  const kind = kindOf(c), color = colorOf(c);
  if (kind === GERM) germ(g, color, x, y, s, time);
  else if (kind === BURST) burst(g, color, x, y, s);
  else half(g, kind, color, x, y, s);
}

export function drawBackground(g, columns, rows, s) {
  g.fillStyle = 'rgba(255,255,255,.025)';
  for (let y = 0; y < rows; y++) for (let x = y % 2; x < columns; x += 2) g.fillRect(x * s, y * s, s, s);
}
