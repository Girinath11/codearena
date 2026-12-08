"use client";
// Shown while the free server wakes up after sleeping (up to about a minute).
import { useEffect, useState } from "react";

export default function WakeNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setShow((e as CustomEvent).detail > 0);
    window.addEventListener("api-slow", on);
    return () => window.removeEventListener("api-slow", on);
  }, []);
  if (!show) return null;
  return (
    <div role="status" style={{ background: "var(--accent-2-soft)", color: "var(--text)", borderBottom: "1px solid var(--accent-2)", padding: "8px 24px", fontSize: 14, textAlign: "center" }}>
      ☕ Waking up the server. CodeArena runs on free hosting that sleeps when idle, so the first request can take up to a minute.
    </div>
  );
}
