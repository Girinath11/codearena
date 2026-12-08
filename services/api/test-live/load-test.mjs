// Load test: many students pressing Run at the same moment, plus editor sync delay.
//   node services/api/test-live/load-test.mjs [api_url] [collab_url] [concurrent_runs]
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import WebSocket from "ws";

const API = (process.argv[2] ?? "http://localhost:4000") + "/api";
const COLLAB = process.argv[3] ?? "ws://localhost:4000/collab";
const N = Number(process.argv[4] ?? 60);
const SKIP_RUNS = N === 0;
const call = async (path, body, token) => {
  const r = await fetch(API + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json(); if (!r.ok) throw new Error(JSON.stringify(d)); return d;
};
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const CODE = "a=input().split()\nn,t=int(a[0]),int(a[1])\nb=list(map(int,input().split()))\ns={}\nfor j,x in enumerate(b):\n    if t-x in s:\n        print(s[t-x],j);break\n    s[x]=j\n";

// ---- 1. N students run code at once (each in their own room, as in real use) ----
const users = await Promise.all(Array.from({ length: N }, (_, i) => call("/auth/register", { name: `Load ${i}`, email: `load${Date.now()}_${i}@x.com`, password: "password123" })));
const rooms = await Promise.all(users.map((u) => call("/rooms", { problemSlug: "two-sum", mode: "ai" }, u.token).then((d) => ({ token: u.token, id: d.room.id }))));
const t0 = Date.now();
const latencies = await Promise.all(rooms.map(async (r) => {
  const start = Date.now();
  const { submission } = await call(`/rooms/${r.id}/runs`, { language: "python", code: CODE, kind: "run" }, r.token);
  for (;;) {
    await new Promise((res) => setTimeout(res, 100));
    const d = await call(`/rooms/${r.id}/runs/${submission.id}`, null, r.token);
    if (d.submission.finished_at) { if (d.submission.status !== "accepted") throw new Error(d.submission.status); return Date.now() - start; }
  }
}));
const total = (Date.now() - t0) / 1000;
console.log(`${N} simultaneous runs: all accepted in ${total.toFixed(1)} s -> ${(N / total * 60).toFixed(0)} runs/min`);
console.log(`  end-to-end latency p50 ${pct(latencies, 0.5)} ms, p95 ${pct(latencies, 0.95)} ms`);

// ---- 2. Editor sync delay between two people ----
const a = await call("/auth/register", { name: "SyncA", email: `sa${Date.now()}@x.com`, password: "password123" });
const b = await call("/auth/register", { name: "SyncB", email: `sb${Date.now()}@x.com`, password: "password123" });
const { room } = await call("/rooms", { problemSlug: "two-sum", mode: "peer", role: "interviewer" }, a.token);
await call(`/rooms/${room.id}/join`, {}, b.token);
const mk = (t) => { const doc = new Y.Doc(); const p = new WebsocketProvider(COLLAB, room.id, doc, { WebSocketPolyfill: WebSocket, params: { token: t }, disableBc: true }); return { doc, p, text: doc.getText("code") }; };
const A = mk(a.token), B = mk(b.token);
await Promise.all([A, B].map((x) => new Promise((r) => (x.p.synced ? r() : x.p.once("sync", r)))));
const delays = [];
for (let i = 0; i < 100; i++) {
  const got = new Promise((r) => { const h = () => { B.text.unobserve(h); r(); }; B.text.observe(h); });
  const s = performance.now();
  A.text.insert(A.text.length, "x");
  await got;
  delays.push(performance.now() - s);
}
console.log(`editor sync delay over 100 edits: p50 ${pct(delays, 0.5).toFixed(1)} ms, p95 ${pct(delays, 0.95).toFixed(1)} ms`);
A.p.destroy(); B.p.destroy();
process.exit(0);
