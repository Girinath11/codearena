// Experiments for the IEEE paper. Writes experiments/paper-eval.json.
//   npx tsx experiments/paper-eval.ts
// 1. Big-O Profiler: timing only vs code scan only vs hybrid, 18 programs, 3 repeats.
// 2. Stuck Detector: 5 seeds, baselines, feature ablation, curves.
// 3. Integrity Guard: simulated honest and dishonest sessions.
// 4. Readiness (IRT): recovery of simulated skills, interval coverage, recency.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { profiles } from "../src/ml/profiles.js";
import { referenceSolutions } from "../src/ml/references.js";
import { empiricalComplexity, staticComplexity, combine, type Sample } from "../src/ml/bigO.js";
import { initModel, train, predict, auc, classification, makeRng, sigmoid } from "../src/ml/nn.js";
import { simulateSessions, STUCK_FEATURES } from "../src/ml/stuck.js";
import { analyseIntegrity, type EditorSignal } from "../src/ml/integrity.js";
import { fitIrt } from "../src/ml/readiness.js";

const out: any = {};
const near = (c: string | null) => c === "O(n)" || c === "O(n log n)";
const sameFamily = (a: string | null, b: string) => a === b || (near(a) && near(b));

// ---------------- 1. Profiler ----------------
const extra: Record<string, { code: string; expected: string }[]> = {
  "two-sum": [
    { expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n,t=int(d[0]),int(d[1]);a=list(map(int,d[2:2+n]))
for i in range(n):
    for j in range(i+1,n):
        if a[i]+a[j]==t:
            print(i,j);sys.exit()
` },
    { expected: "O(n log n)", code: `import sys
d=sys.stdin.read().split();n,t=int(d[0]),int(d[1]);a=list(map(int,d[2:2+n]))
b=sorted(range(n),key=lambda i:a[i]);i,j=0,n-1
while i<j:
    s=a[b[i]]+a[b[j]]
    if s==t:
        print(min(b[i],b[j]),max(b[i],b[j]));break
    if s<t: i+=1
    else: j-=1
` },
  ],
  "maximum-subarray": [
    { expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));best=a[0]
for i in range(n):
    s=0
    for j in range(i,n):
        s+=a[j]
        if s>best: best=s
print(best)
` },
    { expected: "O(n^3)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));best=a[0]
for i in range(n):
    for j in range(i,n):
        s=0
        for k in range(i,j+1):
            s+=a[k]
        if s>best: best=s
print(best)
` },
  ],
  "longest-increasing-subsequence": [{ expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));dp=[1]*n
for i in range(n):
    for j in range(i):
        if a[j]<a[i] and dp[j]+1>dp[i]: dp[i]=dp[j]+1
print(max(dp))
` }],
  "best-time-to-buy-and-sell-stock": [{ expected: "O(n^2)", code: `import sys
d=sys.stdin.read().split();n=int(d[0]);a=list(map(int,d[1:1+n]));best=0
for i in range(n):
    for j in range(i+1,n):
        if a[j]-a[i]>best: best=a[j]-a[i]
print(best)
` }],
  "kth-largest-element": [{ expected: "O(n log n)", code: `import sys
d=sys.stdin.read().split();n,k=int(d[0]),int(d[1]);a=list(map(int,d[2:2+n]))
a.sort(reverse=True)
print(a[k-1])
` }],
};

function profileOnce(code: string, slug: string) {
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
  const st = staticComplexity(code, "python");
  const v = combine(emp, st, p.optimal, samples);
  return { timing: emp.cls, static: st.cls, final: v.final, r2: emp.fits.find((f) => f.cls === emp.cls)?.r2 ?? null, slope: emp.slope, samples, timedOutAt: timedOutAt ?? null };
}

if (!process.argv.includes("--skip-profiler")) {
  const cases: { problem: string; variant: string; expected: string; code: string }[] = [];
  for (const slug of Object.keys(profiles)) cases.push({ problem: slug, variant: "optimal", expected: profiles[slug].optimal, code: referenceSolutions[slug] });
  for (const [slug, list] of Object.entries(extra)) for (const e of list) cases.push({ problem: slug, variant: e.expected === "O(n log n)" ? "sort-based" : e.expected === "O(n^3)" ? "cubic" : "brute force", expected: e.expected, code: e.code });
  const rows: any[] = [];
  for (const c of cases) {
    const reps = [0, 1, 2].map(() => profileOnce(c.code, c.problem));
    const r = reps[0];
    rows.push({ problem: c.problem, variant: c.variant, expected: c.expected, timing: r.timing, static: r.static, final: r.final, r2: r.r2, slope: r.slope, samples: r.samples, timedOutAt: r.timedOutAt, repeatFinals: reps.map((x) => x.final) });
    console.log(c.problem, c.variant, c.expected, "| timing", r.timing, "| static", r.static, "| final", reps.map((x) => x.final).join(","));
  }
  const n = rows.length;
  const allReps = rows.flatMap((r) => r.repeatFinals.map((f: string) => ({ f, e: r.expected })));
  out.profiler = {
    rows, n,
    timingExact: rows.filter((r) => r.timing === r.expected).length,
    timingFamily: rows.filter((r) => sameFamily(r.timing, r.expected)).length,
    staticExact: rows.filter((r) => r.static === r.expected).length,
    hybridExact: rows.filter((r) => r.final === r.expected).length,
    repeatsExact: allReps.filter((x) => x.f === x.e).length, repeatsTotal: allReps.length,
    stableCases: rows.filter((r) => new Set(r.repeatFinals).size === 1).length,
  };
  console.log(out.profiler.timingExact, out.profiler.timingFamily, out.profiler.staticExact, out.profiler.hybridExact, out.profiler.repeatsExact + "/" + out.profiler.repeatsTotal);
}

// ---------------- 2. Stuck Detector ----------------
function prCurve(scores: number[], y: number[]) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[b] - scores[a]);
  const P = y.reduce((a, b) => a + b, 0); let tp = 0, fp = 0; const pts: number[][] = []; let ap = 0, prevR = 0;
  for (const i of idx) { if (y[i]) tp++; else fp++; const pr = tp / (tp + fp), rc = tp / P; ap += pr * (rc - prevR); prevR = rc; pts.push([rc, pr]); }
  return { ap, pts: pts.filter((_, k) => k % 20 === 0) };
}
function rocCurve(scores: number[], y: number[]) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[b] - scores[a]);
  const P = y.reduce((a, b) => a + b, 0), N = y.length - P; let tp = 0, fp = 0; const pts: number[][] = [[0, 0]];
  for (const i of idx) { if (y[i]) tp++; else fp++; pts.push([fp / N, tp / P]); }
  return pts.filter((_, k) => k % 20 === 0);
}
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + (v - mean(a)) ** 2, 0) / Math.max(1, a.length - 1));
{
  const variants: Record<string, { cols: number[]; sizes: (d: number) => number[] }> = {
    "Logistic regression (13 features)": { cols: [...Array(13).keys()], sizes: (d) => [d, 1] },
    "MLP, snapshot features only (10)": { cols: [...Array(10).keys()], sizes: (d) => [d, 24, 12, 1] },
    "MLP, all 13 features (ours)": { cols: [...Array(13).keys()], sizes: (d) => [d, 24, 12, 1] },
  };
  const res: Record<string, any[]> = { "Idle > 60 s rule": [] };
  for (const k of Object.keys(variants)) res[k] = [];
  let curves: any = {};
  let stats: any = {};
  for (const seed of [42, 43, 44, 45, 46]) {
    const all = simulateSessions(700, seed);
    const cut = Math.floor(all.X.length * 0.8);
    const Xtr = all.X.slice(0, cut), ytr = all.y.slice(0, cut), Xte = all.X.slice(cut), yte = all.y.slice(cut);
    if (seed === 42) stats = { train: Xtr.length, test: Xte.length, stuckRate: mean(all.y) };
    const base = Xte.map((x) => (x[0] > 60 ? 1 : 0));
    const bScore = Xte.map((x) => x[0]);
    res["Idle > 60 s rule"].push({ auc: auc(bScore, yte), ap: prCurve(bScore, yte).ap, ...classification(base, yte, 0.5) });
    if (seed === 42) curves["Idle time (rule)"] = { roc: rocCurve(bScore, yte), pr: prCurve(bScore, yte).pts };
    for (const [name, v] of Object.entries(variants)) {
      const sel = (X: number[][]) => X.map((x) => v.cols.map((c) => x[c]));
      const m = initModel(v.sizes(v.cols.length), v.cols.map((c) => STUCK_FEATURES[c]), seed);
      train(m, sel(Xtr), ytr, { epochs: 30, lr: 0.003, batch: 64, l2: 1e-4, seed });
      const s = sel(Xte).map((x) => predict(m, x));
      const pr = prCurve(s, yte);
      res[name].push({ auc: auc(s, yte), ap: pr.ap, ...classification(s, yte, 0.5), at07: classification(s, yte, 0.7) });
      if (seed === 42) curves[name] = { roc: rocCurve(s, yte), pr: pr.pts };
      if (seed === 42 && name.includes("ours")) {
        // calibration: 10 bins
        const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
        s.forEach((p, i) => { const b = Math.min(9, Math.floor(p * 10)); bins[b].n++; bins[b].p += p; bins[b].y += yte[i]; });
        const ece = bins.reduce((a, b) => a + (b.n ? (b.n / s.length) * Math.abs(b.p / b.n - b.y / b.n) : 0), 0);
        curves.calibration = { bins: bins.map((b) => (b.n ? [b.p / b.n, b.y / b.n, b.n] : null)), ece };
      }
    }
  }
  const summary: any = {};
  for (const [k, list] of Object.entries(res)) {
    summary[k] = Object.fromEntries(["accuracy", "precision", "recall", "f1", "auc", "ap"].map((m) => [m, [mean(list.map((r) => r[m])), sd(list.map((r) => r[m]))]]));
    if (list[0].at07) summary[k].at07 = Object.fromEntries(["precision", "recall", "f1"].map((m) => [m, [mean(list.map((r) => r.at07[m])), sd(list.map((r) => r.at07[m]))]]));
  }
  out.stuck = { stats, summary, curves };
  console.log(JSON.stringify(summary, null, 1));
}

// ---------------- 3. Integrity Guard ----------------
{
  const r = makeRng(2026);
  const logn = (mu: number, s: number) => Math.exp(mu + s * r.normal());
  function honest(fast = false) {
    const sig: EditorSignal[] = []; let t = 0; let chars = 0;
    const speed = fast ? 9 + r.next() * 5 : logn(Math.log(4), 0.35); // own typing speed, chars/s
    const bursts = 20 + Math.floor(r.next() * 40);
    for (let i = 0; i < bursts; i++) {
      const c = 20 + Math.floor(r.next() * 60); const cps = Math.min(14.5, speed * logn(0, 0.2));
      const ms = (c / cps) * 1000; sig.push({ type: "typing", chars: c, ms, t }); t += ms + r.next() * 30000; chars += c;
      if (r.next() < 0.08) { const p = 5 + Math.floor(r.next() * 60); sig.push({ type: "paste", chars: p, t }); chars += p; }
      if (r.next() < 0.05) { const b = 2000 + r.next() * 15000; sig.push({ type: "blur", ms: b, t }); t += b; }
    }
    return { sig, chars };
  }
  function dishonest(kind: string) {
    const h = honest(); const sig = h.sig.slice(0, Math.floor(h.sig.length / 2)); let chars = h.chars / 2; const t = 600000;
    const sol = 200 + Math.floor(r.next() * 400);
    if (kind === "large paste") sig.push({ type: "paste", chars: sol, t });
    if (kind === "auto-typer") sig.push({ type: "typing", chars: sol, ms: (sol / (20 + r.next() * 200)) * 1000, t });
    if (kind === "tab switch + paste") { sig.push({ type: "blur", ms: 30000 + r.next() * 120000, t }); sig.push({ type: "paste", chars: 60 + Math.floor(r.next() * 100), t: t + 3000 + r.next() * 10000 }); }
    if (kind === "slow retyping") { for (let i = 0; i < 6; i++) sig.push({ type: "typing", chars: 40, ms: (40 / (8 + r.next() * 4)) * 1000, t: t + i * 2000 }); }
    return { sig, chars: chars + sol };
  }
  const N = 1000; const rows: any[] = [];
  const evalSet = (name: string, gen: () => { sig: EditorSignal[]; chars: number }, cheat: boolean) => {
    let med = 0, high = 0; const risks: number[] = [];
    for (let i = 0; i < N; i++) { const g = gen(); const rep = analyseIntegrity(g.sig, g.chars); risks.push(rep.risk); if (rep.risk >= 20) med++; if (rep.risk >= 50) high++; }
    rows.push({ name, cheat, flagged: med / N, high: high / N, meanRisk: mean(risks) });
  };
  evalSet("Honest, typical typist", () => honest(), false);
  evalSet("Honest, very fast typist (9-14 chars/s)", () => honest(true), false);
  for (const k of ["large paste", "auto-typer", "tab switch + paste", "slow retyping"]) evalSet(`Dishonest: ${k}`, () => dishonest(k), true);
  out.integrity = { N, rows };
  console.log(rows);
}

// ---------------- 4. Readiness (IRT) ----------------
{
  const r = makeRng(7);
  const labels = ["easy", "easy", "easy", "easy", "medium", "medium", "medium", "medium", "medium", "hard", "hard", "hard"];
  const trueD = labels.map((l) => ({ easy: -1, medium: 0, hard: 1 } as any)[l] + 0.4 * r.normal());
  const rowsK: any[] = [];
  for (const k of [2, 5, 10, 20, 40]) {
    const errs: number[] = []; let cover = 0, tot = 0; const pairs: number[][] = [];
    for (let rep = 0; rep < 5; rep++) {
      const attempts: any[] = []; const trueS: number[] = [];
      for (let s = 0; s < 200; s++) {
        const sk = r.normal(); trueS.push(sk);
        for (let a = 0; a < k; a++) { const p = Math.floor(r.next() * 12); attempts.push({ student: "s" + s, problem: "p" + p, difficultyLabel: labels[p], outcome: r.next() < sigmoid(sk - trueD[p]) ? 1 : 0, ageDays: 0 }); }
      }
      const m = fitIrt(attempts);
      const est = trueS.map((_, s) => m.skill.get("s" + s)!);
      // compare on a common scale: shift by mean difficulty offset
      const off = mean([...m.difficulty.entries()].map(([p, d]) => d - trueD[+p.slice(1)]));
      trueS.forEach((t, s) => { const e = est[s] - off; errs.push((e - t) ** 2); const se = m.skillSe.get("s" + s)!; if (Math.abs(e - t) <= se) cover++; tot++; pairs.push([t, e]); });
    }
    const xs = pairs.map((p) => p[0]), ys = pairs.map((p) => p[1]);
    const corr = (mean(xs.map((x, i) => x * ys[i])) - mean(xs) * mean(ys)) / (sd(xs) * sd(ys));
    rowsK.push({ attempts: k, rmse: Math.sqrt(mean(errs)), corr, coverage1se: cover / tot });
  }
  // Recency: students improve over 90 days; does the 30-day half-life track the CURRENT skill better?
  const drift: any = {};
  for (const useRecency of [true, false]) {
    const errs: number[] = [];
    for (let rep = 0; rep < 5; rep++) {
      const attempts: any[] = []; const now: number[] = [];
      for (let s = 0; s < 200; s++) {
        const start = r.normal() - 0.5, gain = 1.5 * r.next(); now.push(start + gain);
        for (let a = 0; a < 30; a++) { const age = r.next() * 90; const sk = start + gain * (1 - age / 90); const p = Math.floor(r.next() * 12);
          attempts.push({ student: "s" + s, problem: "p" + p, difficultyLabel: labels[p], outcome: r.next() < sigmoid(sk - trueD[p]) ? 1 : 0, ageDays: useRecency ? age : 0 }); }
      }
      const m = fitIrt(attempts);
      const off = mean([...m.difficulty.entries()].map(([p, d]) => d - trueD[+p.slice(1)]));
      now.forEach((t, s) => errs.push((m.skill.get("s" + s)! - off - t) ** 2));
    }
    drift[useRecency ? "with 30-day half-life" : "no recency weighting"] = Math.sqrt(mean(errs));
  }
  out.readiness = { byAttempts: rowsK, drift };
  console.log(rowsK, drift);
}

writeFileSync("experiments/paper-eval.json", JSON.stringify(out, null, 1));
console.log("saved experiments/paper-eval.json");
