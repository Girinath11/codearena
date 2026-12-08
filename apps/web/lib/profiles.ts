// Input generators used by the Big-O Profiler: for each problem, how to build a
// valid input of size n, which sizes to try, and the best achievable MEASURED class.
// Note: every program must read its whole input, so a problem whose optimal
// algorithm is sub-linear (binary search) is still measured as O(n) end to end.

// Browser copy of services/api/src/ml/profiles.ts: keep both in sync.
type ComplexityClass = string;

type Profile = { sizes: number[]; gen: (n: number) => string; optimal: ComplexityClass };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const ints = (n: number, lo: number, hi: number, seed = n) => {
  const r = rng(seed);
  return Array.from({ length: n }, () => lo + Math.floor(r() * (hi - lo + 1)));
};
const GEOMETRIC = [500, 1000, 2000, 4000, 8000, 32000, 128000, 512000];

export const profiles: Record<string, Profile> = {
  "two-sum": {
    sizes: GEOMETRIC, optimal: "O(n)",
    // Only the last two numbers make the target, so brute force does the full n^2 work.
    gen: (n) => { const a = ints(n, 1, 1_000_000).map((x) => x * 2); a[n - 2] = 3_000_001; a[n - 1] = 4_000_002; return `${n} 7000003\n${a.join(" ")}`; },
  },
  "valid-parentheses": {
    sizes: GEOMETRIC, optimal: "O(n)",
    gen: (n) => "(".repeat(n / 2) + ")".repeat(n / 2),
  },
  "maximum-subarray": {
    sizes: GEOMETRIC, optimal: "O(n)",
    gen: (n) => `${n}\n${ints(n, -10000, 10000).join(" ")}`,
  },
  "best-time-to-buy-and-sell-stock": {
    sizes: GEOMETRIC, optimal: "O(n)",
    gen: (n) => `${n}\n${ints(n, 1, 100000).join(" ")}`,
  },
  "longest-substring-without-repeating": {
    sizes: GEOMETRIC, optimal: "O(n)",
    gen: (n) => { const r = rng(n); return Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(r() * 26))).join(""); },
  },
  "binary-search": {
    sizes: GEOMETRIC, optimal: "O(n)",
    gen: (n) => `${n} -1\n${Array.from({ length: n }, (_, i) => i * 2).join(" ")}`,
  },
  "merge-intervals": {
    sizes: [500, 1000, 2000, 4000, 8000, 32000, 128000, 256000], optimal: "O(n log n)",
    gen: (n) => { const s = ints(n, 0, 10_000_000); return `${n}\n${s.map((x, i) => `${x} ${x + (i % 50)}`).join("\n")}`; },
  },
  "number-of-islands": {
    // n = number of cells in a square grid
    sizes: [4096, 16384, 65536, 262144], optimal: "O(n)",
    gen: (n) => { const side = Math.round(Math.sqrt(n)); const r = rng(n); return `${side} ${side}\n${Array.from({ length: side }, () => Array.from({ length: side }, () => (r() < 0.45 ? "1" : "0")).join("")).join("\n")}`; },
  },
  "kth-largest-element": {
    sizes: GEOMETRIC, optimal: "O(n log n)",
    gen: (n) => `${n} ${Math.ceil(n / 2)}\n${ints(n, -100000, 100000).join(" ")}`,
  },
  "coin-change": {
    // n = amount, with a fixed set of 10 coins, so the optimal DP is linear in n
    sizes: [2000, 8000, 32000, 128000], optimal: "O(n)",
    gen: (n) => `10 ${n}\n3 7 11 19 23 37 41 53 61 97`,
  },
  "longest-increasing-subsequence": {
    sizes: [500, 1000, 2000, 4000, 8000, 32000, 128000, 256000], optimal: "O(n log n)",
    gen: (n) => `${n}\n${ints(n, -1_000_000, 1_000_000).join(" ")}`,
  },
  // climbing-stairs: n <= 45, too small to measure growth; static analysis only.
};
