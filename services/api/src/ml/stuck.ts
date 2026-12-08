// Stuck Detector: predicts, every few seconds, whether the candidate is stuck,
// from how they behave in the editor. When it fires, the AI interviewer steps in
// with a gentle nudge, the way a human interviewer would.
//
// Model: our own MLP (see nn.ts), 10 behaviour features -> 16 -> 8 -> 1.
// Training data: simulated interview sessions (simulateSessions below) until real
// labelled sessions exist; then retrain on real data with the same script.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { makeRng, predict, type MLPModel } from "./nn.js";

export const STUCK_FEATURES = [
  "idle_seconds",          // seconds since the last edit
  "edits_per_min",         // typing activity in the last 2 minutes
  "delete_ratio",          // share of edits that deleted text (rewriting, undoing)
  "failed_runs_5min",      // failed runs in the last 5 minutes
  "same_error_streak",     // how many runs in a row failed the same way
  "minutes_since_progress",// minutes since tests passed count last went up
  "session_minutes",       // time into the interview
  "hints_used",
  "chat_msgs_5min",        // talking to the interviewer is a sign of engagement
  "code_growth_chars",     // net characters added in the last 2 minutes
  // Sequence features: how behaviour is CHANGING across windows, not just where it is now.
  "idle_delta",            // idle seconds now minus in the previous window
  "failed_runs_delta",     // new failed runs since the previous window
  "stuck_like_streak",     // consecutive previous windows that were quiet AND without progress
] as const;

// Sequence features are computed the same way in training (simulator) and in production.
export function sequenceFeatures(now: { idle: number; failed: number; minutesSinceProgress: number }, prev: { idle: number; failed: number; streak: number } | null) {
  const quiet = now.idle > 45 && now.minutesSinceProgress > 2;
  return {
    idle_delta: prev ? now.idle - prev.idle : 0,
    failed_runs_delta: prev ? now.failed - prev.failed : 0,
    stuck_like_streak: quiet ? (prev?.streak ?? 0) + 1 : 0,
  };
}

export type StuckFeatures = Record<(typeof STUCK_FEATURES)[number], number>;
export const toVector = (f: StuckFeatures) => STUCK_FEATURES.map((k) => Number(f[k]) || 0);

// ---------- simulator of candidate behaviour (for training data) ----------
// Each simulated candidate moves between three hidden states, PROGRESSING, THINKING
// (quiet but fine) and STUCK, like a Markov chain. Features are drawn from
// state-dependent distributions with heavy overlap, so the task is not trivial:
// a long pause alone does not mean "stuck" (thinking looks similar).

type State = "progressing" | "thinking" | "stuck";

export function simulateSessions(nSessions: number, seed = 42) {
  const r = makeRng(seed);
  const X: number[][] = [];
  const y: number[] = [];
  const clamp0 = (v: number) => Math.max(0, v);
  for (let s = 0; s < nSessions; s++) {
    const skill = r.next(); // 0 weak .. 1 strong
    let state: State = "thinking";
    let minutesSinceProgress = 0, failedRecent = 0, sameErr = 0, hints = 0;
    const steps = 30 + Math.floor(r.next() * 60); // 30s windows: 15..45 minutes
    let prev: { idle: number; failed: number; streak: number } | null = null;
    for (let t = 0; t < steps; t++) {
      // Transitions depend on skill: weaker candidates get stuck more and stay stuck longer.
      const u = r.next();
      if (state === "progressing") state = u < 0.12 + 0.1 * (1 - skill) ? "stuck" : u < 0.35 ? "thinking" : "progressing";
      else if (state === "thinking") state = u < 0.15 + 0.15 * (1 - skill) ? "stuck" : u < 0.55 ? "progressing" : "thinking";
      else state = u < 0.12 + 0.2 * skill ? "progressing" : u < 0.25 ? "thinking" : "stuck";

      const sessionMin = t / 2;
      let idle: number, epm: number, delRatio: number, chat: number, growth: number;
      if (state === "progressing") {
        idle = clamp0(r.normal() * 8 + 6); epm = clamp0(r.normal() * 12 + 35); delRatio = clamp0(Math.min(1, r.normal() * 0.08 + 0.15));
        chat = r.next() < 0.3 ? 1 : 0; growth = r.normal() * 60 + 140;
        minutesSinceProgress = r.next() < 0.35 ? 0 : minutesSinceProgress + 0.5;
        if (r.next() < 0.2) { failedRecent = Math.max(0, failedRecent - 1); sameErr = 0; }
      } else if (state === "thinking") {
        idle = clamp0(r.normal() * 30 + 50); epm = clamp0(r.normal() * 6 + 6); delRatio = clamp0(Math.min(1, r.normal() * 0.1 + 0.2));
        chat = r.next() < 0.35 ? 1 : 0; growth = r.normal() * 25 + 10;
        minutesSinceProgress += 0.5;
      } else {
        idle = clamp0(r.normal() * 45 + 80); epm = clamp0(r.normal() * 8 + 10); delRatio = clamp0(Math.min(1, r.normal() * 0.15 + 0.45));
        chat = r.next() < 0.1 ? 1 : 0; growth = r.normal() * 40 - 10;
        minutesSinceProgress += 0.5;
        if (r.next() < 0.35) { failedRecent++; sameErr++; }
        if (r.next() < 0.04 && hints < 3) hints++;
      }
      const fr = Math.min(failedRecent, 10);
      const seq = sequenceFeatures({ idle, failed: fr, minutesSinceProgress }, prev);
      prev = { idle, failed: fr, streak: seq.stuck_like_streak };
      X.push([idle, epm, delRatio, fr, Math.min(sameErr, 10), minutesSinceProgress, sessionMin, hints, chat, growth, seq.idle_delta, seq.failed_runs_delta, Math.min(seq.stuck_like_streak, 20)]);
      y.push(state === "stuck" ? 1 : 0);
    }
  }
  return { X, y };
}

// ---------- runtime ----------

let cached: MLPModel | null = null;

export function loadStuckModel(): MLPModel | null {
  if (cached) return cached;
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const p of [path.join(here, "models", "stuck-model.json"), path.join(here, "..", "..", "src", "ml", "models", "stuck-model.json")]) {
    if (existsSync(p)) { cached = JSON.parse(readFileSync(p, "utf8")); return cached; }
  }
  return null;
}

// Probability (0..1) that the candidate is stuck right now.
export function stuckProbability(f: StuckFeatures): number | null {
  const m = loadStuckModel();
  return m ? predict(m, toVector(f)) : null;
}

export const STUCK_THRESHOLD = 0.7;
export const NUDGE_COOLDOWN_MS = 3 * 60 * 1000;
