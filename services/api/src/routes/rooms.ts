import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../db/pool.js";
import { ah, HttpError } from "../lib/http.js";
import { requireAuth } from "../lib/auth.js";
import { redis } from "../lib/redis.js";
import { config } from "../config.js";
import { enqueueRun, LANGUAGES } from "../lib/runs.js";
import { buildScorecard, interviewerReply, nextHint, stuckNudge, MAX_HINT_LEVEL, type ProblemInfo } from "../lib/interviewer.js";
import { analyseComplexity, raceVsOptimal } from "../ml/analysis.js";
import { traceRun } from "../ml/tracer.js";
import { judgeReported, type Reported } from "../lib/judge.js";
import { saveResult } from "../lib/runs.js";
import { combine, empiricalComplexity, staticComplexity, type Sample } from "../ml/bigO.js";
import { profiles } from "../ml/profiles.js";
import { referenceSolutions } from "../ml/references.js";
import { raceFromVerdicts } from "../ml/analysis.js";
import { analyseIntegrity, type EditorSignal } from "../ml/integrity.js";
import { stuckProbability, STUCK_THRESHOLD, NUDGE_COOLDOWN_MS } from "../ml/stuck.js";
import { buildStuckFeatures } from "../ml/telemetry.js";
import type { ComplexityClass } from "../ml/bigO.js";

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

// ---------- helpers ----------

async function getRoom(idParam: string | string[]) {
  const id = String(idParam);
  if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, "Room not found");
  const { rows } = await query(
    `SELECT r.*, p.slug AS problem_slug, p.title AS problem_title, p.statement, p.hints, p.optimal, p.difficulty
     FROM rooms r JOIN problems p ON p.id=r.problem_id WHERE r.id=$1`,
    [id],
  );
  if (!rows.length) throw new HttpError(404, "Room not found");
  return rows[0];
}

async function requireMember(req: Request, roomId: string) {
  const { rows } = await query(`SELECT role FROM room_members WHERE room_id=$1 AND user_id=$2`, [roomId, req.user!.id]);
  if (!rows.length) throw new HttpError(403, "Join the room first");
  return rows[0].role as "candidate" | "interviewer";
}

const problemInfo = (room: any): ProblemInfo => ({
  title: room.problem_title, statement: room.statement, hints: room.hints, optimal: room.optimal, difficulty: room.difficulty,
});

// Daily AI budget per user, counted in Redis. Keeps LLM costs under control.
async function spendAiCredit(userId: string) {
  const key = `ai:${userId}:${new Date().toISOString().slice(0, 10)}`;
  const used = await redis.incr(key);
  if (used === 1) await redis.expire(key, 60 * 60 * 26);
  if (used > config.aiDailyLimitPerUser) throw new HttpError(429, "Daily AI limit reached. Try again tomorrow.");
}

async function logEvent(roomId: string, userId: string | null, type: string, payload: object = {}) {
  await query(`INSERT INTO events (room_id, user_id, type, payload) VALUES ($1,$2,$3,$4)`, [roomId, userId, type, payload]);
}

// ---------- rooms ----------

const createSchema = z.object({
  problemSlug: z.string(),
  mode: z.enum(["ai", "peer"]),
  role: z.enum(["candidate", "interviewer"]).default("candidate"),
});

roomsRouter.post("/", ah(async (req, res) => {
  const body = createSchema.parse(req.body);
  if (body.mode === "ai" && body.role !== "candidate") throw new HttpError(400, "In AI mode you are the candidate");
  const p = await query(`SELECT id FROM problems WHERE slug=$1`, [body.problemSlug]);
  if (!p.rowCount) throw new HttpError(404, "Problem not found");
  const { rows } = await query(
    `INSERT INTO rooms (problem_id, host_id, mode) VALUES ($1,$2,$3) RETURNING id`,
    [p.rows[0].id, req.user!.id, body.mode],
  );
  const roomId = rows[0].id;
  await query(`INSERT INTO room_members (room_id, user_id, role) VALUES ($1,$2,$3)`, [roomId, req.user!.id, body.role]);
  if (body.mode === "ai") {
    await query(
      `INSERT INTO messages (room_id, sender, body) VALUES ($1,'ai',$2)`,
      [roomId, "Hi! I'll be your interviewer today. Read the problem, then tell me your first idea and its complexity before you start coding. Ask me anything about the problem."],
    );
  }
  await logEvent(roomId, req.user!.id, "room_created", { mode: body.mode });
  res.status(201).json({ room: { id: roomId } });
}));

roomsRouter.post("/:id/join", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  if (room.status !== "active") throw new HttpError(409, "This interview has ended");
  const existing = await query(`SELECT role FROM room_members WHERE room_id=$1 AND user_id=$2`, [room.id, req.user!.id]);
  if (existing.rowCount) return res.json({ role: existing.rows[0].role });
  if (room.mode === "ai") throw new HttpError(403, "AI interviews are private");
  const members = await query(`SELECT role FROM room_members WHERE room_id=$1`, [room.id]);
  if (members.rowCount! >= 4) throw new HttpError(409, "Room is full");
  // The newcomer takes the role nobody has yet; candidate if both are taken.
  const taken = new Set(members.rows.map((m) => m.role));
  const role = !taken.has("candidate") ? "candidate" : !taken.has("interviewer") ? "interviewer" : "candidate";
  await query(`INSERT INTO room_members (room_id, user_id, role) VALUES ($1,$2,$3)`, [room.id, req.user!.id, role]);
  await query(`INSERT INTO messages (room_id, sender, body) VALUES ($1,'system',$2)`, [room.id, `${req.user!.name} joined as ${role}`]);
  await logEvent(room.id, req.user!.id, "joined", { role });
  res.json({ role });
}));

roomsRouter.get("/:id", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  const myRole = await requireMember(req, room.id);
  const [problem, samples, members, card] = await Promise.all([
    query(`SELECT slug, title, difficulty, tags, statement, starter_code FROM problems WHERE id=$1`, [room.problem_id]),
    query(`SELECT input, expected_output FROM test_cases WHERE problem_id=$1 AND NOT is_hidden ORDER BY position`, [room.problem_id]),
    query(`SELECT u.id, u.name, m.role FROM room_members m JOIN users u ON u.id=m.user_id WHERE m.room_id=$1 ORDER BY m.joined_at`, [room.id]),
    query(`SELECT * FROM scorecards WHERE room_id=$1`, [room.id]),
  ]);
  res.json({
    room: {
      id: room.id, mode: room.mode, status: room.status, hintsUsed: room.hints_used, maxHints: MAX_HINT_LEVEL,
      startedAt: room.started_at, endedAt: room.ended_at, myRole,
      problem: { ...problem.rows[0], samples: samples.rows },
      members: members.rows,
      scorecard: card.rows[0] ?? null,
    },
  });
}));

// ---------- running code ----------

const runSchema = z.object({
  language: z.enum(LANGUAGES),
  code: z.string().min(1).max(64 * 1024),
  kind: z.enum(["run", "submit"]),
});

roomsRouter.post("/:id/runs", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  if (room.status !== "active") throw new HttpError(409, "This interview has ended");
  const body = runSchema.parse(req.body);
  if (config.execution === "browser" && !["python", "javascript"].includes(body.language)) {
    throw new HttpError(400, "On this server, code runs in your browser: choose Python or JavaScript");
  }

  // Simple per-user rate limit: 10 runs per 30 seconds.
  const rl = `runs:${req.user!.id}:${Math.floor(Date.now() / 30000)}`;
  const n = await redis.incr(rl);
  if (n === 1) await redis.expire(rl, 40);
  if (n > 10) throw new HttpError(429, "Too many runs, wait a few seconds");

  // "run" uses sample tests only; "submit" also uses hidden tests.
  const tests = await query(
    `SELECT input, expected_output FROM test_cases WHERE problem_id=$1 ${body.kind === "run" ? "AND NOT is_hidden" : ""} ORDER BY position`,
    [room.problem_id],
  );
  const { rows } = await query(
    `INSERT INTO submissions (room_id, user_id, kind, language, code, total) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [room.id, req.user!.id, body.kind, body.language, body.code, tests.rowCount],
  );
  await logEvent(room.id, req.user!.id, body.kind, { submissionId: rows[0].id, language: body.language });
  if (config.execution === "browser") {
    // The browser runs the tests. Expected outputs are sent only for sample runs;
    // for a submission they stay on the server, which judges the reported output.
    return res.status(202).json({
      submission: { id: rows[0].id, status: "running" },
      browser: {
        timeLimitMs: 5000,
        tests: tests.rows.map((t, index) => ({ index, input: t.input, ...(body.kind === "run" ? { expected: t.expected_output } : {}) })),
      },
    });
  }
  await enqueueRun({
    id: rows[0].id,
    language: body.language,
    code: body.code,
    tests: tests.rows.map((t) => ({ input: t.input, expected: t.expected_output })),
    timeLimitMs: body.language === "java" ? 4000 : 2000,
    memoryMb: 256,
  });
  res.status(202).json({ submission: { id: rows[0].id, status: "queued" } });
}));

// Browser execution: the browser reports what the code printed; the server judges it.
const reportSchema = z.object({
  compileOutput: z.string().max(20000).optional(),
  results: z.array(z.object({
    index: z.number().int().min(0).max(100),
    status: z.enum(["ok", "runtime_error", "time_limit", "internal_error"]),
    stdout: z.string().max(8 * 1024 * 1024).optional(),
    stderr: z.string().max(20000).optional(),
    timeMs: z.number().min(0).max(600000),
  })).max(100),
});

roomsRouter.post("/:id/runs/:sid/report", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const body = reportSchema.parse(req.body);
  const sub = await query(`SELECT id, kind, user_id FROM submissions WHERE id=$1 AND room_id=$2 AND finished_at IS NULL`, [String(req.params.sid), room.id]);
  if (!sub.rowCount || sub.rows[0].user_id !== req.user!.id) throw new HttpError(404, "Run not found or already judged");
  const tests = await query(
    `SELECT expected_output FROM test_cases WHERE problem_id=$1 ${sub.rows[0].kind === "run" ? "AND NOT is_hidden" : ""} ORDER BY position`,
    [room.problem_id],
  );
  await saveResult(judgeReported(sub.rows[0].id, tests.rows.map((t) => t.expected_output), body.results as Reported[], body.compileOutput));
  res.json({ ok: true });
}));

roomsRouter.get("/:id/runs/:sid", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const { rows } = await query(
    `SELECT s.id, s.kind, s.language, s.status, s.passed, s.total, s.runtime_ms, s.results, s.created_at, s.finished_at
     FROM submissions s WHERE s.id=$1 AND s.room_id=$2`,
    [req.params.sid, room.id],
  );
  if (!rows.length) throw new HttpError(404, "Run not found");
  const s = rows[0];
  // For hidden tests, only the verdict is shown: never the input or output.
  if (s.results?.tests) {
    const samples = await query(
      `SELECT input, expected_output FROM test_cases WHERE problem_id=$1 AND NOT is_hidden ORDER BY position`,
      [room.problem_id],
    );
    s.results.tests = s.results.tests.map((t: any) => {
      const sample = samples.rows[t.index];
      return sample
        ? { ...t, hidden: false, input: sample.input, expected: sample.expected_output }
        : { index: t.index, status: t.status, timeMs: t.timeMs, hidden: true };
    });
  }
  res.json({ submission: s });
}));

roomsRouter.get("/:id/runs", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const { rows } = await query(
    `SELECT id, kind, language, status, passed, total, runtime_ms, created_at FROM submissions WHERE room_id=$1 ORDER BY created_at DESC LIMIT 50`,
    [room.id],
  );
  res.json({ submissions: rows });
}));

// ---------- chat with the AI interviewer (or between peers) ----------

roomsRouter.get("/:id/messages", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const { rows } = await query(
    `SELECT m.id, m.sender, m.body, m.created_at, u.name AS author FROM messages m LEFT JOIN users u ON u.id=m.user_id
     WHERE m.room_id=$1 ORDER BY m.created_at`,
    [room.id],
  );
  res.json({ messages: rows });
}));

const messageSchema = z.object({ body: z.string().trim().min(1).max(2000), code: z.string().max(64 * 1024).default("") });

roomsRouter.post("/:id/messages", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  const role = await requireMember(req, room.id);
  if (room.status !== "active") throw new HttpError(409, "This interview has ended");
  const body = messageSchema.parse(req.body);
  await query(`INSERT INTO messages (room_id, user_id, sender, body) VALUES ($1,$2,$3,$4)`, [room.id, req.user!.id, role, body.body]);

  let reply: string | null = null;
  if (room.mode === "ai") {
    await spendAiCredit(req.user!.id);
    const [history, lastRun] = await Promise.all([
      query(`SELECT sender, body FROM messages WHERE room_id=$1 ORDER BY created_at`, [room.id]),
      query(`SELECT kind, status, passed, total, created_at FROM submissions WHERE room_id=$1 AND finished_at IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [room.id]),
    ]);
    try {
      reply = await interviewerReply(problemInfo(room), room.hints_used, history.rows, body.code, lastRun.rows[0]);
    } catch (e) {
      console.error("AI reply failed", e);
      reply = "Sorry, I lost my train of thought for a second. Could you repeat that?";
    }
    await query(`INSERT INTO messages (room_id, sender, body) VALUES ($1,'ai',$2)`, [room.id, reply]);
  }
  res.status(201).json({ reply });
}));

// ---------- hint ladder ----------

roomsRouter.post("/:id/hints", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  const role = await requireMember(req, room.id);
  if (role !== "candidate") throw new HttpError(403, "Only the candidate can ask for hints");
  if (room.status !== "active") throw new HttpError(409, "This interview has ended");
  if (room.hints_used >= MAX_HINT_LEVEL) throw new HttpError(409, "No hints left");
  const code = z.object({ code: z.string().max(64 * 1024).default("") }).parse(req.body).code;
  // Atomic increment, so two quick clicks cannot both get the same level.
  const upd = await query(
    `UPDATE rooms SET hints_used = hints_used + 1 WHERE id=$1 AND hints_used < $2 RETURNING hints_used`,
    [room.id, MAX_HINT_LEVEL],
  );
  if (!upd.rowCount) throw new HttpError(409, "No hints left");
  const level = upd.rows[0].hints_used;
  if (room.mode === "ai") await spendAiCredit(req.user!.id);
  const hint = await nextHint(problemInfo(room), level, code);
  await query(`INSERT INTO messages (room_id, sender, body) VALUES ($1,'ai',$2)`, [room.id, `Hint ${level}/${MAX_HINT_LEVEL}: ${hint}`]);
  await logEvent(room.id, req.user!.id, "hint", { level });
  res.json({ level, hint, remaining: MAX_HINT_LEVEL - level });
}));

// ---------- replay events ----------

const eventsSchema = z.object({
  events: z.array(z.object({ type: z.enum(["snapshot", "language"]), payload: z.record(z.string(), z.any()) })).max(50),
});

roomsRouter.post("/:id/events", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const { events } = eventsSchema.parse(req.body);
  for (const e of events) {
    if (JSON.stringify(e.payload).length > 70 * 1024) continue;
    await logEvent(room.id, req.user!.id, e.type, e.payload);
  }
  res.status(201).json({ saved: events.length });
}));

roomsRouter.get("/:id/events", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const { rows } = await query(
    `SELECT id, user_id, type, payload, ts FROM events WHERE room_id=$1 ORDER BY id LIMIT 5000`,
    [room.id],
  );
  res.json({ events: rows });
}));

// ---------- live telemetry: Stuck Detector + Integrity Guard ----------

const signalSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("paste"), chars: z.number().int().min(0).max(1e6), t: z.number() }),
  z.object({ type: z.literal("insert"), chars: z.number().int().min(0).max(1e6), t: z.number() }),
  z.object({ type: z.literal("typing"), chars: z.number().int().min(0).max(1e6), ms: z.number().min(0).max(1e7), t: z.number() }),
  z.object({ type: z.literal("blur"), ms: z.number().min(0).max(1e8), t: z.number() }),
]);
const telemetrySchema = z.object({
  activity: z.object({
    idle_seconds: z.number(), edits_per_min: z.number(), delete_ratio: z.number(), code_growth_chars: z.number(),
  }),
  signals: z.array(signalSchema).max(200).default([]),
  code: z.string().max(64 * 1024).default(""),
});

roomsRouter.post("/:id/telemetry", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  const role = await requireMember(req, room.id);
  if (role !== "candidate" || room.status !== "active") return res.json({ stuck: null, nudged: false });
  const body = telemetrySchema.parse(req.body);
  for (const sig of body.signals) await logEvent(room.id, req.user!.id, "integrity", sig);

  const features = await buildStuckFeatures(room.id, body.activity);
  const p = stuckProbability(features);
  let nudged = false;
  if (p !== null && p >= STUCK_THRESHOLD && room.mode === "ai") {
    // At most one nudge every few minutes, shared across API instances through Redis.
    const ok = await redis.set(`nudge:${room.id}`, "1", "PX", NUDGE_COOLDOWN_MS, "NX");
    if (ok) {
      const why = `idle ${Math.round(features.idle_seconds)}s, ${features.failed_runs_5min} failed runs, ${features.minutes_since_progress.toFixed(1)} min without progress`;
      const msg = await stuckNudge(problemInfo(room), body.code, why);
      await query(`INSERT INTO messages (room_id, sender, body) VALUES ($1,'ai',$2)`, [room.id, msg]);
      nudged = true;
    }
  }
  await query(`INSERT INTO telemetry (room_id, features, probability, nudged) VALUES ($1,$2,$3,$4)`, [room.id, features, p, nudged]);
  res.json({ stuck: p === null ? null : Math.round(p * 100) / 100, nudged });
}));

// ---------- Interview X-Ray ----------

// Step-by-step trace of the candidate's Python code on one sample test.
const traceSchema = z.object({ code: z.string().min(1).max(20000), sample: z.number().int().min(0).max(20).default(0), input: z.string().max(5000).optional() });

roomsRouter.post("/:id/xray/trace", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const body = traceSchema.parse(req.body);
  const rl = `trace:${req.user!.id}:${Math.floor(Date.now() / 60000)}`;
  const n = await redis.incr(rl);
  if (n === 1) await redis.expire(rl, 70);
  if (n > 12) throw new HttpError(429, "Too many visualisations this minute");
  let input = body.input;
  if (input === undefined) {
    const s = await query(`SELECT input FROM test_cases WHERE problem_id=$1 AND NOT is_hidden ORDER BY position OFFSET $2 LIMIT 1`, [room.problem_id, body.sample]);
    input = s.rows[0]?.input ?? "";
  }
  try {
    res.json({ trace: await traceRun(body.code, input!), input });
  } catch (e: any) {
    throw new HttpError(422, e.message ?? "Could not visualise this code");
  }
}));

// Thinking timeline: what happened, minute by minute, for the scorecard.
roomsRouter.get("/:id/timeline", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const [tele, subs, ev, msgs] = await Promise.all([
    query(`SELECT probability, nudged, ts FROM telemetry WHERE room_id=$1 ORDER BY id`, [room.id]),
    query(`SELECT kind, status, passed, total, created_at FROM submissions WHERE room_id=$1 ORDER BY created_at`, [room.id]),
    query(`SELECT type, payload, ts FROM events WHERE room_id=$1 AND type IN ('hint') ORDER BY id`, [room.id]),
    query(`SELECT created_at FROM messages WHERE room_id=$1 AND sender='candidate' ORDER BY created_at`, [room.id]),
  ]);
  const t0 = new Date(room.started_at).getTime();
  const at = (d: string | Date) => Math.max(0, Math.round((new Date(d).getTime() - t0) / 1000));
  res.json({
    timeline: {
      durationSec: at(room.ended_at ?? new Date()),
      stuck: tele.rows.filter((t) => t.probability !== null).map((t) => ({ t: at(t.ts), p: t.probability, nudged: t.nudged })),
      runs: subs.rows.map((s) => ({ t: at(s.created_at), kind: s.kind, status: s.status, passed: s.passed, total: s.total })),
      hints: ev.rows.map((e) => ({ t: at(e.ts), level: e.payload.level })),
      messages: msgs.rows.map((m) => ({ t: at(m.created_at) })),
    },
  });
}));

// ---------- end the interview and score it ----------

// Browser execution, step 1 of 2: close the room and hand the browser what it needs
// to profile: the final submission and the reference solution (only now, after the
// interview is closed, so it cannot be used to cheat).
roomsRouter.post("/:id/finish", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  await query(`UPDATE rooms SET status='ended', ended_at=now() WHERE id=$1 AND status='active'`, [room.id]);
  const final = await query(
    `SELECT language, code FROM submissions WHERE room_id=$1 AND kind='submit' ORDER BY (status='accepted') DESC, created_at DESC LIMIT 1`,
    [room.id],
  );
  const profile = profiles[room.problem_slug];
  res.json({
    slug: room.problem_slug,
    final: final.rows[0] ?? null,
    reference: profile ? referenceSolutions[room.problem_slug] ?? null : null,
    sizes: profile ? profile.sizes.filter((n) => n <= 256000) : [],
  });
}));

const profileSchema = z.object({
  samples: z.array(z.object({ n: z.number().positive(), ms: z.number().min(0).max(600000) })).max(20),
  timedOutAt: z.number().positive().optional(),
}).optional();

roomsRouter.post("/:id/end", ah(async (req, res) => {
  const room = await getRoom(req.params.id);
  await requireMember(req, room.id);
  const endBody = z.object({ code: z.string().max(64 * 1024).default(""), profile: profileSchema, refProfile: profileSchema }).parse(req.body);
  const code = endBody.code;
  const done = await query(`SELECT * FROM scorecards WHERE room_id=$1`, [room.id]);
  if (done.rowCount) return res.json({ scorecard: done.rows[0] });

  await query(`UPDATE rooms SET status='ended', ended_at=now() WHERE id=$1 AND status='active'`, [room.id]);
  const [subs, msgs] = await Promise.all([
    query(`SELECT kind, status, passed, total, created_at FROM submissions WHERE room_id=$1 ORDER BY created_at`, [room.id]),
    query(`SELECT sender, body FROM messages WHERE room_id=$1 ORDER BY created_at`, [room.id]),
  ]);
  // Our own models run first; their measured facts are then given to the LLM grader.
  // Complexity is measured on the latest submission that passed all tests (else the latest submission).
  const final = await query(
    `SELECT language, code FROM submissions WHERE room_id=$1 AND kind='submit'
     ORDER BY (status='accepted') DESC, created_at DESC LIMIT 1`,
    [room.id],
  );
  const signals = await query(`SELECT payload FROM events WHERE room_id=$1 AND type='integrity' ORDER BY id`, [room.id]);
  const finalCode = final.rows[0]?.code ?? code;
  const browserProfile = config.execution === "browser";
  const [complexity, integrity] = await Promise.all([
    browserProfile
      ? Promise.resolve(final.rows[0] ? verdictFromSamples(room.problem_slug, finalCode, final.rows[0].language, endBody.profile, optimalClassOf(room.optimal)) : undefined)
      : final.rows[0]
      ? analyseComplexity(room.problem_slug, final.rows[0].language, finalCode, optimalClassOf(room.optimal)).catch((e) => { console.error("profiler", e); return undefined; })
      : Promise.resolve(undefined),
    Promise.resolve(analyseIntegrity(signals.rows.map((r) => r.payload as EditorSignal), finalCode.length)),
  ]);
  const card = await buildScorecard(problemInfo(room), finalCode, subs.rows, msgs.rows, room.hints_used, { complexity, integrity });
  // Race vs Optimal: both curves measured by the profiler, extrapolated to one million inputs.
  const race = !complexity || !final.rows[0] ? null
    : browserProfile
      ? (endBody.refProfile ? raceFromVerdicts(complexity, verdictFromSamples(room.problem_slug, referenceSolutions[room.problem_slug] ?? "", "python", endBody.refProfile, complexity.optimal), final.rows[0].language) : null)
      : await raceVsOptimal(room.problem_slug, complexity, final.rows[0].language).catch((e) => { console.error("race", e); return null; });
  (card.analysis as any).race = race;
  const { rows } = await query(
    `INSERT INTO scorecards (room_id, correctness, complexity, code_quality, communication, hints_used, overall, summary, strengths, improvements, analysis)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (room_id) DO UPDATE SET overall=EXCLUDED.overall RETURNING *`,
    [room.id, card.correctness, card.complexity, card.code_quality, card.communication, card.hints_used, card.overall, card.summary, card.strengths, card.improvements, card.analysis],
  );
  await logEvent(room.id, req.user!.id, "ended", { overall: card.overall });
  res.json({ scorecard: rows[0] });
}));

// Maps the problem's written optimal ("O(n) time, ...") to a complexity class.
function optimalClassOf(text: string): ComplexityClass {
  const t = text.replace(/\s+/g, "").toLowerCase();
  if (t.startsWith("o(nlogn)") || t.startsWith("o(nlogk)")) return "O(n log n)";
  if (t.startsWith("o(logn)")) return "O(log n)";
  if (t.startsWith("o(n^2)")) return "O(n^2)";
  if (t.startsWith("o(1)")) return "O(1)";
  return "O(n)";
}

// Builds a complexity verdict from timings measured in the browser.
function verdictFromSamples(slug: string, code: string, language: string, profile: { samples: Sample[]; timedOutAt?: number } | undefined, fallback: ComplexityClass) {
  const st = staticComplexity(code, language);
  const optimal = profiles[slug]?.optimal ?? fallback;
  if (!profile || !profiles[slug]) {
    return combine({ cls: null, confidence: 0, slope: 0, fits: [], reason: profiles[slug] ? "the browser did not send timings" : "inputs for this problem are too small to measure growth" }, st, optimal, []);
  }
  const samples = [...profile.samples].sort((a, b) => a.n - b.n);
  return combine(empiricalComplexity(samples, profile.timedOutAt), st, optimal, samples);
}
