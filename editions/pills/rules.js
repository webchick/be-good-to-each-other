// Pill bottle: an 8 by 16 bottle and the original NES game's speeds.

// Ticks per row (https://tetris.wiki/Dr._Mario#Gravity). Slow, medium and fast start
// partway down the table; every tenth capsule moves one step along it, up to 49 times.
const GRAVITY = [
  70, 68, 66, 64, 62, 60, 58, 56, 54, 52, 50, 48, 46, 44, 42, 40, 38, 36, 34, 32,
  30, 28, 26, 24, 22, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 10, 9, 9, 8,
  8, 7, 7, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 5, 5, 5, 5, 5,
  4, 4, 4, 4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1,
];
const START = [15, 25, 31];

export default {
  width: 8,
  height: 16,
  linked: true, // the two halves of a capsule stay joined after landing
  wind: null,
  maxLevel: 20,
  defaultLevel: 5,
  /** How many germs a level has, and how many rows from the bottom they may fill. */
  germs: (level) => 4 * (level + 1),
  rows: (level) => (level < 15 ? 10 : level < 17 ? 11 : level < 19 ? 12 : 13),
  piecesPerSpeedup: 10,
  maxSpeedups: 49,
  /** Ticks per row. speed: 0 slow, 1 medium, 2 fast. */
  gravity: (speed, speedups) => GRAVITY[START[speed] + speedups],
};
