// Gamified learning: XP, levels, streaks, badges, Quick Fire rounds, the daily
// challenge, a weekly leaderboard, and the adaptive "next best problem".

import { Router } from "express";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { query } from "../db/pool.js";
import { ah, HttpError } from "../lib/http.js";
import { requireAuth } from "../lib/auth.js";
import { redis } from "../lib/redis.js";
import { banks, GAME_INFO, ROUND_SECONDS, ROUND_SIZE, scoreRound, type Game } from "../learn/quickfire.js";
import { fitIrt, solveChance, SWEET_SPOT, type Attempt, type IrtModel } from "../ml/readiness.js";

export const learnRouter = Router();
learnRouter.use(requireAuth);

// ---------- XP and levels ----------
// XP: interview score (0-100) + 50 for a full solve + Quick Fire points / 10 + 100 for each daily challenge solved.
export const levelFor = (xp: number) => Math.floor(Math.sqrt(xp / 60)) + 1;
export const xpForLevel = (level: number) => 60 * (level - 1) ** 2;

export function dailyProblemIndex(date: Date, count: number) {
  const day = Math.floor((date.getTime() + 5.5 * 3600_000) / 86_400_000); // India time
  return ((day * 7919) % count + count) % count;
}

async function dailyProblem() {
  const { rows } = await query(`SELECT slug, title, difficulty, tags FROM problems ORDER BY slug`);
  return rows[dailyProblemIndex(new Date(), rows.length)];
}

const BADGES = [
  { id: "first", icon: "🚀", name: "First Interview", desc: "Finish your first interview" },
  { id: "optimal", icon: "⚡", name: "Optimal", desc: "Measured at the optimal complexity" },
  { id: "nohint", icon: "🧠", name: "No Hints Needed", desc: "Full solve without a hint" },
  { id: "speed", icon: "⏱️", name: "Speedrunner", desc: "Full solve in under 10 minutes" },
  { id: "streak3", icon: "🔥", name: "On Fire", desc: "3-day streak" },
  { id: "streak7", icon: "🏆", name: "Unstoppable", desc: "7-day streak" },
  { id: "polyglot", icon: "🌐", name: "Polyglot", desc: "Solve in 2 or more languages" },
  { id: "qf1000", icon: "🎯", name: "Sharpshooter", desc: "1,000+ in one Quick Fire round" },
  { id: "combo10", icon: "💥", name: "Perfect Round", desc: "10 in a row in Quick Fire" },
  { id: "daily", icon: "📅", name: "Daily Grinder", desc: "Solve a daily challenge" },
];

learnRouter.get("/progress", ah(async (req, res) => {
  const uid = req.user!.id;
  const [cards, qf, days, langs] = await Promise.all([
    query(
      `SELECT s.overall, s.correctness, s.hints_used, s.analysis, r.started_at, r.ended_at
       FROM scorecards s JOIN rooms r ON r.id=s.room_id JOIN room_members m ON m.room_id=r.id AND m.role='candidate'
       WHERE m.user_id=$1`, [uid]),
    query(`SELECT coalesce(sum(score),0)::int AS pts, coalesce(max(score),0)::int AS best, coalesce(max(best_combo),0)::int AS combo FROM quickfire_scores WHERE user_id=$1`, [uid]),
    query(
      `SELECT DISTINCT to_char(ts AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS d FROM (
         SELECT s.created_at AS ts FROM scorecards s JOIN room_members m ON m.room_id=s.room_id AND m.role='candidate' WHERE m.user_id=$1
         UNION ALL SELECT created_at FROM quickfire_scores WHERE user_id=$1) x ORDER BY d DESC LIMIT 60`, [uid]),
    query(`SELECT count(DISTINCT language)::int AS n FROM submissions WHERE user_id=$1 AND kind='submit' AND status='accepted'`, [uid]),
  ]);

  // Daily challenges solved: compare each solved interview's problem with that day's daily problem.
  const all = await query(`SELECT slug FROM problems ORDER BY slug`);
  const solvedDays = await query(
    `SELECT p.slug, r.started_at FROM scorecards s JOIN rooms r ON r.id=s.room_id JOIN problems p ON p.id=r.problem_id
     JOIN room_members m ON m.room_id=r.id AND m.role='candidate' WHERE m.user_id=$1 AND s.correctness=10`, [uid]);
  const dailySolved = solvedDays.rows.filter((r) => all.rows[dailyProblemIndex(new Date(r.started_at), all.rows.length)]?.slug === r.slug).length;

  const fullSolves = cards.rows.filter((c) => c.correctness === 10);
  const xp = cards.rows.reduce((a, c) => a + c.overall, 0) + fullSolves.length * 50 + Math.round(qf.rows[0].pts / 10) + dailySolved * 100;
  const level = levelFor(xp);

  // Streak: consecutive days with activity, ending today or yesterday (India time).
  const today = new Date(Date.now() + 5.5 * 3600_000);
  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const active = new Set<string>(days.rows.map((r) => r.d));
  let streak = 0;
  const cursor = new Date(today);
  if (!active.has(dayKey(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  while (active.has(dayKey(cursor))) { streak++; cursor.setUTCDate(cursor.getUTCDate() - 1); }

  const earned = new Set<string>();
  if (cards.rows.length) earned.add("first");
  if (cards.rows.some((c) => c.analysis?.complexity?.score === 10 && c.correctness === 10)) earned.add("optimal");
  if (fullSolves.some((c) => c.hints_used === 0)) earned.add("nohint");
  if (fullSolves.some((c) => c.ended_at && new Date(c.ended_at).getTime() - new Date(c.started_at).getTime() < 10 * 60_000)) earned.add("speed");
  if (streak >= 3) earned.add("streak3");
  if (streak >= 7) earned.add("streak7");
  if (langs.rows[0].n >= 2) earned.add("polyglot");
  if (qf.rows[0].best >= 1000) earned.add("qf1000");
  if (qf.rows[0].combo >= 10) earned.add("combo10");
  if (dailySolved) earned.add("daily");

  res.json({
    progress: {
      xp, level, levelStart: xpForLevel(level), levelEnd: xpForLevel(level + 1), streak,
      activeToday: active.has(dayKey(today)),
      badges: BADGES.map((b) => ({ ...b, earned: earned.has(b.id) })),
    },
  });
}));

// ---------- daily challenge + adaptive recommendation ----------

let irtCache: { at: number; model: IrtModel } | null = null;
async function irt(): Promise<IrtModel> {
  if (irtCache && Date.now() - irtCache.at < 60_000) return irtCache.model;
  const { rows } = await query(
    `SELECT m.user_id AS student, p.slug AS problem, p.difficulty, s.overall,
            extract(epoch FROM now() - s.created_at) / 86400 AS age
     FROM scorecards s JOIN rooms r ON r.id=s.room_id JOIN problems p ON p.id=r.problem_id
     JOIN room_members m ON m.room_id=r.id AND m.role='candidate'`);
  const attempts: Attempt[] = rows.map((r) => ({ student: r.student, problem: r.problem, difficultyLabel: r.difficulty, outcome: r.overall / 100, ageDays: Number(r.age) }));
  irtCache = { at: Date.now(), model: fitIrt(attempts) };
  return irtCache.model;
}
export { irt };

learnRouter.get("/daily", ah(async (_req, res) => {
  res.json({ daily: await dailyProblem() });
}));

learnRouter.get("/recommend", ah(async (req, res) => {
  const uid = req.user!.id;
  const [model, problems, history] = await Promise.all([
    irt(),
    query(`SELECT slug, title, difficulty, tags FROM problems`),
    query(
      `SELECT p.slug, p.tags, s.overall, s.correctness FROM scorecards s JOIN rooms r ON r.id=s.room_id JOIN problems p ON p.id=r.problem_id
       JOIN room_members m ON m.room_id=r.id AND m.role='candidate' WHERE m.user_id=$1`, [uid]),
  ]);
  const solved = new Set(history.rows.filter((h) => h.correctness === 10).map((h) => h.slug));
  // Topic mastery: average interview score per tag.
  const byTag = new Map<string, number[]>();
  for (const h of history.rows) for (const t of h.tags) byTag.set(t, [...(byTag.get(t) ?? []), h.overall]);
  const mastery = [...byTag].map(([tag, xs]) => ({ tag, score: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), attempts: xs.length }))
    .sort((a, b) => a.score - b.score);
  const weakest = new Set(mastery.filter((m) => m.score < 70).map((m) => m.tag));
  // Pick the unsolved problem whose predicted solve chance is closest to the sweet spot,
  // nudged towards the student's weakest topics.
  const ranked = problems.rows
    .filter((p) => !solved.has(p.slug))
    .map((p) => {
      const chance = solveChance(model, uid, p.slug, p.difficulty);
      const weakBonus = p.tags.some((t: string) => weakest.has(t)) ? 0.08 : 0;
      return { ...p, chance: Math.round(chance * 100), fit: Math.abs(chance - SWEET_SPOT) - weakBonus };
    })
    .sort((a, b) => a.fit - b.fit);
  const pick = ranked[0] ?? null;
  const reason = !pick ? "You have solved every problem. Try them in another language!"
    : pick.tags.some((t: string) => weakest.has(t)) ? `Targets your weakest topic (${pick.tags.find((t: string) => weakest.has(t))}) at a ${pick.chance}% predicted solve chance: the learning sweet spot.`
    : `Predicted solve chance ${pick.chance}%: hard enough to grow, easy enough to finish.`;
  res.json({ recommend: pick ? { slug: pick.slug, title: pick.title, difficulty: pick.difficulty, chance: pick.chance, reason } : null, mastery });
}));

// ---------- Quick Fire ----------

const GAMES = ["bigo", "output", "pattern"] as const;

learnRouter.get("/quickfire/games", (_req, res) => {
  res.json({ games: GAMES.map((g) => ({ id: g, ...GAME_INFO[g], seconds: ROUND_SECONDS, questions: ROUND_SIZE })) });
});

// A round is a random sample of questions without the answers. The server remembers
// which questions it handed out, so the score can only count those.
learnRouter.post("/quickfire/start", ah(async (req, res) => {
  const game = z.object({ game: z.enum(GAMES) }).parse(req.body).game as Game;
  const pool = [...banks[game]];
  for (let i = pool.length - 1; i > 0; i--) { const j = randomInt(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const items = pool.slice(0, ROUND_SIZE);
  const roundId = `${Date.now().toString(36)}${randomInt(1e9).toString(36)}`;
  const state: RoundState = { game, ids: items.map((i) => i.id), started: Date.now(), last: Date.now(), answers: [] };
  await redis.set(roundKey(req.user!.id, roundId), JSON.stringify(state), "EX", 600);
  res.json({ roundId, game, seconds: ROUND_SECONDS, items: items.map(({ answer: _a, why: _w, ...rest }) => rest) });
}));

// Each answer is checked on the server straight away, timed by the server, and
// explained, so the player learns on the spot and the score cannot be faked.
type RoundState = { game: Game; ids: string[]; started: number; last: number; answers: { id: string; choice: number; ms: number }[] };
const roundKey = (uid: string, id: string) => `qf:${uid}:${id}`;

learnRouter.post("/quickfire/answer", ah(async (req, res) => {
  const body = z.object({ roundId: z.string().max(40), id: z.string().max(10), choice: z.number().int().min(0).max(10) }).parse(req.body);
  const key = roundKey(req.user!.id, body.roundId);
  const raw = await redis.get(key);
  if (!raw) throw new HttpError(409, "This round has expired. Start a new one.");
  const round: RoundState = JSON.parse(raw);
  if (Date.now() - round.started > (ROUND_SECONDS + 3) * 1000) throw new HttpError(409, "Time is up!");
  if (!round.ids.includes(body.id) || round.answers.some((a) => a.id === body.id)) throw new HttpError(400, "Already answered");
  const now = Date.now();
  round.answers.push({ id: body.id, choice: body.choice, ms: now - round.last });
  round.last = now;
  await redis.set(key, JSON.stringify(round), "KEEPTTL");
  const sofar = scoreRound(banks[round.game], round.answers);
  const mine = sofar.results[sofar.results.length - 1];
  let combo = 0;
  for (let k = sofar.results.length - 1; k >= 0 && sofar.results[k].right; k--) combo++;
  res.json({ right: mine.right, answer: mine.answer, why: mine.why, combo, score: sofar.score });
}));

learnRouter.post("/quickfire/finish", ah(async (req, res) => {
  const body = z.object({ roundId: z.string().max(40) }).parse(req.body);
  const raw = await redis.getdel(roundKey(req.user!.id, body.roundId)); // one finish per round
  if (!raw) throw new HttpError(409, "This round has already ended.");
  const round: RoundState = JSON.parse(raw);
  const result = scoreRound(banks[round.game], round.answers);
  await query(
    `INSERT INTO quickfire_scores (user_id, game, score, correct, total, best_combo) VALUES ($1,$2,$3,$4,$5,$6)`,
    [req.user!.id, round.game, result.score, result.correct, round.ids.length, result.bestCombo],
  );
  const best = await query(`SELECT max(score)::int AS best FROM quickfire_scores WHERE user_id=$1 AND game=$2`, [req.user!.id, round.game]);
  res.json({ ...result, total: round.ids.length, personalBest: best.rows[0].best, newBest: best.rows[0].best === result.score && result.score > 0 });
}));

// Weekly leaderboard across interviews and Quick Fire.
learnRouter.get("/leaderboard", ah(async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.name, sum(pts)::int AS xp FROM (
       SELECT m.user_id, s.overall + CASE WHEN s.correctness=10 THEN 50 ELSE 0 END AS pts
       FROM scorecards s JOIN room_members m ON m.room_id=s.room_id AND m.role='candidate'
       WHERE s.created_at > now() - interval '7 days'
       UNION ALL
       SELECT user_id, score / 10 FROM quickfire_scores WHERE created_at > now() - interval '7 days'
     ) x JOIN users u ON u.id=x.user_id GROUP BY u.id ORDER BY xp DESC LIMIT 10`);
  res.json({ leaderboard: rows.map((r, i) => ({ rank: i + 1, name: r.name, xp: r.xp, you: r.id === req.user!.id })) });
}));
