import { Router } from "express";
import { query } from "../db/pool.js";
import { ah } from "../lib/http.js";
import { requireAuth, requireRole } from "../lib/auth.js";
import { readinessOf } from "../ml/readiness.js";
import { irt } from "./learn.js";



export const meRouter = Router();
meRouter.use(requireAuth);

// The candidate's interview history with scores, newest first.
meRouter.get("/sessions", ah(async (req, res) => {
  const { rows } = await query(
    `SELECT r.id, r.mode, r.status, r.started_at, r.ended_at, r.hints_used, m.role,
            p.title AS problem_title, p.slug AS problem_slug, p.difficulty,
            s.overall, s.correctness, s.complexity, s.code_quality, s.communication
     FROM room_members m
     JOIN rooms r ON r.id=m.room_id
     JOIN problems p ON p.id=r.problem_id
     LEFT JOIN scorecards s ON s.room_id=r.id
     WHERE m.user_id=$1
     ORDER BY r.started_at DESC LIMIT 100`,
    [req.user!.id],
  );
  res.json({ sessions: rows });
}));

// Averages for the progress dashboard (candidate sessions only).
meRouter.get("/stats", ah(async (req, res) => {
  const { rows } = await query(
    `SELECT count(s.id)::int AS interviews,
            round(avg(s.overall))::int AS avg_overall,
            round(avg(s.correctness),1)::float AS avg_correctness,
            round(avg(s.complexity),1)::float AS avg_complexity,
            round(avg(s.code_quality),1)::float AS avg_code_quality,
            round(avg(s.communication),1)::float AS avg_communication,
            coalesce(sum(s.hints_used),0)::int AS hints_used
     FROM room_members m JOIN scorecards s ON s.room_id=m.room_id
     WHERE m.user_id=$1 AND m.role='candidate'`,
    [req.user!.id],
  );
  res.json({ stats: rows[0] });
}));

meRouter.get("/readiness", ah(async (req, res) => {
  const model = await irt();
  res.json({ readiness: readinessOf(model, req.user!.id) });
}));

// Placement-cell view: interview readiness of every student in the coordinator's college.
export const collegeRouter = Router();
collegeRouter.use(requireAuth, requireRole("coordinator", "admin"));

collegeRouter.get("/readiness", ah(async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email,
            count(s.id)::int AS interviews,
            round(avg(s.overall))::int AS avg_overall,
            max(r.ended_at) AS last_interview
     FROM users u
     LEFT JOIN room_members m ON m.user_id=u.id AND m.role='candidate'
     LEFT JOIN rooms r ON r.id=m.room_id
     LEFT JOIN scorecards s ON s.room_id=r.id
     WHERE u.college_id = (SELECT college_id FROM users WHERE id=$1)
     GROUP BY u.id ORDER BY avg_overall DESC NULLS LAST`,
    [req.user!.id],
  );
  const model = await irt();
  res.json({ students: rows.map((r) => ({ ...r, readiness: readinessOf(model, r.id) })) });
}));
