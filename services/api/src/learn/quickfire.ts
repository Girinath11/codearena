// Quick Fire: 60-second arcade rounds that train the three instincts interviews test.
//  - bigo:    read a snippet, pick its time complexity
//  - output:  predict what a Python snippet prints (answers verified by running Python)
//  - pattern: read a problem, pick the technique that cracks it
// Answers are checked on the server, so scores cannot be faked from the browser.

export type QfItem = { id: string; prompt: string; code?: string; options: string[]; answer: number; why: string };
export type Game = "bigo" | "output" | "pattern";

const BIGO = ["O(1)", "O(log n)", "O(n)", "O(n log n)", "O(n²)", "O(2ⁿ)"];
const b = (id: string, code: string, ans: string, why: string): QfItem =>
  ({ id, prompt: "What is the time complexity?", code, options: BIGO, answer: BIGO.indexOf(ans), why });

const bigo: QfItem[] = [
  b("b1", "for i in range(n):\n    total += a[i]", "O(n)", "One pass over the array."),
  b("b2", "for i in range(n):\n    for j in range(n):\n        grid[i][j] = 0", "O(n²)", "Two nested loops of n each."),
  b("b3", "i = n\nwhile i > 1:\n    i //= 2", "O(log n)", "n halves each step."),
  b("b4", "a.sort()\nreturn a[0]", "O(n log n)", "Sorting dominates."),
  b("b5", "return a[len(a) // 2]", "O(1)", "Indexing an array is constant time."),
  b("b6", "def f(n):\n    if n < 2: return n\n    return f(n-1) + f(n-2)", "O(2ⁿ)", "Each call branches twice with no memoisation."),
  b("b7", "seen = set()\nfor x in a:\n    if x in seen: return True\n    seen.add(x)", "O(n)", "Set lookups are O(1) on average."),
  b("b8", "for i in range(n):\n    for j in range(i+1, n):\n        check(a[i], a[j])", "O(n²)", "About n²/2 pairs is still quadratic."),
  b("b9", "lo, hi = 0, n-1\nwhile lo <= hi:\n    mid = (lo+hi)//2\n    ...", "O(log n)", "Binary search halves the range."),
  b("b10", "for i in range(n):\n    j = bisect_left(tails, a[i])", "O(n log n)", "n binary searches."),
  b("b11", "for i in range(n):\n    for j in range(5):\n        work(i, j)", "O(n)", "The inner loop is a constant 5."),
  b("b12", "i = 1\nwhile i < n:\n    i *= 3", "O(log n)", "i triples each time: log base 3 of n."),
  b("b13", "heap = []\nfor x in a:\n    heappush(heap, x)", "O(n log n)", "n pushes of log n each."),
  b("b14", "s = ''\nfor c in chars:\n    s = s + c   # strings are immutable", "O(n²)", "Each + copies the whole string so far."),
  b("b15", "count = {}\nfor w in words:\n    count[w] = count.get(w, 0) + 1", "O(n)", "One dictionary update per word."),
  b("b16", "def subsets(i):\n    if i == n: return\n    subsets(i+1)  # skip\n    subsets(i+1)  # take", "O(2ⁿ)", "Two choices for each of n items."),
  b("b17", "for row in grid:      # n rows\n    for cell in row:  # n columns\n        visit(cell)", "O(n²)", "Every cell of an n×n grid."),
  b("b18", "x = a[0]\ny = a[-1]\nreturn x + y", "O(1)", "Fixed work, whatever n is."),
];

// Each answer below was produced by running the snippet with Python 3.
const o = (id: string, code: string, options: string[], answer: number, why: string): QfItem =>
  ({ id, prompt: "What does this print?", code, options, answer, why });

const output: QfItem[] = [
  o("o1", "a = [1, 2, 3]\nb = a\nb.append(4)\nprint(len(a))", ["3", "4", "Error", "[1, 2, 3]"], 1, "b is the same list as a, not a copy."),
  o("o2", "print(7 // 2, 7 % 2)", ["3.5 1", "3 1", "4 1", "3 0"], 1, "// is floor division; % is the remainder."),
  o("o3", "print([i * i for i in range(4)])", ["[1, 4, 9, 16]", "[0, 1, 4, 9]", "[0, 1, 2, 3]", "[0, 2, 4, 6]"], 1, "range(4) is 0, 1, 2, 3."),
  o("o4", "s = 'interview'\nprint(s[::-1][:3])", ["int", "wei", "wiv", "vie"], 1, "Reversed: 'weivretni', first three: 'wei'."),
  o("o5", "d = {'a': 1}\nprint(d.get('b', 0) + d['a'])", ["1", "0", "KeyError", "None"], 0, ".get returns the default 0 for a missing key."),
  o("o6", "x = [3, 1, 2]\ny = sorted(x)\nprint(x[0], y[0])", ["1 1", "3 1", "3 3", "1 3"], 1, "sorted() returns a new list; x is unchanged."),
  o("o7", "print(len({1, 2, 2, 3, 3, 3}))", ["6", "3", "1", "Error"], 1, "A set keeps unique values only."),
  o("o8", "def f(n):\n    return 1 if n == 0 else n * f(n - 1)\nprint(f(5))", ["15", "120", "25", "5"], 1, "5! = 120."),
  o("o9", "a = [0] * 3\na[1] += 5\nprint(a)", ["[0, 5, 0]", "[5, 5, 5]", "[0, 0, 0]", "[5, 0, 0]"], 0, "Integers are immutable, so only index 1 changes."),
  o("o10", "grid = [[0] * 2] * 2\ngrid[0][0] = 1\nprint(grid)", ["[[1, 0], [0, 0]]", "[[1, 0], [1, 0]]", "[[1, 1], [0, 0]]", "Error"], 1, "Both rows are the SAME inner list: a classic trap."),
  o("o11", "print(sum(range(1, 11)))", ["55", "45", "10", "66"], 0, "1 + 2 + … + 10 = 55."),
  o("o12", "st = []\nfor c in '(()':\n    if c == '(':\n        st.append(c)\n    else:\n        st.pop()\nprint(len(st))", ["0", "1", "2", "Error"], 1, "Two opens, one close: one left on the stack."),
  o("o13", "print('-'.join(['a', 'b', 'c']))", ["abc", "a-b-c", "-a-b-c", "['a','b','c']"], 1, "join puts the separator between items."),
  o("o14", "x = 10\ndef f():\n    x = 5\nf()\nprint(x)", ["5", "10", "None", "Error"], 1, "The x inside f is a new local variable."),
  o("o15", "nums = [4, 1, 3]\nnums.sort(reverse=True)\nprint(nums[1])", ["1", "3", "4", "None"], 1, "Sorted descending: [4, 3, 1]."),
  o("o16", "print(bool([]), bool([0]))", ["False False", "False True", "True True", "True False"], 1, "An empty list is falsy; a list with one item is truthy."),
];

const PATTERNS = ["Hash map", "Two pointers", "Sliding window", "Binary search", "BFS / DFS", "Dynamic programming", "Heap", "Stack"];
const p = (id: string, prompt: string, ans: string, why: string): QfItem =>
  ({ id, prompt, options: PATTERNS, answer: PATTERNS.indexOf(ans), why });

const pattern: QfItem[] = [
  p("p1", "Find two numbers in an unsorted array that add up to a target.", "Hash map", "Store each value; look up target − x in O(1)."),
  p("p2", "Find two numbers in a SORTED array that add up to a target, using O(1) extra space.", "Two pointers", "Move the left or right pointer based on the sum."),
  p("p3", "Longest substring with at most k distinct characters.", "Sliding window", "Grow right, shrink left while the window is invalid."),
  p("p4", "Find the first bad version among n versions, with as few checks as possible.", "Binary search", "Versions are sorted good → bad: halve each time."),
  p("p5", "Shortest number of moves for a knight to reach a square on a chessboard.", "BFS / DFS", "BFS finds shortest paths in unweighted graphs."),
  p("p6", "Number of ways to climb n stairs taking 1 or 2 steps.", "Dynamic programming", "ways(n) = ways(n−1) + ways(n−2)."),
  p("p7", "Keep the 10 largest numbers from a stream of millions.", "Heap", "A min-heap of size 10 drops the smallest."),
  p("p8", "Check whether brackets in an expression are balanced.", "Stack", "The most recent open bracket must close first."),
  p("p9", "Count connected groups of land cells in a grid.", "BFS / DFS", "Flood-fill each new island."),
  p("p10", "Maximum sum of any k consecutive elements.", "Sliding window", "Add the new element, drop the old one."),
  p("p11", "Minimum coins to make an amount.", "Dynamic programming", "Best answer for x built from smaller amounts."),
  p("p12", "Next greater element for every item in an array.", "Stack", "A monotonic stack resolves items as bigger ones arrive."),
  p("p13", "Group words that are anagrams of each other.", "Hash map", "Key each word by its sorted letters."),
  p("p14", "Merge k sorted lists into one sorted list.", "Heap", "Always take the smallest head among k lists."),
  p("p15", "Square root of x rounded down, without a math library.", "Binary search", "Search the answer space 0..x."),
  p("p16", "Remove duplicates from a sorted array in place.", "Two pointers", "A slow writer and a fast reader."),
];

export const banks: Record<Game, QfItem[]> = { bigo, output, pattern };
export const GAME_INFO: Record<Game, { title: string; blurb: string }> = {
  bigo: { title: "Big-O Blitz", blurb: "Read the code, call the complexity." },
  output: { title: "Predict the Output", blurb: "Run the code in your head." },
  pattern: { title: "Pattern Spotter", blurb: "Name the technique that cracks it." },
};

export const ROUND_SECONDS = 60;
export const ROUND_SIZE = 10;

// Scoring: 100 per correct answer, up to +50 for speed, and a combo multiplier for streaks.
export function scoreRound(items: QfItem[], answers: { id: string; choice: number; ms: number }[]) {
  let score = 0, combo = 0, correct = 0, bestCombo = 0;
  const results = answers.map((a) => {
    const item = items.find((i) => i.id === a.id);
    const right = !!item && item.answer === a.choice;
    if (right) {
      correct++;
      combo++;
      bestCombo = Math.max(bestCombo, combo);
      const speed = Math.max(0, Math.round(50 * (1 - Math.min(a.ms, 10000) / 10000)));
      score += Math.round((100 + speed) * (1 + Math.min(combo - 1, 4) * 0.25));
    } else combo = 0;
    return { id: a.id, right, answer: item?.answer ?? -1, why: item?.why ?? "" };
  });
  return { score, correct, total: answers.length, bestCombo, results };
}
