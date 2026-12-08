import { Redis } from "ioredis";
import { query } from "../db/pool.js";
import { config } from "../config.js";
import { redis, JOB_QUEUE, RESULT_CHANNEL } from "./redis.js";

export const LANGUAGES = ["python", "javascript", "cpp", "java"] as const;
export type Language = (typeof LANGUAGES)[number];

export type RunJob = {
  id: string;
  mode?: "judge" | "profile" | "trace";
  language: Language;
  code: string;
  tests: { input: string; expected: string; size?: number }[];
  timeLimitMs: number;
  memoryMb: number;
};

export type TestResult = { index: number; status: string; stdout?: string; stderr?: string; timeMs: number; size?: number };
export type RunResult = {
  id: string;
  mode?: string;
  status: "accepted" | "wrong_answer" | "runtime_error" | "time_limit" | "compile_error" | "internal_error";
  passed: number;
  total: number;
  runtimeMs: number;
  compileOutput?: string;
  results: TestResult[];
};

// Pushes a job onto the Redis queue. The API never runs user code itself:
// Go workers pop jobs and run them in sandboxes.
export async function enqueueRun(job: RunJob) {
  await redis.lpush(JOB_QUEUE, JSON.stringify(job));
}

// Saves a finished result. Called by the subscriber below.
export async function saveResult(r: RunResult) {
  await query(
    `UPDATE submissions SET status=$2, passed=$3, total=$4, runtime_ms=$5, results=$6, finished_at=now()
     WHERE id=$1 AND finished_at IS NULL`,
    [r.id, r.status, r.passed, r.total, r.runtimeMs, JSON.stringify({ compileOutput: r.compileOutput ?? "", tests: r.results })],
  );
}

// Listens for results from the runners on Redis pub/sub.
// A subscribed Redis connection cannot run other commands, so it gets its own connection.
export function startResultSubscriber() {
  if (!config.redisUrl) return null; // browser execution: no runners to listen to
  const sub = new Redis(config.redisUrl);
  sub.subscribe(RESULT_CHANNEL).catch((e) => console.error("subscribe failed", e));
  sub.on("message", async (_ch, msg) => {
    try {
      const r: RunResult = JSON.parse(msg);
      const waiter = waiters.get(r.id);
      if (waiter) { waiters.delete(r.id); waiter(r); }
      if (r.mode !== "profile" && r.mode !== "trace") await saveResult(r);
    } catch (e) { console.error("bad run result", e); }
  });
  return sub;
}

// Marks runs that never came back (runner down) so the UI does not spin forever.
export async function expireStaleRuns() {
  await query(
    `UPDATE submissions SET status='internal_error', finished_at=now()
     WHERE finished_at IS NULL AND created_at < now() - ($1 || ' milliseconds')::interval`,
    [String(config.runTimeoutMs)],
  );
}

// Jobs whose result the API waits for directly (profiling runs, which are not submissions).
const waiters = new Map<string, (r: RunResult) => void>();

export function runAndWait(job: RunJob, timeoutMs: number): Promise<RunResult | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiters.delete(job.id); resolve(null); }, timeoutMs);
    waiters.set(job.id, (r) => { clearTimeout(timer); resolve(r); });
    enqueueRun(job).catch(() => { clearTimeout(timer); waiters.delete(job.id); resolve(null); });
  });
}
