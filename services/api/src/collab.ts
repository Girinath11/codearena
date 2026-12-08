// Live collaboration, served by the API itself at /collab/<roomId>.
// Speaks the Yjs WebSocket protocol (sync + awareness) so two or more people can
// edit the same code at once. Yjs is a CRDT: every edit has a unique id, so all
// copies merge to the same text with no central lock and no lost keystrokes.
//
// Persistence: the document state is saved in Postgres, so a restart (or a free
// server going to sleep) loses nothing. Scaling: with REDIS_URL set, updates are
// relayed between API instances over Redis pub/sub; without it, one instance serves all.

import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { verifyToken } from "./lib/auth.js";
import { query } from "./db/pool.js";

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const INSTANCE = randomUUID(); // tags our own Redis messages so we skip echoes

type Room = { doc: Y.Doc; awareness: awarenessProtocol.Awareness; conns: Map<WebSocket, Set<number>>; saveTimer?: NodeJS.Timeout };
const rooms = new Map<string, Room>();
const pending = new Map<string, Promise<Room>>();

const pub = config.redisUrl ? new Redis(config.redisUrl) : null;
const sub = config.redisUrl ? new Redis(config.redisUrl) : null;
const channel = (name: string) => `yjs:updates:${name}`;

function send(conn: WebSocket, msg: Uint8Array) {
  if (conn.readyState === WebSocket.OPEN) conn.send(msg, (err) => { if (err) conn.close(); });
}

async function save(name: string, doc: Y.Doc) {
  await query(
    `INSERT INTO yjs_docs (room_id, state, updated_at) VALUES ($1,$2,now())
     ON CONFLICT (room_id) DO UPDATE SET state=EXCLUDED.state, updated_at=now()`,
    [name, Buffer.from(Y.encodeStateAsUpdate(doc))],
  );
}

async function loadRoom(name: string): Promise<Room> {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server itself is not a participant
  const room: Room = { doc, awareness, conns: new Map() };

  const saved = await query(`SELECT state FROM yjs_docs WHERE room_id=$1`, [name]);
  if (saved.rows[0]) Y.applyUpdate(doc, new Uint8Array(saved.rows[0].state), "db");

  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    const msg = encoding.toUint8Array(enc);
    room.conns.forEach((_, c) => send(c, msg));
    if (origin !== "redis" && origin !== "db") {
      pub?.publish(channel(name), Buffer.concat([Buffer.from(INSTANCE), Buffer.from(update)]));
      clearTimeout(room.saveTimer);
      room.saveTimer = setTimeout(() => { save(name, doc).catch((e) => console.error("collab save", e)); }, 1000);
    }
  });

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

  await sub?.subscribe(channel(name));
  rooms.set(name, room);
  return room;
}

// One load per room, even if two people connect at the same moment.
function getRoom(name: string): Promise<Room> {
  const r = rooms.get(name);
  if (r) return Promise.resolve(r);
  let p = pending.get(name);
  if (!p) {
    p = loadRoom(name).finally(() => pending.delete(name));
    pending.set(name, p);
  }
  return p;
}

sub?.on("messageBuffer", (ch: Buffer, data: Buffer) => {
  const name = ch.toString().slice("yjs:updates:".length);
  const room = rooms.get(name);
  if (!room || data.subarray(0, 36).toString() === INSTANCE) return;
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
    clearTimeout(room.saveTimer);
    await save(name, room.doc);
    await sub?.unsubscribe(channel(name));
    room.doc.destroy();
    rooms.delete(name);
  }
}

// Only members of the interview room may connect: the JWT says who you are,
// and the database confirms you are in the room.
async function canJoin(token: string, roomId: string): Promise<boolean> {
  try {
    const user = verifyToken(token);
    const r = await query(`SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2`, [roomId, user.id]);
    return !!r.rowCount;
  } catch {
    return false;
  }
}

export function attachCollab(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  server.on("upgrade", async (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    const m = url.pathname.match(/^\/collab\/([0-9a-f-]{36})$/);
    if (!m || !(await canJoin(url.searchParams.get("token") ?? "", m[1]))) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const roomId = m[1];
    wss.handleUpgrade(req, socket, head, async (conn) => {
      conn.binaryType = "arraybuffer";
      const early: Uint8Array[] = []; // messages that arrive while the room loads
      conn.on("message", (d: ArrayBuffer) => early.push(new Uint8Array(d)));
      const room = await getRoom(roomId);
      room.conns.set(conn, new Set());
      conn.removeAllListeners("message");
      conn.on("message", (d: ArrayBuffer) => { try { onMessage(conn, room, new Uint8Array(d)); } catch { conn.close(); } });
      early.forEach((d) => onMessage(conn, room, d));
      conn.on("close", () => { closeConn(roomId, room, conn).catch(() => {}); });

      let alive = true;
      conn.on("pong", () => { alive = true; });
      const ping = setInterval(() => {
        if (!alive) { conn.terminate(); clearInterval(ping); return; }
        alive = false;
        conn.ping();
      }, 30000);
      conn.on("close", () => clearInterval(ping));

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
}

export const collabStats = () => ({ rooms: rooms.size });
