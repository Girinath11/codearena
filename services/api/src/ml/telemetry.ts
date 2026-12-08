// Builds the Stuck Detector's features. The browser reports what only it can see
// (idle time, typing, deletions); the server adds what it knows for certain
// (failed runs, progress, hints, chat), so a client cannot fake those parts.

import { query } from "../db/pool.js";
import { sequenceFeatures, type StuckFeatures } from "./stuck.js";

export type ClientActivity = { idle_seconds: number; edits_per_min: number; delete_ratio: number; code_growth_chars: number };

export async function buildStuckFeatures(roomId: string, client: ClientActivity): Promise<StuckFeatures> {
  const [room, runs, chat, last] = await Promise.all([
    query(`SELECT started_at, hints_used FROM rooms WHERE id=$1`, [roomId]),
    query(`SELECT status, passed, created_at FROM submissions WHERE room_id=$1 AND finished_at IS NOT NULL ORDER BY created_at`, [roomId]),
    query(`SELECT count(*)::int AS n FROM messages WHERE room_id=$1 AND sender='candidate' AND created_at > now() - interval '5 minutes'`, [roomId]),
    query(`SELECT features FROM telemetry WHERE room_id=$1 ORDER BY id DESC LIMIT 1`, [roomId]),
  ]);
  const now = Date.now();
  const started = new Date(room.rows[0].started_at).getTime();
  const list = runs.rows;
  const failed5 = list.filter((r) => r.status !== "accepted" && now - new Date(r.created_at).getTime() < 5 * 60_000).length;

  // Runs in a row (from the latest) that failed with the same status.
  let streak = 0;
  for (let i = list.length - 1; i >= 0 && list[i].status !== "accepted"; i--) {
    if (i === list.length - 1 || list[i].status === list[list.length - 1].status) streak++;
    else break;
  }
  // Progress = the number of passed tests went up. Measured from the session start if never.
  let lastProgress = started, bestPassed = 0;
  for (const r of list) {
    if (r.passed > bestPassed) { bestPassed = r.passed; lastProgress = new Date(r.created_at).getTime(); }
  }
  const cap = (v: number, hi: number) => Math.max(0, Math.min(hi, Number(v) || 0));
  const prevF = last.rows[0]?.features;
  const idle = cap(client.idle_seconds, 3600);
  const failed = Math.min(failed5, 10);
  const minutesSinceProgress = (now - lastProgress) / 60_000;
  const seq = sequenceFeatures(
    { idle, failed, minutesSinceProgress },
    prevF ? { idle: prevF.idle_seconds, failed: prevF.failed_runs_5min, streak: prevF.stuck_like_streak ?? 0 } : null,
  );
  return {
    ...seq,
    stuck_like_streak: Math.min(seq.stuck_like_streak, 20),
    idle_seconds: idle,
    edits_per_min: cap(client.edits_per_min, 600),
    delete_ratio: cap(client.delete_ratio, 1),
    failed_runs_5min: failed,
    same_error_streak: Math.min(streak, 10),
    minutes_since_progress: minutesSinceProgress,
    session_minutes: (now - started) / 60_000,
    hints_used: room.rows[0].hints_used,
    chat_msgs_5min: chat.rows[0].n,
    code_growth_chars: Math.max(-5000, Math.min(5000, Number(client.code_growth_chars) || 0)),
  };
}
