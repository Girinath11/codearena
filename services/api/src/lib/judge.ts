// Judging for browser execution: the browser runs the code and reports what it
// printed; the server compares it with the expected output, which never leaves the
// server for hidden tests. Same rules as the Go runner (services/runner/judge.go).

import type { RunResult, TestResult } from "./runs.js";

export type Reported = { index: number; status: "ok" | "runtime_error" | "time_limit" | "internal_error"; stdout?: string; stderr?: string; timeMs: number };

export function normalize(s: string) {
  return s.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n").replace(/\n+$/, "");
}

const cut = (s: string | undefined, n: number) => (s && s.length > n ? s.slice(0, n) + "\n…(truncated)" : s ?? "");

export function judgeReported(id: string, expected: string[], reported: Reported[], compileOutput?: string): RunResult {
  const byIndex = new Map(reported.map((r) => [r.index, r]));
  const res: RunResult = { id, status: "accepted", passed: 0, total: expected.length, runtimeMs: 0, results: [], compileOutput };
  if (compileOutput) return { ...res, status: "compile_error" };
  let stopped = false;
  expected.forEach((exp, i) => {
    const r = byIndex.get(i);
    let t: TestResult;
    if (stopped || !r) t = { index: i, status: "skipped", timeMs: 0 };
    else if (r.status === "time_limit") t = { index: i, status: "time_limit", timeMs: Math.round(r.timeMs) };
    else if (r.status !== "ok") t = { index: i, status: r.status, stderr: cut(r.stderr, 2000), stdout: cut(r.stdout, 2000), timeMs: Math.round(r.timeMs) };
    else if (normalize(r.stdout ?? "") === normalize(exp)) t = { index: i, status: "passed", timeMs: Math.round(r.timeMs) };
    else t = { index: i, status: "wrong_answer", stdout: cut(r.stdout, 2000), timeMs: Math.round(r.timeMs) };
    if (t.status === "passed") res.passed++;
    else if (res.status === "accepted") res.status = t.status === "skipped" ? "internal_error" : (t.status as RunResult["status"]);
    if (t.timeMs > res.runtimeMs) res.runtimeMs = t.timeMs;
    if (t.status === "time_limit") stopped = true;
    res.results.push(t);
  });
  return res;
}
