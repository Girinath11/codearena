// Two collab servers, one client on each: edits must reach both sides through Redis.
//   node test/two-servers.mjs   (needs two API servers sharing Redis on :4001 and :4002, and one on :4000)
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import WebSocket from "ws";

const API = "http://localhost:4000/api";
const j = async (path, body, token) => (await fetch(API + path, {
  method: body ? "POST" : "GET",
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: body ? JSON.stringify(body) : undefined,
})).json();

const a = await j("/auth/register", { name: "Alice", email: `a${Date.now()}@x.com`, password: "password123" });
const b = await j("/auth/register", { name: "Bob", email: `b${Date.now()}@x.com`, password: "password123" });
const { room } = await j("/rooms", { problemSlug: "two-sum", mode: "peer", role: "interviewer" }, a.token);
await j(`/rooms/${room.id}/join`, {}, b.token);

const connect = (port, token) => {
  const doc = new Y.Doc();
  const p = new WebsocketProvider(`ws://localhost:${port}/collab`, room.id, doc, { WebSocketPolyfill: WebSocket, params: { token }, disableBc: true });
  return { doc, p, text: doc.getText("code") };
};
const A = connect(4001, a.token), B = connect(4002, b.token);
const synced = (p) => new Promise((r) => (p.synced ? r() : p.once("sync", r)));
await Promise.all([synced(A.p), synced(B.p)]);

A.text.insert(0, "print('hello from Alice')\n");
B.text.insert(0, "# Bob's comment\n");
await new Promise((r) => setTimeout(r, 800));
const same = A.text.toString() === B.text.toString();
console.log("A:", JSON.stringify(A.text.toString()));
console.log("B:", JSON.stringify(B.text.toString()));
console.log(same && A.text.toString().includes("Alice") && A.text.toString().includes("Bob") ? "PASS: both servers converged" : "FAIL");

// An outsider with no room membership must be rejected.
const c = await j("/auth/register", { name: "Eve", email: `e${Date.now()}@x.com`, password: "password123" });
const ws = new WebSocket(`ws://localhost:4001/collab/${room.id}?token=${c.token}`);
await new Promise((r) => { ws.on("error", () => { console.log("PASS: outsider rejected"); r(); }); ws.on("open", () => { console.log("FAIL: outsider connected"); r(); }); });
A.p.destroy(); B.p.destroy();
process.exit(same ? 0 : 1);
