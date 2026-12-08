// Experiment for the paper: does the Big-O Profiler classify known solutions correctly?
// Runs each Python solution on growing inputs (fastest of 3 runs per size, 3 s limit),
// then applies the same fitting and hybrid rule as production.
//   npx tsx experiments/profiler-eval.ts
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { profiles } from "../src/ml/profiles.js";
import { referenceSolutions } from "../src/ml/references.js";
import { empiricalComplexity, staticComplexity, combine, type Sample } from "../src/ml/bigO.js";

const brute: Record<string, { code: string; expected: string }> = {
  "two-sum": { expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n,t=int(d[0]),int(d[1]);a=list(map(int,d[2:2+n]))
for i in range(n):
    for j in range(i+1,n):
        if a[i]+a[j]==t:
            print(i,j);sys.exit()
` },
  "maximum-subarray": { expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));best=a[0]
for i in range(n):
    s=0
    for j in range(i,n):
        s+=a[j]
        if s>best: best=s
print(best)
` },
  "longest-increasing-subsequence": { expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));dp=[1]*n
for i in range(n):
    for j in range(i):
        if a[j]<a[i] and dp[j]+1>dp[i]: dp[i]=dp[j]+1
print(max(dp))
` },
  "best-time-to-buy-and-sell-stock": { expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));best=0
for i in range(n):
    for j in range(i+1,n):
        if a[j]-a[i]>best: best=a[j]-a[i]
print(best)
` },
};

function profile(code: string, slug: string) {
  const p = profiles[slug];
  const samples: Sample[] = [];
  let timedOutAt: number | undefined;
  for (const n of p.sizes) {
    const input = p.gen(n) + "\n";
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      const res = spawnSync("python3", ["-c", code], { input, timeout: 3000, maxBuffer: 1 << 26 });
      const ms = performance.now() - t0;
      if (res.error || res.signal) { timedOutAt = n; break; }
      best = Math.min(best, ms);
    }
    if (timedOutAt) break;
    samples.push({ n, ms: Math.round(best * 10) / 10 });
  }
  const emp = empiricalComplexity(samples, timedOutAt);
  const v = combine(emp, staticComplexity(code, "python"), p.optimal, samples);
  return { measured: emp.cls, final: v.final, r2: emp.fits.find((f) => f.cls === emp.cls)?.r2 ?? null, points: samples.length, timedOutAt };
}

const rows: any[] = [];
for (const slug of Object.keys(profiles)) {
  const r = profile(referenceSolutions[slug], slug);
  rows.push({ problem: slug, solution: "optimal", expected: profiles[slug].optimal, ...r });
  console.log(slug, "optimal", profiles[slug].optimal, "->", r.final, r.measured, r.r2?.toFixed(3));
}
for (const [slug, b] of Object.entries(brute)) {
  const r = profile(b.code, slug);
  rows.push({ problem: slug, solution: "brute force", expected: b.expected, ...r });
  console.log(slug, "brute", b.expected, "->", r.final, r.measured, r.r2?.toFixed(3), r.timedOutAt ?? "");
}
const correct = rows.filter((r) => r.final === r.expected).length;
const measuredCorrect = rows.filter((r) => r.measured === r.expected || (["O(n)", "O(n log n)"].includes(r.measured) && ["O(n)", "O(n log n)"].includes(r.expected))).length;
console.log(`final verdict correct: ${correct}/${rows.length}; timing alone in the right family: ${measuredCorrect}/${rows.length}`);
writeFileSync("experiments/profiler-eval.json", JSON.stringify({ rows, correct, total: rows.length, measuredCorrect }, null, 2));
