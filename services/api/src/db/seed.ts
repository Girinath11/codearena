import { pool, migrate } from "./pool.js";
import { problems, starterCode } from "./problems.js";

// Bump this whenever problems or their tests change. The server reloads the problem
// bank only when the version differs, so waking a sleeping free server stays fast.
export const SEED_VERSION = "2026-12-08.1";

// Creates the schema and loads the problem bank. Expected outputs are computed
// from each problem's reference solution. Safe to run again: problems are upserted.
export async function seed(force = false) {
  await migrate();
  await pool.query(`CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const cur = await pool.query(`SELECT value FROM app_meta WHERE key='seed_version'`);
  if (!force && cur.rows[0]?.value === SEED_VERSION) return false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const p of problems) {
      const { rows } = await client.query(
        `INSERT INTO problems (slug, title, difficulty, statement, tags, starter_code, hints, optimal)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (slug) DO UPDATE SET title=EXCLUDED.title, difficulty=EXCLUDED.difficulty,
           statement=EXCLUDED.statement, tags=EXCLUDED.tags, starter_code=EXCLUDED.starter_code,
           hints=EXCLUDED.hints, optimal=EXCLUDED.optimal
         RETURNING id`,
        [p.slug, p.title, p.difficulty, p.statement, p.tags, starterCode, p.hints, p.optimal],
      );
      const problemId = rows[0].id;
      await client.query("DELETE FROM test_cases WHERE problem_id = $1", [problemId]);
      const cases = [
        ...p.samples.map((input) => ({ input, hidden: false })),
        ...p.hidden().map((input) => ({ input, hidden: true })),
      ];
      let pos = 0;
      for (const c of cases) {
        await client.query(
          `INSERT INTO test_cases (problem_id, input, expected_output, is_hidden, position) VALUES ($1,$2,$3,$4,$5)`,
          [problemId, c.input + "\n", p.solve(c.input), c.hidden, pos++],
        );
      }
    }
    await client.query(
      `INSERT INTO app_meta (key, value) VALUES ('seed_version', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`,
      [SEED_VERSION],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return true;
}

if (process.argv[1]?.endsWith("seed.ts") || process.argv[1]?.endsWith("seed.js")) {
  seed(true)
    .then(() => { console.log(`Seeded ${problems.length} problems`); return pool.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
