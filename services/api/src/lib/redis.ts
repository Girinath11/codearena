import { Redis } from "ioredis";
import { config } from "../config.js";

// Key-value store used for rate limits, caches and short-lived game state.
// With REDIS_URL set (Docker / multi-server deploy) it is Redis; without it
// (free single-server hosting) an in-memory store with the same commands is used.

export interface KV {
  get(key: string): Promise<string | null>;
  getdel(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: (string | number)[]): Promise<"OK" | null>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  lpush(key: string, value: string): Promise<number>;
  ping(): Promise<string>;
}

class MemoryKV implements KV {
  private data = new Map<string, { v: string; exp: number }>();
  private lists = new Map<string, string[]>();
  constructor() {
    setInterval(() => { const now = Date.now(); for (const [k, e] of this.data) if (e.exp && e.exp < now) this.data.delete(k); }, 60_000).unref();
  }
  private live(key: string) {
    const e = this.data.get(key);
    if (!e) return null;
    if (e.exp && e.exp < Date.now()) { this.data.delete(key); return null; }
    return e;
  }
  async get(key: string) { return this.live(key)?.v ?? null; }
  async getdel(key: string) { const v = this.live(key)?.v ?? null; this.data.delete(key); return v; }
  async set(key: string, value: string, ...args: (string | number)[]) {
    let exp = 0, nx = false, keep = false;
    for (let i = 0; i < args.length; i++) {
      const a = String(args[i]).toUpperCase();
      if (a === "EX") exp = Date.now() + Number(args[++i]) * 1000;
      else if (a === "PX") exp = Date.now() + Number(args[++i]);
      else if (a === "NX") nx = true;
      else if (a === "KEEPTTL") keep = true;
    }
    const cur = this.live(key);
    if (nx && cur) return null;
    this.data.set(key, { v: value, exp: keep && cur ? cur.exp : exp });
    return "OK" as const;
  }
  async incr(key: string) {
    const cur = this.live(key);
    const n = (cur ? Number(cur.v) : 0) + 1;
    this.data.set(key, { v: String(n), exp: cur?.exp ?? 0 });
    return n;
  }
  async expire(key: string, seconds: number) {
    const cur = this.live(key);
    if (!cur) return 0;
    cur.exp = Date.now() + seconds * 1000;
    return 1;
  }
  async lpush(key: string, value: string) { const l = this.lists.get(key) ?? []; l.unshift(value); this.lists.set(key, l); return l.length; }
  async ping() { return "PONG"; }
}

export const hasRedis = !!config.redisUrl;
export const redis: KV = hasRedis ? (new Redis(config.redisUrl!, { maxRetriesPerRequest: 3 }) as unknown as KV) : new MemoryKV();

// Queue and channel names shared with the Go runner. Keep them in sync with services/runner.
export const JOB_QUEUE = "codearena:jobs";
export const RESULT_CHANNEL = "codearena:results";
