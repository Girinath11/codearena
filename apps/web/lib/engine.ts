"use client";
// In-browser execution engine. Each language runs in its own Web Worker. If a
// program runs past its time limit, the worker is terminated (the only sure way
// to stop an infinite loop) and a fresh one is started.

export type ExecResult = { status: "ok" | "runtime_error" | "time_limit" | "internal_error"; stdout: string; stderr: string; ms: number };
type Lang = "python" | "javascript";

const WORKER_URL: Record<Lang, string> = { python: "/workers/py-worker.js", javascript: "/workers/js-worker.js" };

class LangWorker {
  private w: Worker | null = null;
  private ready: Promise<void> | null = null;
  private seq = 0;
  constructor(private lang: Lang) {}

  start(): Promise<void> {
    if (this.ready) return this.ready;
    // Pyodide needs a module worker; the JavaScript worker is a classic one.
    const w = new Worker(WORKER_URL[this.lang], this.lang === "python" ? { type: "module" } : undefined);
    this.w = w;
    this.ready = new Promise((resolve, reject) => {
      const onMsg = (e: MessageEvent) => {
        if (e.data?.type === "ready") { w.removeEventListener("message", onMsg); resolve(); }
        if (e.data?.type === "load-error") { w.removeEventListener("message", onMsg); reject(new Error(e.data.error)); }
      };
      w.addEventListener("message", onMsg);
      w.addEventListener("error", (e) => reject(new Error(e.message || "Worker failed to start")));
    });
    return this.ready;
  }

  private kill() {
    this.w?.terminate();
    this.w = null;
    this.ready = null;
  }

  async run(code: string, stdin: string, limitMs: number): Promise<ExecResult> {
    await this.start();
    const w = this.w!;
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        w.removeEventListener("message", onMsg);
        this.kill(); // stop the runaway program
        this.start().catch(() => {}); // warm a fresh worker for the next run
        resolve({ status: "time_limit", stdout: "", stderr: "", ms: limitMs });
      }, limitMs);
      const onMsg = (e: MessageEvent) => {
        if (e.data?.id !== id) return;
        clearTimeout(timer);
        w.removeEventListener("message", onMsg);
        const d = e.data;
        resolve({ status: d.ok ? "ok" : "runtime_error", stdout: d.stdout ?? "", stderr: d.stderr ?? "", ms: d.ms ?? 0 });
      };
      w.addEventListener("message", onMsg);
      w.postMessage({ id, code, stdin });
    });
  }
}

const workers: Partial<Record<Lang, LangWorker>> = {};
const get = (l: Lang) => (workers[l] ??= new LangWorker(l));

export const browserLanguages = ["python", "javascript"] as const;
export const supportsBrowser = (l: string): l is Lang => l === "python" || l === "javascript";

// Load the language runtime ahead of time (Python takes a few seconds the first time).
export function preload(lang: string) {
  if (supportsBrowser(lang)) return get(lang).start();
  return Promise.resolve();
}

// Python in WebAssembly is slower than native, so it gets a little more time.
export const limitFor = (lang: string, base: number) => (lang === "python" ? base * 2 : base);

export async function execute(lang: string, code: string, stdin: string, limitMs: number): Promise<ExecResult> {
  if (!supportsBrowser(lang)) return { status: "internal_error", stdout: "", stderr: `${lang} cannot run in the browser`, ms: 0 };
  try {
    return await get(lang).run(code, stdin, limitMs);
  } catch (e: any) {
    return { status: "internal_error", stdout: "", stderr: e?.message ?? String(e), ms: 0 };
  }
}

// Runs a list of tests in order, stopping after a timeout (like the server runner).
export async function runTests(lang: string, code: string, tests: { index: number; input: string }[], limitMs: number,
  onProgress?: (done: number) => void) {
  const out: { index: number; status: ExecResult["status"]; stdout: string; stderr: string; timeMs: number }[] = [];
  for (const t of tests) {
    const r = await execute(lang, code, t.input, limitFor(lang, limitMs));
    out.push({ index: t.index, status: r.status, stdout: r.stdout, stderr: r.stderr, timeMs: Math.round(r.ms) });
    onProgress?.(out.length);
    if (r.status === "time_limit" || r.status === "internal_error") break;
  }
  return out;
}

// Big-O Profiler, browser side: time the code on inputs of growing size n.
// The fastest of the repeats is kept for each size; the first size that times out is reported.
export async function profile(lang: string, code: string, sizes: number[], gen: (n: number) => string,
  onProgress?: (n: number) => void) {
  const samples: { n: number; ms: number }[] = [];
  let timedOutAt: number | undefined;
  for (const n of sizes) {
    onProgress?.(n);
    const input = gen(n) + "\n";
    let best = Infinity;
    for (let rep = 0; rep < 2; rep++) {
      const r = await execute(lang, code, input, 6000);
      if (r.status === "time_limit") { timedOutAt = n; break; }
      if (r.status !== "ok") return { samples, timedOutAt, error: r.stderr };
      best = Math.min(best, r.ms);
    }
    if (timedOutAt) break;
    samples.push({ n, ms: Math.round(best * 100) / 100 });
  }
  return { samples, timedOutAt };
}
