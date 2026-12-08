// Small client for the CodeArena API. The token lives in localStorage.

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export const COLLAB_URL = process.env.NEXT_PUBLIC_COLLAB_URL ?? "ws://localhost:4000/collab";

export type User = { id: string; name: string; email: string; role: string; college?: string };

export function getToken(): string {
  if (typeof window === "undefined") return "";
  try { return localStorage.getItem("ca_token") ?? ""; } catch { return ""; }
}
export function setToken(t: string) {
  try { if (t) localStorage.setItem("ca_token", t); else localStorage.removeItem("ca_token"); } catch { /* storage blocked */ }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// The free server sleeps when nobody uses it and takes up to a minute to wake.
// If a request is slow, the page shows a "waking up" notice (see components/WakeNotice).
let slow = 0;
const notifySlow = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("api-slow", { detail: slow })); };

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  const timer = setTimeout(() => { slow++; notifySlow(); }, 3000);
  const res = await fetch(`${API_URL}/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }).finally(() => { clearTimeout(timer); if (slow > 0) { slow = 0; notifySlow(); } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
      setToken("");
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
    throw new ApiError(res.status, data.error ?? "Something went wrong");
  }
  return data as T;
}

export const LANGUAGES = [
  { id: "python", label: "Python 3" },
  { id: "cpp", label: "C++17" },
  { id: "java", label: "Java 21" },
  { id: "javascript", label: "JavaScript" },
] as const;
export type LanguageId = (typeof LANGUAGES)[number]["id"];

export const STATUS_LABEL: Record<string, string> = {
  queued: "Running…",
  accepted: "Accepted",
  wrong_answer: "Wrong answer",
  runtime_error: "Runtime error",
  time_limit: "Time limit exceeded",
  compile_error: "Compile error",
  internal_error: "System error",
  passed: "Passed",
  skipped: "Skipped",
};
