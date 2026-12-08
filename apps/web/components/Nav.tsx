"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { api } from "../lib/api";

export default function Nav() {
  const { user, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const path = usePathname();
  const [prog, setProg] = useState<{ level: number; xp: number; streak: number } | null>(null);

  // Refresh XP whenever the page changes (after an interview or a Quick Fire round).
  useEffect(() => {
    if (!user) return;
    const load = () => api("/learn/progress").then((d) => setProg(d.progress)).catch(() => {});
    load();
    window.addEventListener("xp-changed", load);
    return () => window.removeEventListener("xp-changed", load);
  }, [user, path]);

  return (
    <nav className="nav">
      <Link href={user ? "/dashboard" : "/"} className="brand">Code<span>Arena</span></Link>
      <div className="spacer" />
      {user ? (
        <>
          <Link className="link" href="/dashboard">Dashboard</Link>
          <Link className="link" href="/play">⚡ Quick Fire</Link>
          {(user.role === "coordinator" || user.role === "admin") && <Link className="link" href="/college">Placement cell</Link>}
          {prog && (
            <span className="xp-pill" title={`${prog.xp} XP`}>
              Lv {prog.level} · {prog.xp} XP{prog.streak > 0 ? ` · 🔥 ${prog.streak}` : ""}
            </span>
          )}
          <span className="muted">{user.name.split(" ")[0]}</span>
        </>
      ) : (
        <>
          <Link className="link" href="/login">Sign in</Link>
          <Link className="btn primary small" href="/register">Get started</Link>
        </>
      )}
      <button className="theme-toggle" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title="Light / dark">
        {theme === "dark" ? "☀️" : "🌙"}
      </button>
      {user && <button className="btn small" onClick={signOut}>Sign out</button>}
    </nav>
  );
}
