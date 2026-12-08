import { Router } from "express";
import { query } from "../db/pool.js";
import { ah, HttpError } from "../lib/http.js";
import { requireAuth } from "../lib/auth.js";

export const problemsRouter = Router();

problemsRouter.get("/", requireAuth, ah(async (_req, res) => {
  const { rows } = await query(
    `SELECT id, slug, title, difficulty, tags FROM problems
     ORDER BY CASE difficulty WHEN 'easy' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, title`,
  );
  res.json({ problems: rows });
}));

problemsRouter.get("/:slug", requireAuth, ah(async (req, res) => {
  const { rows } = await query(
    `SELECT id, slug, title, difficulty, tags, statement, starter_code FROM problems WHERE slug=$1`,
    [req.params.slug],
  );
  if (!rows.length) throw new HttpError(404, "Problem not found");
  // Only sample tests are sent to the browser; hidden tests never leave the server.
  const samples = await query(
    `SELECT input, expected_output FROM test_cases WHERE problem_id=$1 AND NOT is_hidden ORDER BY position`,
    [rows[0].id],
  );
  res.json({ problem: { ...rows[0], samples: samples.rows } });
}));
