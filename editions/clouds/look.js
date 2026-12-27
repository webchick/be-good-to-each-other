// How the storm cloud edition draws one cell. Each colour also has its own cloud and
// kite shape, so the game never depends on telling colours apart.
import { GERM, LEFT, RIGHT, TOP, BOTTOM, BURST, colorOf, kindOf } from '/engine.js';

const FILL = ['#ffc94a', '#ff8098', '#5fdcc2'];
const SHADE = ['#8f5a00', '#961c42', '#0a6456'];
const INK = '#2b2145';

/** Fill a polygon given as fractions of the cell. */
function shape(g, points, x, y, s) {
  g.beginPath();
  for (const [px, py] of points) g.lineTo(x + px * s, y + py * s);
  g.closePath();
  g.fill();
}
function lines(g, segments, x, y, s) {
  g.beginPath();
  for (const [ax, ay, bx, by] of segments) {
    g.moveTo(x + ax * s, y + ay * s);
    g.lineTo(x + bx * s, y + by * s);
  }
  g.stroke();
}

const KITES = [
  { // diamond
    sail: [[0.5, 0.03], [0.92, 0.42], [0.5, 0.97], [0.08, 0.42]],
    spars: [[0.5, 0.12, 0.5, 0.86], [0.18, 0.42, 0.82, 0.42]],
  },
  { // swept wings
    sail: [[0.5, 0.06], [0.98, 0.8], [0.5, 0.62], [0.02, 0.8]],
    spars: [[0.5, 0.16, 0.5, 0.94], [0.5, 0.94, 0.62, 0.84]],
  },
  { // hexagon
    sail: [[0.28, 0.08], [0.72, 0.08], [0.95, 0.5], [0.72, 0.92], [0.28, 0.92], [0.05, 0.5]],
    spars: [[0.31, 0.15, 0.69, 0.85], [0.69, 0.15, 0.31, 0.85], [0.14, 0.5, 0.86, 0.5]],
  },
];

function kite(g, kind, color, x, y, s) {
  // A pair in flight is tied together.
  const toward = { [LEFT]: [1, 0.5], [RIGHT]: [0, 0.5], [TOP]: [0.5, 1], [BOTTOM]: [0.5, 0] }[kind];
  g.lineCap = 'round';
  if (toward) {
    g.strokeStyle = '#fff';
    g.lineWidth = s * 0.1;
    lines(g, [[0.5, 0.5, ...toward]], x, y, s);
  }
  g.fillStyle = FILL[color];
  shape(g, KITES[color].sail, x, y, s);
  g.strokeStyle = SHADE[color];
  g.lineWidth = s * 0.06;
  lines(g, KITES[color].spars, x, y, s);
}

function cloud(g, color, x, y, s, time) {
  const drift = Math.sin(time / 700 + x * 2 + y) * s * 0.025;
  const at = (px, py) => [x + px * s + drift, y + py * s];
  g.fillStyle = FILL[color];
  g.beginPath();
  const puff = (px, py, r) => {
    const [cx, cy] = at(px, py);
    g.moveTo(cx + r * s, cy);
    g.arc(cx, cy, r * s, 0, Math.PI * 2);
  };
  const slab = (px, py, pw, ph, r) => g.roundRect(...at(px, py), pw * s, ph * s, r * s);
  let face = 0.55;
  if (color === 0) { // puffy
    puff(0.26, 0.58, 0.22);
    puff(0.52, 0.38, 0.3);
    puff(0.76, 0.57, 0.21);
    slab(0.06, 0.52, 0.9, 0.34, 0.17);
  } else if (color === 1) { // anvil, with lightning
    slab(0.02, 0.1, 0.96, 0.4, 0.2);
    slab(0.17, 0.3, 0.66, 0.42, 0.18);
    face = 0.42;
  } else { // twin peaks
    puff(0.27, 0.34, 0.25);
    puff(0.73, 0.34, 0.25);
    slab(0.03, 0.4, 0.94, 0.5, 0.22);
    face = 0.6;
  }
  g.fill();
  if (color === 1) {
    g.fillStyle = '#fff3c4';
    shape(g, [[0.5, 0.74], [0.36, 0.89], [0.48, 0.89], [0.42, 1], [0.64, 0.85], [0.52, 0.85], [0.6, 0.74]], x + drift, y, s);
  }

  const blink = (time / 90 + x * 7 + y * 3) % 53 < 1.5;
  g.strokeStyle = SHADE[color];
  g.lineCap = 'round';
  g.lineWidth = s * 0.07;
  for (const side of [-1, 1]) {
    const [ex, ey] = at(0.5 + side * 0.17, face);
    g.fillStyle = INK;
    g.beginPath();
    g.ellipse(ex, ey, s * 0.06, blink ? s * 0.015 : s * 0.075, 0, 0, Math.PI * 2);
    g.fill();
    // Grumpy brows.
    g.beginPath();
    g.moveTo(...at(0.5 + side * 0.29, face - 0.19));
    g.lineTo(...at(0.5 + side * 0.1, face - 0.1));
    g.stroke();
  }
  g.beginPath();
  g.arc(...at(0.5, face + 0.23), s * 0.09, Math.PI * 1.15, Math.PI * 1.85);
  g.stroke();
}

/** The sun breaking through. */
function burst(g, color, x, y, s) {
  g.strokeStyle = FILL[color];
  g.lineWidth = s * 0.09;
  g.lineCap = 'round';
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
    return [0.5 + c * 0.24, 0.5 + d * 0.24, 0.5 + c * 0.43, 0.5 + d * 0.43];
  });
  lines(g, rays, x, y, s);
}

/** Draw cell c with its top left corner at (x, y) and sides of length s. */
export function drawCell(g, c, x, y, s, time) {
  const kind = kindOf(c), color = colorOf(c);
  if (kind === GERM) cloud(g, color, x, y, s, time);
  else if (kind === BURST) burst(g, color, x, y, s);
  else kite(g, kind, color, x, y, s);
}

export function drawBackground(g, columns, rows, s) {
  const dusk = g.createLinearGradient(0, 0, 0, rows * s);
  dusk.addColorStop(0, INK);
  dusk.addColorStop(1, '#573a63');
  g.fillStyle = dusk;
  g.fillRect(0, 0, columns * s, rows * s);
  g.fillStyle = 'rgba(255,255,255,.03)';
  for (let x = 0; x < columns; x += 2) g.fillRect(x * s, 0, s, rows * s);
}
