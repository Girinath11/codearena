import { describe, it, expect } from "vitest";
import { empiricalComplexity, staticComplexity, combine } from "../src/ml/bigO.js";
import { analyseIntegrity } from "../src/ml/integrity.js";
import { fitIrt, readinessOf } from "../src/ml/readiness.js";
import { stuckProbability, simulateSessions, toVector } from "../src/ml/stuck.js";
import { initModel, train, predict } from "../src/ml/nn.js";

const sizes = [2000, 8000, 32000, 128000, 512000];
const noisy = (f: (n: number) => number, seed = 1) => {
  let s = seed;
  return sizes.map((n) => { s = (s * 9301 + 49297) % 233280; return { n, ms: 40 + f(n) * (1 + (s / 233280 - 0.5) * 0.1) }; });
};

describe("Big-O profiler: curve fitting", () => {
  it("recognises linear growth", () => {
    expect(empiricalComplexity(noisy((n) => n / 1000)).cls).toBe("O(n)");
  });
  it("recognises n log n growth", () => {
    expect(empiricalComplexity(noisy((n) => (n * Math.log2(n)) / 8000)).cls).toBe("O(n log n)");
  });
  it("recognises quadratic growth", () => {
    expect(empiricalComplexity(noisy((n) => (n * n) / 5e7)).cls).toBe("O(n^2)");
  });
  it("reports constant time when timings do not move", () => {
    expect(empiricalComplexity(noisy(() => 1)).cls).toBe("O(1)");
  });
  it("treats a timeout on a steep curve as at least quadratic", () => {
    const pts = [{ n: 2000, ms: 45 }, { n: 8000, ms: 120 }, { n: 32000, ms: 1300 }];
    expect(empiricalComplexity(pts, 128000).cls).toBe("O(n^2)");
  });
});

describe("Big-O profiler: static analysis", () => {
  it("finds two nested loops in Python", () => {
    const code = "for i in range(n):\n    for j in range(i+1, n):\n        if a[i]+a[j]==t: print(i,j)";
    expect(staticComplexity(code, "python").cls).toBe("O(n^2)");
  });
  it("finds a single loop with a hash map in C++", () => {
    const code = "int main(){ unordered_map<int,int> m; for(int i=0;i<n;i++){ if(m.count(t-a[i])) {} m[a[i]]=i; } }";
    expect(staticComplexity(code, "cpp").cls).toBe("O(n)");
  });
  it("finds sorting", () => {
    expect(staticComplexity("a.sort()\nfor x in a:\n    pass", "python").cls).toBe("O(n log n)");
  });
  it("ignores loops inside comments and strings", () => {
    expect(staticComplexity('# for i in range(n): for j in range(n)\nprint("for for for")', "python").cls).toBe("O(1)");
  });
  it("scores against the optimal class", () => {
    const v = combine(empiricalComplexity(noisy((n) => (n * n) / 5e7)), staticComplexity("", "python"), "O(n)", []);
    expect(v.final).toBe("O(n^2)");
    expect(v.score).toBeLessThan(10);
  });
});

describe("Integrity guard", () => {
  it("passes normal typing", () => {
    const sigs = Array.from({ length: 20 }, (_, i) => ({ type: "typing" as const, chars: 40, ms: 8000, t: i * 10000 }));
    expect(analyseIntegrity(sigs, 600).level).toBe("low");
  });
  it("flags a big paste after leaving the tab", () => {
    const r = analyseIntegrity([
      { type: "typing", chars: 30, ms: 9000, t: 0 },
      { type: "blur", ms: 90000, t: 10000 },
      { type: "paste", chars: 800, t: 15000 },
    ], 830);
    expect(r.level).toBe("high");
    expect(r.flags.join(" ")).toMatch(/paste/);
  });
  it("flags inhuman typing speed", () => {
    const r = analyseIntegrity([{ type: "typing", chars: 600, ms: 10000, t: 0 }], 600);
    expect(r.flags.join(" ")).toMatch(/characters\/second/);
  });
});

describe("Readiness (IRT)", () => {
  it("ranks a consistently strong student above a weak one", () => {
    const attempts = [];
    for (const p of ["a", "b", "c", "d"]) {
      attempts.push({ student: "strong", problem: p, difficultyLabel: "medium", outcome: 0.9 });
      attempts.push({ student: "weak", problem: p, difficultyLabel: "medium", outcome: 0.2 });
    }
    const m = fitIrt(attempts);
    expect(readinessOf(m, "strong")!.readiness).toBeGreaterThan(readinessOf(m, "weak")!.readiness + 30);
  });
  it("weights recent interviews more and reports uncertainty", () => {
    const old = { student: "s", problem: "a", difficultyLabel: "medium", outcome: 0.1, ageDays: 120 };
    const recent = { student: "s", problem: "b", difficultyLabel: "medium", outcome: 0.9, ageDays: 0 };
    const r = readinessOf(fitIrt([old, recent]), "s")!;
    expect(r.readiness).toBeGreaterThan(50); // the recent good interview dominates
    expect(r.low).toBeLessThan(r.readiness);
    expect(r.high).toBeGreaterThan(r.readiness);
    expect(r.confidence).toBe("low"); // only two interviews
  });
  it("learns that a problem everyone fails is hard", () => {
    const attempts = ["s1", "s2", "s3"].flatMap((s) => [
      { student: s, problem: "easy1", difficultyLabel: "medium", outcome: 0.95 },
      { student: s, problem: "hard1", difficultyLabel: "medium", outcome: 0.1 },
    ]);
    const m = fitIrt(attempts);
    expect(m.difficulty.get("hard1")!).toBeGreaterThan(m.difficulty.get("easy1")!);
  });
});

describe("Stuck detector", () => {
  it("our neural network learns a simple pattern from scratch", () => {
    const X = Array.from({ length: 400 }, (_, i) => [i % 20, (i * 7) % 13]);
    const y = X.map(([a]) => (a > 10 ? 1 : 0));
    const m = initModel([2, 8, 1], ["a", "b"], 3);
    train(m, X, y, { epochs: 60, lr: 0.01, batch: 32, l2: 0, seed: 2 });
    expect(predict(m, [18, 3])).toBeGreaterThan(0.8);
    expect(predict(m, [2, 3])).toBeLessThan(0.2);
  });
  it("the trained model separates stuck from progressing behaviour", () => {
    const stuck = stuckProbability({ idle_seconds: 150, edits_per_min: 4, delete_ratio: 0.6, failed_runs_5min: 4, same_error_streak: 4, minutes_since_progress: 9, session_minutes: 20, hints_used: 0, chat_msgs_5min: 0, code_growth_chars: -30, idle_delta: 40, failed_runs_delta: 1, stuck_like_streak: 4 });
    const fine = stuckProbability({ idle_seconds: 5, edits_per_min: 40, delete_ratio: 0.1, failed_runs_5min: 0, same_error_streak: 0, minutes_since_progress: 0.5, session_minutes: 10, hints_used: 0, chat_msgs_5min: 1, code_growth_chars: 150, idle_delta: -10, failed_runs_delta: 0, stuck_like_streak: 0 });
    expect(stuck).not.toBeNull();
    expect(stuck!).toBeGreaterThan(0.7);
    expect(fine!).toBeLessThan(0.3);
  });
  it("simulator produces both classes", () => {
    const { y } = simulateSessions(20, 1);
    expect(new Set(y).size).toBe(2);
    expect(toVector({ idle_seconds: 1, edits_per_min: 2, delete_ratio: 0, failed_runs_5min: 0, same_error_streak: 0, minutes_since_progress: 0, session_minutes: 0, hints_used: 0, chat_msgs_5min: 0, code_growth_chars: 0, idle_delta: 0, failed_runs_delta: 0, stuck_like_streak: 0 }).length).toBe(13);
  });
});

describe("readiness at scale", () => {
  it("recovers skills with thousands of attempts per problem", async () => {
    const { makeRng, sigmoid } = await import("../src/ml/nn.js");
    const r = makeRng(5);
    const diff = Array.from({ length: 12 }, (_, p) => (p < 4 ? -1 : p < 9 ? 0 : 1));
    const truth: number[] = [];
    const attempts: any[] = [];
    for (let s = 0; s < 300; s++) {
      const sk = r.normal(); truth.push(sk);
      for (let a = 0; a < 40; a++) {
        const p = Math.floor(r.next() * 12);
        attempts.push({ student: "s" + s, problem: "p" + p, difficultyLabel: p < 4 ? "easy" : p < 9 ? "medium" : "hard", outcome: r.next() < sigmoid(sk - diff[p]) ? 1 : 0, ageDays: 0 });
      }
    }
    const m = fitIrt(attempts);
    const est = truth.map((_, s) => m.skill.get("s" + s)!);
    for (const v of est) expect(Math.abs(v)).toBeLessThan(6);
    const mx = truth.reduce((a, b) => a + b, 0) / truth.length, my = est.reduce((a, b) => a + b, 0) / est.length;
    const cov = truth.reduce((a, t, i) => a + (t - mx) * (est[i] - my), 0);
    const corr = cov / Math.sqrt(truth.reduce((a, t) => a + (t - mx) ** 2, 0) * est.reduce((a, e) => a + (e - my) ** 2, 0));
    expect(corr).toBeGreaterThan(0.85);
  });
});
