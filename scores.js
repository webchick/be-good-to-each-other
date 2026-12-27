// High score boards, one per link: the family's, and perhaps one for a stream. Kept in
// Postgres when there's a database address, otherwise in memory, for trying it out.
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const TOP = 10;
const RETRY_MS = [500, 3000, 10_000];

/** Both kinds have add(board, entry), which resolves to the entry's rank, top(board) and close(). */
export function openScores(edition, url) {
  return url ? postgres(edition, url) : memory();
}

function memory() {
  const boards = new Map();
  const listFor = (board) => boards.get(board) ?? boards.set(board, []).get(board);
  return {
    async add(board, entry) {
      const list = listFor(board);
      // Ties go to whoever got there first.
      const behind = list.findIndex((e) => e.score < entry.score);
      const at = behind < 0 ? list.length : behind;
      list.splice(at, 0, entry);
      return at + 1;
    },
    async top(board) { return listFor(board).slice(0, TOP); },
    async close() {},
  };
}

function postgres(edition, url) {
  // Idle connections close quickly, so a database that sleeps when unused can do so.
  const pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
  pool.on('error', () => {}); // an idle connection dropped; the next query opens another

  let ready;
  const query = async (...args) => {
    // The lock is for two servers starting at once, as they do during a deploy.
    ready ??= pool.query(`
      SELECT pg_advisory_xact_lock(7204);
      CREATE TABLE IF NOT EXISTS scores (
        id uuid PRIMARY KEY,
        edition text NOT NULL,
        name text NOT NULL,
        score integer NOT NULL,
        level integer NOT NULL,
        speed integer NOT NULL,
        challenges text[] NOT NULL,
        at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE scores ADD COLUMN IF NOT EXISTS board text NOT NULL DEFAULT 'family';
      CREATE INDEX IF NOT EXISTS scores_best ON scores (edition, score DESC, at);
    `);
    try { await ready; } catch (error) { ready = null; throw error; }
    return pool.query(...args);
  };

  async function save(id, board, { name, score, level, speed, challenges }) {
    // The id makes a retry harmless if the first try did get through.
    await query(
      'INSERT INTO scores (id, edition, name, score, level, speed, challenges, board) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING',
      [id, edition, name, score, level, speed, challenges, board],
    );
    const { rows } = await query(
      `SELECT count(*)::int + 1 AS rank FROM scores, (SELECT at FROM scores WHERE id = $1) mine
       WHERE edition = $2 AND board = $4 AND id <> $1 AND (score > $3 OR (score = $3 AND scores.at <= mine.at))`,
      [id, edition, score, board],
    );
    return rows[0].rank;
  }

  return {
    async add(board, entry) {
      const id = randomUUID();
      for (let tries = 0; ; tries++) {
        try { return await save(id, board, entry); } catch (error) {
          if (tries === RETRY_MS.length) throw error;
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS[tries]).unref());
        }
      }
    },
    async top(board) {
      const { rows } = await query(
        'SELECT name, score, level, speed, challenges FROM scores WHERE edition = $1 AND board = $2 ORDER BY score DESC, at LIMIT $3',
        [edition, board, TOP],
      );
      return rows;
    },
    close: () => pool.end(),
  };
}
