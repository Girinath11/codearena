"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { signIn } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [form, setForm] = useState({ name: "", email: "", password: "", college: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = mode === "login"
        ? { email: form.email, password: form.password }
        : { name: form.name, email: form.email, password: form.password, ...(form.college ? { college: form.college } : {}) };
      const d = await api<{ token: string; user: User }>(`/auth/${mode}`, { body });
      signIn(d.token, d.user);
      const next = params.get("next");
      router.push(next && next.startsWith("/") ? next : "/dashboard");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <div className="card">
        <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
        <form onSubmit={submit}>
          {mode === "register" && (
            <>
              <label htmlFor="name">Full name</label>
              <input id="name" className="input" value={form.name} onChange={set("name")} required minLength={2} />
            </>
          )}
          <label htmlFor="email">Email</label>
          <input id="email" className="input" type="email" value={form.email} onChange={set("email")} required />
          <label htmlFor="password">Password</label>
          <input id="password" className="input" type="password" value={form.password} onChange={set("password")} required minLength={mode === "register" ? 8 : 1} />
          {mode === "register" && (
            <>
              <label htmlFor="college">College (optional, joins your placement-cell dashboard)</label>
              <input id="college" className="input" value={form.college} onChange={set("college")} />
            </>
          )}
          {error && <div className="error">{error}</div>}
          <button className="btn primary" style={{ width: "100%", marginTop: 18 }} disabled={busy}>
            {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>
        <p className="muted" style={{ marginTop: 16, fontSize: 14 }}>
          {mode === "login" ? <>New here? <Link href="/register">Create an account</Link></> : <>Have an account? <Link href="/login">Sign in</Link></>}
        </p>
      </div>
    </main>
  );
}
