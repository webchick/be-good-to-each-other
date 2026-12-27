// Storm clouds: a wider sky, kites that part ways when they land, and wind.

const START = [46, 32, 22]; // ticks per row for slow, medium and fast

export default {
  width: 10,
  height: 15,
  linked: false, // a pair of kites separates on landing and each falls on its own
  /** After every eighth pair, a gust pushes the top kite of each column one step. */
  wind: { every: 8 },
  maxLevel: 15,
  defaultLevel: 4,
  /** How many clouds a level has, and how many rows from the bottom they may fill. */
  germs: (level) => 5 * (level + 1),
  rows: (level) => 8 + Math.floor(level / 5),
  piecesPerSpeedup: 12,
  maxSpeedups: 40,
  /** Ticks per row. speed: 0 slow, 1 medium, 2 fast. */
  gravity: (speed, speedups) => Math.max(5, Math.round(START[speed] * 0.94 ** speedups)),
};
