// CodeArena collaboration server.
// Speaks the Yjs WebSocket protocol (sync + awareness) so two or more people can
// edit the same code at once. Yjs is a CRDT: every edit has a unique id, so all
// copies merge to the same text with no central lock and no lost keystrokes.
//
// Scaling: each server keeps the rooms its clients are in. Updates are relayed
// between server instances over Redis pub/sub, and the latest document state is
// saved in Redis, so a restart or a second server does not lose the code.

import http from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { Redis } from "ioredis";
import jwt from "jsonwebtoken";

const PORT = Number(process.env.PORT ?? 4001);
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-me";
const API_URL = process.env.API_URL ?? "http://localhost:4000";
const INSTANCE = randomUUID(); // tags our own Redis messages so we skip echoes

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

const pub = new Redis(REDIS_URL);
const sub = new Redis(REDIS_URL);

type Room = { doc: Y.Doc; awareness: awarenessProtocol.Awareness; conns: Map<WebSocket, Set<number>>; saveTimer?: NodeJS.Timeout };
const rooms = new Map<string, Room>();

const stateKey = (name: string) => `yjs:state:${name}`;
const channel = (name: string) => `yjs:updates:${name}`;

function send(conn: WebSocket, msg: Uint8Array) {
  if (conn.readyState === WebSocket.OPEN) conn.send(msg, (err) => { if (err) conn.close(); });
}

async function getRoom(name: string): Promise<Room> {
  const existing = rooms.get(name);
  if (existing) return existing;
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server itself is not a participant
  const room: Room = { doc, awareness, conns: new Map() };
  rooms.set(name, room);

  // Restore the saved document, if any.
  const saved = await pub.getBuffer(stateKey(name));
  if (saved) Y.applyUpdate(doc, new Uint8Array(saved), "redis");

  // Every change: send to local clients, relay to other servers, and schedule a save.
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    const msg = encoding.toUint8Array(enc);
    room.conns.forEach((_, c) => send(c, msg));
    if (origin !== "redis") {
      pub.publish(channel(name), Buffer.concat([Buffer.from(INSTANCE), Buffer.from(update)]));
      clearTimeout(room.saveTimer);
      room.saveTimer = setTimeout(() => {
        pub.set(stateKey(name), Buffer.from(Y.encodeStateAsUpdate(doc)), "EX", 60 * 60 * 24 * 30);
      }, 500);
    }
  });

  // Cursor and presence changes go to every local client.
  awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const changed = added.concat(updated, removed);
    if (origin instanceof WebSocket) {
      const ids = room.conns.get(origin);
      if (ids) { added.forEach((id) => ids.add(id)); removed.forEach((id) => ids.delete(id)); }
    }
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    const msg = encoding.toUint8Array(enc);
    room.conns.forEach((_, c) => send(c, msg));
  });

  await sub.subscribe(channel(name));
  return room;
}

// Updates from other server instances.
sub.on("messageBuffer", (ch: Buffer, data: Buffer) => {
  const name = ch.toString().slice("yjs:updates:".length);
  const room = rooms.get(name);
  if (!room) return;
  if (data.subarray(0, 36).toString() === INSTANCE) return; // our own message
  Y.applyUpdate(room.doc, new Uint8Array(data.subarray(36)), "redis");
});

function onMessage(conn: WebSocket, room: Room, data: Uint8Array) {
  const dec = decoding.createDecoder(data);
  const enc = encoding.createEncoder();
  const type = decoding.readVarUint(dec);
  if (type === MSG_SYNC) {
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.readSyncMessage(dec, enc, room.doc, conn);
    if (encoding.length(enc) > 1) send(conn, encoding.toUint8Array(enc));
  } else if (type === MSG_AWARENESS) {
    awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(dec), conn);
  }
}

async function closeConn(name: string, room: Room, conn: WebSocket) {
  const ids = room.conns.get(conn);
  room.conns.delete(conn);
  if (ids) awarenessProtocol.removeAwarenessStates(room.awareness, [...ids], null);
  if (room.conns.size === 0) {
    // Last person left: save now and free memory.
    clearTimeout(room.saveTimer);
    await pub.set(stateKey(name), Buffer.from(Y.encodeStateAsUpdate(room.doc)), "EX", 60 * 60 * 24 * 30);
    await sub.unsubscribe(channel(name));
    room.doc.destroy();
    rooms.delete(name);
  }
}

// Only members of the interview room may connect: the JWT proves who you are,
// and the API confirms you are in the room. Results are cached for a minute.
const accessCache = new Map<string, number>();
async function canJoin(token: string, roomId: string): Promise<boolean> {
  try { jwt.verify(token, JWT_SECRET); } catch { return false; }
  const key = `${token}:${roomId}`;
  if ((accessCache.get(key) ?? 0) > Date.now()) return true;
  try {
    const res = await fetch(`${API_URL}/api/rooms/${roomId}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return false;
    accessCache.set(key, Date.now() + 60_000);
    return true;
  } catch {
    return false;
  }
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") { res.writeHead(200); res.end(JSON.stringify({ ok: true, rooms: rooms.size })); return; }
  res.writeHead(404); res.end();
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });

server.on("upgrade", async (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  const roomId = url.pathname.replace(/^\/+/, "");
  const token = url.searchParams.get("token") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(roomId) || !(await canJoin(token, roomId))) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, async (conn) => {
    conn.binaryType = "arraybuffer";
    // Hold messages that arrive while the room loads from Redis.
    const early: Uint8Array[] = [];
    conn.on("message", (d: ArrayBuffer) => early.push(new Uint8Array(d)));
    const room = await getRoom(roomId);
    room.conns.set(conn, new Set());
    conn.removeAllListeners("message");
    conn.on("message", (d: ArrayBuffer) => { try { onMessage(conn, room, new Uint8Array(d)); } catch { conn.close(); } });
    early.forEach((d) => onMessage(conn, room, d));
    conn.on("close", () => { closeConn(roomId, room, conn).catch(() => {}); });

    // Keep-alive: drop connections that stop answering pings.
    let alive = true;
    conn.on("pong", () => { alive = true; });
    const ping = setInterval(() => {
      if (!alive) { conn.terminate(); clearInterval(ping); return; }
      alive = false;
      conn.ping();
    }, 30000);
    conn.on("close", () => clearInterval(ping));

    // Start the sync handshake and send current presence.
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, room.doc);
    send(conn, encoding.toUint8Array(enc));
    const states = room.awareness.getStates();
    if (states.size) {
      const a = encoding.createEncoder();
      encoding.writeVarUint(a, MSG_AWARENESS);
      encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]));
      send(conn, encoding.toUint8Array(a));
    }
  });
});

server.listen(PORT, () => console.log(`collab server on :${PORT} (instance ${INSTANCE.slice(0, 8)})`));
