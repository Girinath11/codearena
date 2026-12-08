// Problem bank. Every problem reads from standard input and writes to standard output,
// so one test harness works for every language.
// Each problem carries a reference solution; expected outputs are COMPUTED from it,
// so test cases can never be wrong by hand.

export type ProblemDef = {
  slug: string;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  tags: string[];
  statement: string;
  hints: string[]; // hint ladder: nudge -> hint -> approach
  optimal: string; // optimal complexity, used by the AI when grading
  solve: (input: string) => string;
  samples: string[]; // visible test inputs
  hidden: () => string[]; // hidden test inputs (generated deterministically)
};

// Small deterministic random generator so hidden tests are the same on every seed run.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const randInt = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const nums = (s: string) => s.trim().split(/\s+/).filter(Boolean).map(Number);

export const problems: ProblemDef[] = [
  {
    slug: "two-sum",
    title: "Two Sum",
    difficulty: "easy",
    tags: ["arrays", "hashing"],
    statement: `Given an array of n integers and a target, print the indices i and j (0-based, i < j) of the two numbers that add up to the target. Exactly one answer exists.

**Input**
Line 1: n and target
Line 2: n integers

**Output**
Two integers i j

**Example**
Input:
4 9
2 7 11 15
Output:
0 1`,
    hints: [
      "For each number, what other number would you need to reach the target?",
      "Checking every pair is O(n^2). Can you remember numbers you have already seen?",
      "Use a hash map from value to index. For each x, check if target - x is already in the map.",
    ],
    optimal: "O(n) time, O(n) space with a hash map",
    solve(input) {
      const [head, arrLine] = input.trim().split("\n");
      const [, target] = nums(head);
      const a = nums(arrLine);
      const seen = new Map<number, number>();
      for (let j = 0; j < a.length; j++) {
        const need = target - a[j];
        if (seen.has(need)) return `${seen.get(need)} ${j}`;
        if (!seen.has(a[j])) seen.set(a[j], j);
      }
      return "";
    },
    samples: ["4 9\n2 7 11 15", "3 6\n3 2 4"],
    hidden() {
      const r = rng(11);
      const out: string[] = [];
      for (let t = 0; t < 6; t++) {
        // All numbers are even and below 2,000,000, except one odd number and one
        // large even number. The target is odd, so the only pair that can reach it
        // is (the odd number, the large even number): exactly one answer.
        const n = randInt(r, 5, 20000);
        const a = Array.from({ length: n }, () => randInt(r, 1, 1_000_000) * 2);
        const i = randInt(r, 0, n - 2), j = randInt(r, i + 1, n - 1);
        a[i] = randInt(r, 1, 1_000_000) * 2 + 1;
        a[j] = 4_000_000 + randInt(r, 1, 1_000_000) * 2;
        if (t % 2 === 1) [a[i], a[j]] = [a[j], a[i]];
        out.push(`${n} ${a[i] + a[j]}\n${a.join(" ")}`);
      }
      return out;
    },
  },
  {
    slug: "valid-parentheses",
    title: "Valid Parentheses",
    difficulty: "easy",
    tags: ["stack", "strings"],
    statement: `Given a string of brackets ()[]{}, print true if every bracket is closed by the same type in the correct order, else false.

**Input**
One line: the string (length 1 to 100000)

**Output**
true or false

**Example**
Input:
([]{})
Output:
true`,
    hints: [
      "Which bracket must close first: the oldest open one or the newest?",
      "The most recent open bracket must close first. Which data structure gives you the most recent item?",
      "Push open brackets on a stack; on a closing bracket, pop and check it matches. The stack must be empty at the end.",
    ],
    optimal: "O(n) time, O(n) space with a stack",
    solve(input) {
      const s = input.trim();
      const st: string[] = [];
      const pair: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
      for (const c of s) {
        if (c in pair) {
          if (st.pop() !== pair[c]) return "false";
        } else st.push(c);
      }
      return st.length === 0 ? "true" : "false";
    },
    samples: ["([]{})", "(]", "(("],
    hidden() {
      const r = rng(22);
      const out: string[] = [];
      for (let t = 0; t < 6; t++) {
        const st: string[] = [];
        let s = "";
        const len = randInt(r, 10, 50000);
        for (let k = 0; k < len; k++) {
          if (st.length && r() < 0.5) s += { "(": ")", "[": "]", "{": "}" }[st.pop()!]!;
          else { const c = "([{"[randInt(r, 0, 2)]; st.push(c); s += c; }
        }
        while (st.length) s += { "(": ")", "[": "]", "{": "}" }[st.pop()!]!;
        if (t % 2 === 1) { const p = randInt(r, 0, s.length - 1); s = s.slice(0, p) + (s[p] === ")" ? "]" : ")") + s.slice(p + 1); }
        out.push(s);
      }
      return out;
    },
  },
  {
    slug: "maximum-subarray",
    title: "Maximum Subarray Sum",
    difficulty: "medium",
    tags: ["arrays", "dynamic programming"],
    statement: `Given n integers, print the largest sum of any non-empty contiguous subarray.

**Input**
Line 1: n
Line 2: n integers

**Output**
One integer

**Example**
Input:
9
-2 1 -3 4 -1 2 1 -5 4
Output:
6`,
    hints: [
      "Think about the best subarray that ENDS at each position.",
      "If the best sum ending at the previous index is negative, is it worth extending?",
      "Kadane's algorithm: cur = max(x, cur + x); best = max(best, cur).",
    ],
    optimal: "O(n) time, O(1) space (Kadane's algorithm)",
    solve(input) {
      const a = nums(input.trim().split("\n")[1]);
      let cur = a[0], best = a[0];
      for (let i = 1; i < a.length; i++) { cur = Math.max(a[i], cur + a[i]); best = Math.max(best, cur); }
      return String(best);
    },
    samples: ["9\n-2 1 -3 4 -1 2 1 -5 4", "1\n-5", "5\n5 4 -1 7 8"],
    hidden() {
      const r = rng(33);
      return Array.from({ length: 6 }, () => {
        const n = randInt(r, 1, 50000);
        return `${n}\n${Array.from({ length: n }, () => randInt(r, -10000, 10000)).join(" ")}`;
      });
    },
  },
  {
    slug: "best-time-to-buy-and-sell-stock",
    title: "Best Time to Buy and Sell Stock",
    difficulty: "easy",
    tags: ["arrays", "greedy"],
    statement: `Given stock prices for n days, choose one day to buy and a later day to sell. Print the maximum profit, or 0 if no profit is possible.

**Input**
Line 1: n
Line 2: n prices

**Output**
One integer

**Example**
Input:
6
7 1 5 3 6 4
Output:
5`,
    hints: [
      "For each selling day, which buying day is best?",
      "The best buying day is the cheapest price seen so far.",
      "Track the minimum price so far and the best profit = max(best, price - minSoFar).",
    ],
    optimal: "O(n) time, O(1) space",
    solve(input) {
      const a = nums(input.trim().split("\n")[1]);
      let lo = Infinity, best = 0;
      for (const p of a) { lo = Math.min(lo, p); best = Math.max(best, p - lo); }
      return String(best);
    },
    samples: ["6\n7 1 5 3 6 4", "5\n7 6 4 3 1"],
    hidden() {
      const r = rng(44);
      return Array.from({ length: 6 }, () => {
        const n = randInt(r, 1, 50000);
        return `${n}\n${Array.from({ length: n }, () => randInt(r, 1, 100000)).join(" ")}`;
      });
    },
  },
  {
    slug: "longest-substring-without-repeating",
    title: "Longest Substring Without Repeating Characters",
    difficulty: "medium",
    tags: ["strings", "sliding window", "hashing"],
    statement: `Given a string of lowercase letters, print the length of the longest substring with no repeated characters.

**Input**
One line: the string (length 1 to 100000)

**Output**
One integer

**Example**
Input:
abcabcbb
Output:
3`,
    hints: [
      "Can you grow a window to the right and shrink it from the left?",
      "When you see a repeated character, where should the left edge of the window jump to?",
      "Sliding window: store the last index of each character; left = max(left, last[c] + 1).",
    ],
    optimal: "O(n) time, O(alphabet) space with a sliding window",
    solve(input) {
      const s = input.trim();
      const last = new Map<string, number>();
      let left = 0, best = 0;
      for (let i = 0; i < s.length; i++) {
        if (last.has(s[i]) && last.get(s[i])! >= left) left = last.get(s[i])! + 1;
        last.set(s[i], i);
        best = Math.max(best, i - left + 1);
      }
      return String(best);
    },
    samples: ["abcabcbb", "bbbbb", "pwwkew"],
    hidden() {
      const r = rng(55);
      return Array.from({ length: 6 }, (_, t) => {
        const n = randInt(r, 1, 50000);
        const k = [3, 10, 26, 26, 5, 20][t];
        return Array.from({ length: n }, () => String.fromCharCode(97 + randInt(r, 0, k - 1))).join("");
      });
    },
  },
  {
    slug: "climbing-stairs",
    title: "Climbing Stairs",
    difficulty: "easy",
    tags: ["dynamic programming", "recursion"],
    statement: `You climb a staircase of n steps, taking 1 or 2 steps at a time. Print the number of distinct ways to reach the top.

**Input**
One integer n (1 to 45)

**Output**
One integer

**Example**
Input:
3
Output:
3`,
    hints: [
      "How can you reach step n? From which steps?",
      "ways(n) = ways(n-1) + ways(n-2). Plain recursion repeats work; can you avoid it?",
      "Iterate from the bottom keeping only the last two values, like Fibonacci.",
    ],
    optimal: "O(n) time, O(1) space",
    solve(input) {
      const n = Number(input.trim());
      let a = 1, b = 1;
      for (let i = 2; i <= n; i++) [a, b] = [b, a + b];
      return String(b);
    },
    samples: ["2", "3"],
    hidden: () => ["1", "10", "25", "38", "44", "45"],
  },
  {
    slug: "binary-search",
    title: "Binary Search",
    difficulty: "easy",
    tags: ["binary search", "arrays"],
    statement: `Given a sorted array of n distinct integers and a target, print the index of the target, or -1 if it is not present.

**Input**
Line 1: n and target
Line 2: n sorted integers

**Output**
One integer

**Example**
Input:
6 9
-1 0 3 5 9 12
Output:
4`,
    hints: [
      "The array is sorted. What does comparing with the middle element tell you?",
      "After one comparison you can throw away half the array.",
      "Keep lo and hi; mid = lo + (hi - lo) / 2; move lo or hi based on a[mid] vs target.",
    ],
    optimal: "O(log n) time, O(1) space",
    solve(input) {
      const [h, l] = input.trim().split("\n");
      const [, target] = nums(h);
      return String(nums(l).indexOf(target));
    },
    samples: ["6 9\n-1 0 3 5 9 12", "6 2\n-1 0 3 5 9 12"],
    hidden() {
      const r = rng(77);
      return Array.from({ length: 6 }, (_, t) => {
        const n = randInt(r, 1, 100000);
        const set = new Set<number>();
        while (set.size < n) set.add(randInt(r, -1_000_000, 1_000_000));
        const a = [...set].sort((x, y) => x - y);
        const target = t % 2 === 0 ? a[randInt(r, 0, n - 1)] : 1_000_001;
        return `${n} ${target}\n${a.join(" ")}`;
      });
    },
  },
  {
    slug: "merge-intervals",
    title: "Merge Intervals",
    difficulty: "medium",
    tags: ["sorting", "intervals"],
    statement: `Given n closed intervals, merge all overlapping intervals (touching ones like [1,4] and [4,5] count as overlapping) and print the result sorted by start.

**Input**
Line 1: n
Next n lines: start end

**Output**
One merged interval per line: start end

**Example**
Input:
4
1 3
2 6
8 10
15 18
Output:
1 6
8 10
15 18`,
    hints: [
      "Overlaps are hard to find in random order. What order would make them easy?",
      "After sorting by start, an interval can only overlap the last merged one.",
      "Sort by start; if start <= last.end, extend last.end = max(last.end, end), else push a new interval.",
    ],
    optimal: "O(n log n) time for sorting, O(n) space",
    solve(input) {
      const lines = input.trim().split("\n").slice(1).map(nums);
      lines.sort((a, b) => a[0] - b[0]);
      const out: number[][] = [];
      for (const [s, e] of lines) {
        if (out.length && s <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
        else out.push([s, e]);
      }
      return out.map((x) => x.join(" ")).join("\n");
    },
    samples: ["4\n1 3\n2 6\n8 10\n15 18", "2\n1 4\n4 5"],
    hidden() {
      const r = rng(88);
      return Array.from({ length: 6 }, () => {
        const n = randInt(r, 1, 20000);
        const rows = Array.from({ length: n }, () => { const s = randInt(r, 0, 1_000_000); return `${s} ${s + randInt(r, 0, 500)}`; });
        return `${n}\n${rows.join("\n")}`;
      });
    },
  },
  {
    slug: "number-of-islands",
    title: "Number of Islands",
    difficulty: "medium",
    tags: ["graphs", "BFS", "DFS"],
    statement: `Given an r x c grid of 1 (land) and 0 (water), print the number of islands. An island is land connected up, down, left or right.

**Input**
Line 1: r c
Next r lines: a string of c characters, each 0 or 1

**Output**
One integer

**Example**
Input:
4 5
11000
11000
00100
00011
Output:
3`,
    hints: [
      "When you find a piece of land, how do you find the rest of its island?",
      "Explore from each new land cell and mark everything you reach as visited.",
      "Scan every cell; on an unvisited 1, count++ and flood-fill with BFS or an iterative DFS (recursion may overflow on big grids).",
    ],
    optimal: "O(r*c) time, O(r*c) space",
    solve(input) {
      const [h, ...rows] = input.trim().split("\n");
      const [R, C] = nums(h);
      const g = rows.map((x) => x.trim().split(""));
      let count = 0;
      for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) {
        if (g[i][j] !== "1") continue;
        count++;
        const st = [[i, j]]; g[i][j] = "0";
        while (st.length) {
          const [x, y] = st.pop()!;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < R && ny < C && g[nx][ny] === "1") { g[nx][ny] = "0"; st.push([nx, ny]); }
          }
        }
      }
      return String(count);
    },
    samples: ["4 5\n11000\n11000\n00100\n00011", "1 1\n0"],
    hidden() {
      const r = rng(99);
      return Array.from({ length: 5 }, (_, t) => {
        const R = randInt(r, 1, 300), C = randInt(r, 1, 300);
        const p = [0.3, 0.5, 0.6, 0.1, 0.9][t];
        const rows = Array.from({ length: R }, () => Array.from({ length: C }, () => (r() < p ? "1" : "0")).join(""));
        return `${R} ${C}\n${rows.join("\n")}`;
      });
    },
  },
  {
    slug: "kth-largest-element",
    title: "Kth Largest Element",
    difficulty: "medium",
    tags: ["heap", "sorting"],
    statement: `Given n integers and k, print the k-th largest element (in sorted order, not distinct).

**Input**
Line 1: n k
Line 2: n integers

**Output**
One integer

**Example**
Input:
6 2
3 2 1 5 6 4
Output:
5`,
    hints: [
      "Sorting works in O(n log n). Can you avoid sorting everything?",
      "You only need to remember the k largest numbers seen so far.",
      "Keep a min-heap of size k; the top is the answer. Quickselect gives O(n) average.",
    ],
    optimal: "O(n log k) with a heap, or O(n) average with quickselect",
    solve(input) {
      const [h, l] = input.trim().split("\n");
      const [, k] = nums(h);
      return String(nums(l).sort((a, b) => b - a)[k - 1]);
    },
    samples: ["6 2\n3 2 1 5 6 4", "9 4\n3 2 3 1 2 4 5 5 6"],
    hidden() {
      const r = rng(1010);
      return Array.from({ length: 6 }, () => {
        const n = randInt(r, 1, 50000), k = randInt(r, 1, n);
        return `${n} ${k}\n${Array.from({ length: n }, () => randInt(r, -100000, 100000)).join(" ")}`;
      });
    },
  },
  {
    slug: "coin-change",
    title: "Coin Change",
    difficulty: "medium",
    tags: ["dynamic programming"],
    statement: `Given coin denominations (unlimited supply of each) and an amount, print the fewest coins needed to make the amount, or -1 if impossible.

**Input**
Line 1: n amount
Line 2: n coin values

**Output**
One integer

**Example**
Input:
3 11
1 2 5
Output:
3`,
    hints: [
      "Greedy (largest coin first) fails for some coin sets. Try coins 1 3 4 and amount 6.",
      "If you knew the answer for every smaller amount, could you build the answer for this one?",
      "dp[x] = min over coins c of dp[x - c] + 1, with dp[0] = 0. Fill dp from 1 to amount.",
    ],
    optimal: "O(n * amount) time, O(amount) space",
    solve(input) {
      const [h, l] = input.trim().split("\n");
      const [, amount] = nums(h);
      const coins = nums(l);
      const dp = new Array(amount + 1).fill(Infinity); dp[0] = 0;
      for (let x = 1; x <= amount; x++) for (const c of coins) if (c <= x && dp[x - c] + 1 < dp[x]) dp[x] = dp[x - c] + 1;
      return String(dp[amount] === Infinity ? -1 : dp[amount]);
    },
    samples: ["3 11\n1 2 5", "1 3\n2", "3 6\n1 3 4"],
    hidden() {
      const r = rng(1111);
      return Array.from({ length: 6 }, () => {
        const n = randInt(r, 1, 12), amount = randInt(r, 0, 10000);
        const coins = Array.from({ length: n }, () => randInt(r, 2, 500));
        return `${n} ${amount}\n${coins.join(" ")}`;
      });
    },
  },
  {
    slug: "longest-increasing-subsequence",
    title: "Longest Increasing Subsequence",
    difficulty: "hard",
    tags: ["dynamic programming", "binary search"],
    statement: `Given n integers, print the length of the longest strictly increasing subsequence.

**Input**
Line 1: n
Line 2: n integers

**Output**
One integer

**Example**
Input:
8
10 9 2 5 3 7 101 18
Output:
4`,
    hints: [
      "Start with an O(n^2) DP: the longest subsequence ending at each index.",
      "For each length, keep the smallest possible tail value. Is that list sorted?",
      "Patience sorting: for each x, binary-search the first tail >= x and replace it (or append). Answer = number of tails. O(n log n).",
    ],
    optimal: "O(n log n) time with binary search on tails",
    solve(input) {
      const a = nums(input.trim().split("\n")[1]);
      const tails: number[] = [];
      for (const x of a) {
        let lo = 0, hi = tails.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (tails[m] < x) lo = m + 1; else hi = m; }
        tails[lo] = x;
      }
      return String(tails.length);
    },
    samples: ["8\n10 9 2 5 3 7 101 18", "6\n0 1 0 3 2 3", "7\n7 7 7 7 7 7 7"],
    hidden() {
      const r = rng(1212);
      return Array.from({ length: 6 }, () => {
        const n = randInt(r, 1, 100000);
        return `${n}\n${Array.from({ length: n }, () => randInt(r, -1_000_000, 1_000_000)).join(" ")}`;
      });
    },
  },
];

// Starter code: the same input/output skeleton for every problem.
export const starterCode: Record<string, string> = {
  python: `import sys

def solve(data: str) -> str:
    lines = data.strip().split("\\n")
    # TODO: parse the input and return the answer as a string
    return ""

if __name__ == "__main__":
    print(solve(sys.stdin.read()))
`,
  javascript: `const data = require("fs").readFileSync(0, "utf8");

function solve(data) {
  const lines = data.trim().split("\\n");
  // TODO: parse the input and return the answer as a string
  return "";
}

console.log(solve(data));
`,
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    // TODO: read the input with cin and print the answer with cout
    return 0;
}
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        // TODO: read the input and print the answer
    }
}
`,
};
