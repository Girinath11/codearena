// End-to-end check against a running stack: sign up, open AI interviews, run and
// submit code, use a hint, send telemetry, end, and read the scorecards.
//   node scripts/e2e.mjs [http://localhost:4000]
const API = (process.argv[2] ?? "http://localhost:4000") + "/api";
let token = "";

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); console.log("  ✓", msg); };

async function waitRun(roomId, id) {
  for (let i = 0; i < 120; i++) {
    const { submission } = await call("GET", `/rooms/${roomId}/runs/${id}`);
    if (submission.finished_at) return submission;
    await sleep(250);
  }
  throw new Error("run did not finish");
}

const FAST = `import sys
def main():
    data = sys.stdin.read().split()
    n, t = int(data[0]), int(data[1])
    a = list(map(int, data[2:2+n]))
    seen = {}
    for j, x in enumerate(a):
        if t - x in seen:
            print(seen[t - x], j); return
        if x not in seen: seen[x] = j
main()
`;
const SLOW = `import sys
data = sys.stdin.read().split()
n, t = int(data[0]), int(data[1])
a = list(map(int, data[2:2+n]))
for i in range(n):
    for j in range(i+1, n):
        if a[i] + a[j] == t:
            print(i, j); sys.exit()
`;

async function interview(label, code, extra = async () => {}) {
  console.log(`\n${label}`);
  const { room } = await call("POST", "/rooms", { problemSlug: "two-sum", mode: "ai" });
  const r = await call("GET", `/rooms/${room.id}`);
  ok(r.room.problem.samples.length === 2, "room shows only the 2 sample tests");
  await call("POST", `/rooms/${room.id}/messages`, { body: "I'll use a hash map, O(n) time and O(n) space.", code });
  const run = await call("POST", `/rooms/${room.id}/runs`, { language: "python", code, kind: "run" });
  const s1 = await waitRun(room.id, run.submission.id);
  ok(s1.status === "accepted" && s1.passed === 2, `sample run accepted (${s1.passed}/${s1.total})`);
  await extra(room.id, code);
  const sub = await call("POST", `/rooms/${room.id}/runs`, { language: "python", code, kind: "submit" });
  const s2 = await waitRun(room.id, sub.submission.id);
  console.log(`  submit: ${s2.status} ${s2.passed}/${s2.total}, slowest test ${s2.runtime_ms} ms`);
  const t0 = Date.now();
  const { scorecard } = await call("POST", `/rooms/${room.id}/end`, { code });
  console.log(`  scorecard in ${Date.now() - t0} ms: overall ${scorecard.overall}, complexity ${scorecard.complexity}/10`);
  console.log(`  measured: ${scorecard.analysis.complexity?.final} (static ${scorecard.analysis.complexity?.static}), integrity ${scorecard.analysis.integrity?.level}`);
  console.log(`  ${scorecard.analysis.complexity?.explanation}`);
  return { s2, scorecard };
}

(async () => {
  const email = `test${Date.now()}@example.com`;
  const reg = await call("POST", "/auth/register", { name: "Test Student", email, password: "password123", college: "Test College" });
  token = reg.token;
  ok(!!token, "registered and got a token");
  const { problems } = await call("GET", "/problems");
  ok(problems.length >= 12, `${problems.length} problems listed`);

  const fast = await interview("Interview 1: optimal hash-map solution", FAST, async (roomId, code) => {
    const h = await call("POST", `/rooms/${roomId}/hints`, { code });
    ok(h.level === 1 && h.remaining === 2, "hint ladder gives level 1 of 3");
    const t = await call("POST", `/rooms/${roomId}/telemetry`, {
      activity: { idle_seconds: 160, edits_per_min: 3, delete_ratio: 0.6, code_growth_chars: -20 },
      signals: [{ type: "typing", chars: 120, ms: 30000, t: Date.now() }], code,
    });
    ok(t.stuck !== null, `stuck detector scored the window: p=${t.stuck}, nudged=${t.nudged}`);
  });
  ok(fast.s2.status === "accepted", "optimal solution passes all hidden tests");
  ok(fast.scorecard.analysis.complexity.final === "O(n)", "profiler measures O(n)");

  const slow = await interview("Interview 2: brute-force O(n^2) solution, pasted", SLOW, async (roomId, code) => {
    await call("POST", `/rooms/${roomId}/telemetry`, {
      activity: { idle_seconds: 5, edits_per_min: 30, delete_ratio: 0.1, code_growth_chars: 300 },
      signals: [{ type: "blur", ms: 95000, t: Date.now() - 10000 }, { type: "paste", chars: code.length, t: Date.now() - 5000 }], code,
    });
  });
  ok(["O(n^2)", "O(n^3)"].includes(slow.scorecard.analysis.complexity.final), "profiler catches the quadratic solution");
  ok(slow.scorecard.analysis.integrity.level !== "low", `integrity guard flags the paste (${slow.scorecard.analysis.integrity.level})`);
  ok(slow.scorecard.overall < fast.scorecard.overall, "brute force scores lower than optimal");

  const { readiness } = await call("GET", "/me/readiness");
  ok(readiness && readiness.interviews === 2, `readiness model: ${readiness.readiness}% (${readiness.level})`);
  const { sessions } = await call("GET", "/me/sessions");
  ok(sessions.length === 2, "dashboard lists both interviews");
  console.log("\nALL CHECKS PASSED");
})().catch((e) => { console.error(e.message); process.exit(1); });
