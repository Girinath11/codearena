// Optimal reference solutions (Python). The Race vs Optimal measures these with the
// same Big-O Profiler as the candidate's code, so both curves are measured the same way.
// Each one is checked against every test case in test/references.test.ts.

export const referenceSolutions: Record<string, string> = {
  "two-sum": `import sys
d = sys.stdin.read().split()
n, t = int(d[0]), int(d[1])
seen = {}
for j in range(n):
    x = int(d[2 + j])
    if t - x in seen:
        print(seen[t - x], j)
        break
    if x not in seen:
        seen[x] = j
`,
  "valid-parentheses": `import sys
s = sys.stdin.readline().strip()
pair = {')': '(', ']': '[', '}': '{'}
st = []
ok = True
for c in s:
    if c in pair:
        if not st or st.pop() != pair[c]:
            ok = False
            break
    else:
        st.append(c)
print("true" if ok and not st else "false")
`,
  "maximum-subarray": `import sys
d = sys.stdin.read().split()
a = list(map(int, d[1:1 + int(d[0])]))
cur = best = a[0]
for x in a[1:]:
    cur = max(x, cur + x)
    best = max(best, cur)
print(best)
`,
  "best-time-to-buy-and-sell-stock": `import sys
d = sys.stdin.read().split()
lo, best = float("inf"), 0
for p in map(int, d[1:1 + int(d[0])]):
    if p < lo:
        lo = p
    elif p - lo > best:
        best = p - lo
print(best)
`,
  "longest-substring-without-repeating": `import sys
s = sys.stdin.readline().strip()
last = {}
left = best = 0
for i, c in enumerate(s):
    if last.get(c, -1) >= left:
        left = last[c] + 1
    last[c] = i
    if i - left + 1 > best:
        best = i - left + 1
print(best)
`,
  "climbing-stairs": `n = int(input())
a, b = 1, 1
for _ in range(2, n + 1):
    a, b = b, a + b
print(b)
`,
  "binary-search": `import sys
d = sys.stdin.read().split()
n, t = int(d[0]), int(d[1])
a = d[2:2 + n]
lo, hi = 0, n - 1
ans = -1
while lo <= hi:
    mid = (lo + hi) // 2
    v = int(a[mid])
    if v == t:
        ans = mid
        break
    if v < t:
        lo = mid + 1
    else:
        hi = mid - 1
print(ans)
`,
  "merge-intervals": `import sys
d = sys.stdin.read().split()
n = int(d[0])
iv = sorted((int(d[1 + 2 * i]), int(d[2 + 2 * i])) for i in range(n))
out = []
for s, e in iv:
    if out and s <= out[-1][1]:
        if e > out[-1][1]:
            out[-1][1] = e
    else:
        out.append([s, e])
print("\\n".join(f"{s} {e}" for s, e in out))
`,
  "number-of-islands": `import sys
d = sys.stdin.read().split()
R, C = int(d[0]), int(d[1])
g = [bytearray(row, "ascii") for row in d[2:2 + R]]
count = 0
for i in range(R):
    for j in range(C):
        if g[i][j] == 49:
            count += 1
            g[i][j] = 48
            st = [(i, j)]
            while st:
                x, y = st.pop()
                for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if 0 <= nx < R and 0 <= ny < C and g[nx][ny] == 49:
                        g[nx][ny] = 48
                        st.append((nx, ny))
print(count)
`,
  "kth-largest-element": `import sys, heapq
d = sys.stdin.read().split()
n, k = int(d[0]), int(d[1])
print(heapq.nlargest(k, map(int, d[2:2 + n]))[-1])
`,
  "coin-change": `import sys
d = sys.stdin.read().split()
n, amount = int(d[0]), int(d[1])
coins = list(map(int, d[2:2 + n]))
INF = amount + 1
dp = [0] + [INF] * amount
for x in range(1, amount + 1):
    b = INF
    for c in coins:
        if c <= x and dp[x - c] + 1 < b:
            b = dp[x - c] + 1
    dp[x] = b
print(dp[amount] if dp[amount] <= amount else -1)
`,
  "longest-increasing-subsequence": `import sys
from bisect import bisect_left
d = sys.stdin.read().split()
tails = []
for x in map(int, d[1:1 + int(d[0])]):
    i = bisect_left(tails, x)
    if i == len(tails):
        tails.append(x)
    else:
        tails[i] = x
print(len(tails))
`,
};
