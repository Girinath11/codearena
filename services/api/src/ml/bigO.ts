// Big-O Profiler: CodeArena's own complexity model. No LLM involved.
//
// Two independent views, combined:
//  1. EMPIRICAL: the candidate's code is run on inputs of growing size n.
//     We fit time(n) = a + b * f(n) for each complexity class f by least squares
//     and pick the class with the best fit, preferring the simpler class when fits are close.
//  2. STATIC: a language-agnostic scan of the source code (loop nesting, recursion,
//     sorting, halving patterns) gives a second estimate.
// The final verdict uses the empirical fit when it is reliable, and reports whether
// both views agree. This is "measured", not "guessed".

export const CLASSES = ["O(1)", "O(log n)", "O(n)", "O(n log n)", "O(n^2)", "O(n^3)", "O(2^n)"] as const;
export type ComplexityClass = (typeof CLASSES)[number];

const F: Record<ComplexityClass, (n: number) => number> = {
  "O(1)": () => 1,
  "O(log n)": (n) => Math.log2(Math.max(n, 2)),
  "O(n)": (n) => n,
  "O(n log n)": (n) => n * Math.log2(Math.max(n, 2)),
  "O(n^2)": (n) => n * n,
  "O(n^3)": (n) => n * n * n,
  "O(2^n)": (n) => Math.pow(2, Math.min(n, 60)),
};

export const rank = (c: ComplexityClass) => CLASSES.indexOf(c);

export type Sample = { n: number; ms: number };
export type Fit = { cls: ComplexityClass; a: number; b: number; rmse: number; r2: number };

// Least squares for t = a + b*x, with b forced >= 0 (time cannot fall as n grows).
function fitLinear(xs: number[], ys: number[]): { a: number; b: number } {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  let b = sxx === 0 ? 0 : sxy / sxx;
  if (b < 0) b = 0;
  return { a: my - b * mx, b };
}

export function fitAll(samples: Sample[]): Fit[] {
  const ys = samples.map((s) => s.ms);
  const my = ys.reduce((s, y) => s + y, 0) / ys.length;
  const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0) || 1e-9;
  return CLASSES.map((cls) => {
    const xs = samples.map((s) => F[cls](s.n));
    const { a, b } = fitLinear(xs, ys);
    const sse = xs.reduce((s, x, i) => s + (a + b * x - ys[i]) ** 2, 0);
    return { cls, a, b, rmse: Math.sqrt(sse / ys.length), r2: 1 - sse / sst };
  });
}

// Slope of log(time) against log(n): ~0 constant, ~1 linear, ~2 quadratic.
export function logLogSlope(samples: Sample[]): number {
  const pts = samples.filter((s) => s.ms > 0 && s.n > 0);
  if (pts.length < 2) return 0;
  return fitLinear(pts.map((s) => Math.log(s.n)), pts.map((s) => Math.log(s.ms))).b;
}

export type EmpiricalResult = {
  base?: number; // fixed start-up time removed before fitting (ms)
  cls: ComplexityClass | null;
  confidence: number; // 0..1
  slope: number;
  fits: Fit[];
  reason: string;
};

/**
 * @param samples timing per input size (already reduced to the fastest of repeats)
 * @param timedOutAt smallest n that hit the time limit, if any
 */
export function empiricalComplexity(samples: Sample[], timedOutAt?: number): EmpiricalResult {
  const clean = samples.filter((s) => Number.isFinite(s.ms)).sort((x, y) => x.n - y.n);
  if (clean.length < 3) {
    return { cls: null, confidence: 0, slope: 0, fits: [], reason: "Not enough successful runs to measure" };
  }
  // Remove the fixed start-up cost (process launch) measured at the smallest input.
  const base = Math.min(...clean.map((s) => s.ms));
  const work = clean.map((s) => ({ n: s.n, ms: s.ms - base }));
  const spread = Math.max(...work.map((s) => s.ms));
  const slope = logLogSlope(clean.map((s, i) => ({ n: s.n, ms: work[i].ms + 1 })));
  const fits = fitAll(work);

  // If time barely moves across a 30x+ range of n, the work is constant or logarithmic.
  if (spread < 15 && !timedOutAt) {
    return { base, cls: "O(1)", confidence: 0.5, slope, fits, reason: "Run time did not grow measurably with input size (O(1) or O(log n))" };
  }
  // Best fit by error, but a more complex class must beat a simpler one by 15% to win
  // (Occam's razor: noisy timings otherwise favour over-fitting).
  const valid = fits.filter((f) => f.b > 0 && f.cls !== "O(1)");
  valid.sort((x, y) => x.rmse - y.rmse);
  let best = valid[0];
  for (const f of valid) {
    if (rank(f.cls) < rank(best.cls) && f.rmse <= best.rmse * 1.15) best = f;
  }
  // A timeout at large n means the curve is at least this steep.
  if (timedOutAt && rank(best.cls) < rank("O(n^2)") && slope > 1.5) {
    best = fits.find((f) => f.cls === "O(n^2)")!;
  }
  const second = valid.find((f) => f.cls !== best.cls);
  const separation = second ? Math.min(1, (second.rmse - best.rmse) / (second.rmse + 1e-9)) : 0.5;
  const confidence = Math.max(0.1, Math.min(0.99, 0.5 * Math.max(0, best.r2) + 0.5 * separation));
  return {
    base, cls: best.cls, confidence, slope, fits,
    reason: `Best fit ${best.cls} (R² ${best.r2.toFixed(3)}), log-log slope ${slope.toFixed(2)}${timedOutAt ? `, timed out at n=${timedOutAt}` : ""}`,
  };
}

// ---------- static analysis ----------

export type StaticResult = { cls: ComplexityClass; loopDepth: number; recursion: boolean; sorts: boolean; halving: boolean; notes: string[] };

const LOOP_RE = /\b(for|while)\b|\.forEach\(|\.map\(|\.filter\(|\.reduce\(/;

// Strips comments and string literals so they cannot fake loops.
function stripNoise(code: string) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/#(?!include).*$/gm, "")
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');
}

// Maximum nesting of loops, using indentation for Python and braces otherwise.
export function loopNesting(code: string, language: string): number {
  const lines = stripNoise(code).split("\n");
  if (language === "python") {
    const stack: number[] = []; // indents of open loops
    let max = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      const indent = line.length - line.trimStart().length;
      while (stack.length && indent <= stack[stack.length - 1]) stack.pop();
      const isLoop = /^\s*(for|while)\b/.test(line);
      if (isLoop) stack.push(indent);
      // List comprehensions ("[x for x in a]") add loops inside a single line.
      const comprehensions = Math.max(0, (line.match(/\bfor\b[^:\n]*?\bin\b/g) ?? []).length - (isLoop ? 1 : 0));
      max = Math.max(max, stack.length + comprehensions);
    }
    return max;
  }
  // Brace languages: track brace depth at which each loop opened.
  let depth = 0, max = 0;
  const loopDepths: number[] = [];
  for (const line of lines) {
    const isLoop = LOOP_RE.test(line);
    for (const ch of line) {
      if (ch === "{") depth++;
      if (ch === "}") { depth--; while (loopDepths.length && loopDepths[loopDepths.length - 1] > depth) loopDepths.pop(); }
    }
    if (isLoop) {
      loopDepths.push(depth + (line.includes("{") ? 0 : 1));
      max = Math.max(max, loopDepths.length);
    }
  }
  return max;
}

export function staticComplexity(code: string, language: string): StaticResult {
  const clean = stripNoise(code);
  const notes: string[] = [];
  const loopDepth = loopNesting(code, language);
  const sorts = /\bsort(ed)?\s*\(|\.sort\(|Arrays\.sort|Collections\.sort|heapq|priority_queue|PriorityQueue|std::sort/.test(clean);
  const halving = /(lo|low|left|l)\s*\+\s*\(?\s*(hi|high|right|r)|\/\/\s*2|>>\s*1|\/\s*2\b|bisect|lower_bound|upper_bound|binarySearch/.test(clean);

  // Recursion: a function that calls itself.
  let recursion = false;
  const defs = [...clean.matchAll(/\bdef\s+(\w+)|\bfunction\s+(\w+)|(?:int|long|void|bool|auto|static\s+\w+|double)\s+(\w+)\s*\([^;{]*\)\s*\{/g)];
  for (const d of defs) {
    const name = d[1] || d[2] || d[3];
    if (!name || name === "main") continue;
    const after = clean.slice((d.index ?? 0) + d[0].length);
    if (new RegExp(`\\b${name}\\s*\\(`).test(after.slice(0, 4000))) { recursion = true; break; }
  }

  let cls: ComplexityClass = "O(1)";
  if (loopDepth >= 3) cls = "O(n^3)";
  else if (loopDepth === 2) cls = "O(n^2)";
  else if (loopDepth === 1) cls = sorts ? "O(n log n)" : "O(n)";
  else if (sorts) cls = "O(n log n)";
  else if (halving) cls = "O(log n)";
  if (loopDepth === 1 && halving && !sorts) { cls = "O(n log n)"; notes.push("binary search inside a loop"); }
  if (recursion) notes.push("recursive function: cost depends on branching and memoisation");
  if (loopDepth === 2) notes.push("two nested loops");
  if (sorts) notes.push("uses sorting");
  return { cls, loopDepth, recursion, sorts, halving, notes };
}

// ---------- combined verdict ----------

export type ComplexityVerdict = {
  measured: ComplexityClass | null;
  static: ComplexityClass;
  final: ComplexityClass;
  agree: boolean;
  confidence: number;
  optimal: ComplexityClass;
  score: number; // 0..10 against the optimal class
  explanation: string;
  samples: Sample[];
  // Fitted curve of the final class, used to predict run time at sizes we did not run.
  curve: { cls: ComplexityClass; a: number; b: number; base: number } | null;
};

// Predicted run time in ms at input size n, from a measured curve.
export function predictMs(curve: NonNullable<ComplexityVerdict["curve"]>, n: number): number {
  return Math.max(0, curve.base + curve.a + curve.b * F[curve.cls](n));
}

export function scoreAgainstOptimal(final: ComplexityClass, optimal: ComplexityClass): number {
  const gap = rank(final) - rank(optimal);
  if (gap <= 0) return 10;
  if (gap === 1) return 6;
  if (gap === 2) return 3;
  return 1;
}

export function combine(emp: EmpiricalResult, st: StaticResult, optimal: ComplexityClass, samples: Sample[]): ComplexityVerdict {
  // Trust measurement when it is confident; otherwise fall back to the static view.
  const useMeasured = emp.cls !== null && emp.confidence >= 0.35;
  let final = useMeasured ? emp.cls! : st.cls;
  // Constant-looking timings on a solution that loops cannot be O(1): the inputs were too small to show growth.
  if (useMeasured && final === "O(1)" && rank(st.cls) > rank("O(1)")) final = rank(st.cls) <= rank(optimal) ? st.cls : optimal;
  // Timing noise cannot reliably separate O(n) from O(n log n) (a log factor is only
  // ~1.2x over our size range), so timing decides the FAMILY and the code scan decides
  // inside the near-linear family. Same for O(1) vs O(log n).
  const nearLinear = (c: ComplexityClass) => c === "O(n)" || c === "O(n log n)";
  const subLinear = (c: ComplexityClass) => c === "O(1)" || c === "O(log n)";
  let hybridNote = "";
  if (useMeasured && nearLinear(final) && nearLinear(st.cls) && final !== st.cls) {
    final = st.cls;
    hybridNote = " Timing confirms near-linear growth; the code scan decides between O(n) and O(n log n).";
  } else if (useMeasured && subLinear(final) && subLinear(st.cls) && final !== st.cls) {
    final = st.cls;
  }
  const agree = emp.cls === null ? false : Math.abs(rank(emp.cls) - rank(st.cls)) <= 1;
  const score = scoreAgainstOptimal(final, optimal);
  const explanation = [
    emp.cls ? `Measured: ${emp.reason}.` : `Measurement unavailable: ${emp.reason}.`,
    `Code scan: ${st.cls}${st.notes.length ? ` (${st.notes.join(", ")})` : ""}.`,
    `Verdict ${final} vs optimal ${optimal}${agree ? "; both methods agree" : ""}.${hybridNote}`,
  ].join(" ");
  const fit = emp.fits.find((f) => f.cls === final) ?? emp.fits.find((f) => f.cls === emp.cls);
  const curve = useMeasured && fit && emp.base !== undefined ? { cls: fit.cls, a: fit.a, b: fit.b, base: emp.base } : null;
  return { measured: emp.cls, static: st.cls, final, agree, confidence: useMeasured ? emp.confidence : 0.3, optimal, score, explanation, samples, curve };
}
