import { pool, migrate } from "./pool.js";
import { problems, starterCode } from "./problems.js";

// Creates the schema and loads the problem bank. Expected outputs are computed
// from each problem's reference solution. Safe to run again: problems are upserted.
export async function seed() {
  await migrate();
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
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

if (process.argv[1]?.endsWith("seed.ts") || process.argv[1]?.endsWith("seed.js")) {
  seed()
    .then(() => { console.log(`Seeded ${problems.length} problems`); return pool.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
