// Runs the Big-O Profiler end to end: generates inputs of growing size, runs the
// candidate's code on them in the sandbox (through the same queue as normal runs),
// fits the timing curve, and combines it with static analysis.

import { randomUUID } from "node:crypto";
import { runAndWait, type Language } from "../lib/runs.js";
import { profiles } from "./profiles.js";
import { redis } from "../lib/redis.js";
import { referenceSolutions } from "./references.js";
import { predictMs, combine, empiricalComplexity, staticComplexity, type ComplexityClass, type ComplexityVerdict, type Sample } from "./bigO.js";

const REPEATS = 3; // each size runs three times; the fastest run is kept (less noise)

export async function analyseComplexity(slug: string, language: Language, code: string, fallbackOptimal: ComplexityClass): Promise<ComplexityVerdict> {
  const st = staticComplexity(code, language);
  const profile = profiles[slug];
  if (!profile) {
    return combine({ cls: null, confidence: 0, slope: 0, fits: [], reason: "inputs for this problem are too small to measure growth" }, st, fallbackOptimal, []);
  }
  const tests = profile.sizes.flatMap((n) => {
    const input = profile.gen(n) + "\n";
    return Array.from({ length: REPEATS }, () => ({ input, expected: "", size: n }));
  });
  const result = await runAndWait(
    { id: randomUUID(), mode: "profile", language, code, tests, timeLimitMs: 3000, memoryMb: 256 },
    90_000,
  );
  if (!result) {
    return combine({ cls: null, confidence: 0, slope: 0, fits: [], reason: "the runner did not answer in time" }, st, profile.optimal, []);
  }
  // Keep the fastest repeat for each size; note the first size that timed out.
  const best = new Map<number, number>();
  let timedOutAt: number | undefined;
  for (const t of result.results) {
    const n = t.size ?? 0;
    if (t.status === "ok") best.set(n, Math.min(best.get(n) ?? Infinity, t.timeMs));
    else if (t.status === "time_limit" && (timedOutAt === undefined || n < timedOutAt)) timedOutAt = n;
  }
  const samples: Sample[] = [...best].map(([n, ms]) => ({ n, ms })).sort((a, b) => a.n - b.n);
  const emp = result.status === "compile_error"
    ? { cls: null, confidence: 0, slope: 0, fits: [], reason: "the code does not compile" }
    : empiricalComplexity(samples, timedOutAt);
  return combine(emp, st, profile.optimal, samples);
}

// ---------- Race vs Optimal ----------

export type Race = { n: number; yoursMs: number; optimalMs: number; times: number; yours: ComplexityClass; optimal: ComplexityClass } | null;

const RACE_N = 1_000_000;

// The reference solution is profiled once per problem and cached for a week.
async function referenceVerdict(slug: string, fallback: ComplexityClass): Promise<ComplexityVerdict | null> {
  const key = `ref-profile:v1:${slug}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached);
  const code = referenceSolutions[slug];
  if (!code || !profiles[slug]) return null;
  const v = await analyseComplexity(slug, "python", code, fallback);
  if (v.curve) await redis.set(key, JSON.stringify(v), "EX", 7 * 24 * 3600);
  return v;
}

export async function raceVsOptimal(slug: string, yours: ComplexityVerdict, language: Language): Promise<Race> {
  if (!yours.curve) return null;
  const ref = await referenceVerdict(slug, yours.optimal);
  return raceFromVerdicts(yours, ref, language);
}

// Both verdicts must be measured on the same machine (the runner, or the same browser).
export function raceFromVerdicts(yours: ComplexityVerdict, ref: ComplexityVerdict | null, language: string): Race {
  if (!yours.curve || !ref?.curve) return null;
  const yoursMs = predictMs(yours.curve, RACE_N);
  const optimalMs = predictMs(ref.curve, RACE_N);
  // Only compare like with like: the reference is Python, so other languages race on growth only.
  const scale = language === "python" ? 1 : yoursMs / Math.max(predictMs(yours.curve, 1000), 1) / (optimalMs / Math.max(predictMs(ref.curve, 1000), 1));
  return {
    n: RACE_N,
    yoursMs: Math.round(yoursMs),
    optimalMs: Math.round(optimalMs),
    times: Math.round((language === "python" ? yoursMs / Math.max(optimalMs, 1) : scale) * 10) / 10,
    yours: yours.final,
    optimal: ref.final,
  };
}
