"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "../../lib/api";
import { useRequireAuth } from "../../lib/auth";

type Problem = { slug: string; title: string; difficulty: string; tags: string[] };
type Session = { id: string; mode: string; status: string; role: string; started_at: string; problem_title: string; difficulty: string; overall: number | null };
type Stats = { interviews: number; avg_overall: number | null; avg_complexity: number | null; avg_communication: number | null };
type Readiness = { readiness: number; low: number; high: number; level: string; confidence: string; interviews: number } | null;
type Progress = { xp: number; level: number; levelStart: number; levelEnd: number; streak: number; activeToday: boolean; badges: { id: string; icon: string; name: string; desc: string; earned: boolean }[] };
type Rec = { slug: string; title: string; difficulty: string; chance: number; reason: string } | null;
type Mastery = { tag: string; score: number; attempts: number }[];
type Leader = { rank: number; name: string; xp: number; you: boolean }[];

export default function Dashboard() {
  const { user } = useRequireAuth();
  const router = useRouter();
  const [problems, setProblems] = useState<Problem[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [readiness, setReadiness] = useState<Readiness>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [rec, setRec] = useState<Rec>(null);
  const [mastery, setMastery] = useState<Mastery>([]);
  const [daily, setDaily] = useState<Problem | null>(null);
  const [leaders, setLeaders] = useState<Leader>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    api("/problems").then((d) => setProblems(d.problems)).catch((e) => setError(e.message));
    api("/me/sessions").then((d) => setSessions(d.sessions)).catch(() => {});
    api("/me/stats").then((d) => setStats(d.stats)).catch(() => {});
    api("/me/readiness").then((d) => setReadiness(d.readiness)).catch(() => {});
    api("/learn/progress").then((d) => setProgress(d.progress)).catch(() => {});
    api("/learn/recommend").then((d) => { setRec(d.recommend); setMastery(d.mastery); }).catch(() => {});
    api("/learn/daily").then((d) => setDaily(d.daily)).catch(() => {});
    api("/learn/leaderboard").then((d) => setLeaders(d.leaderboard)).catch(() => {});
  }, [user]);

  async function start(slug: string, mode: "ai" | "peer") {
    setBusy(slug + mode);
    try {
      const d = await api("/rooms", { body: { problemSlug: slug, mode, role: mode === "ai" ? "candidate" : "interviewer" } });
      router.push(`/room/${d.room.id}`);
    } catch (e: any) {
      setError(e.message);
      setBusy("");
    }
  }

  if (!user) return null;
  const pct = progress ? Math.round(((progress.xp - progress.levelStart) / Math.max(1, progress.levelEnd - progress.levelStart)) * 100) : 0;
  return (
    <main className="container">
      {/* ---- level and streak ---- */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ flexWrap: "wrap", gap: 20 }}>
          <div style={{ flex: "1 1 300px" }}>
            <h1 style={{ marginBottom: 4 }}>Hi {user.name.split(" ")[0]} 👋</h1>
            {progress && (
              <>
                <div className="row" style={{ justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
                  <strong>Level {progress.level}</strong>
                  <span className="muted">{progress.xp} / {progress.levelEnd} XP to level {progress.level + 1}</span>
                </div>
                <div className="level-bar"><div style={{ width: `${pct}%` }} /></div>
              </>
            )}
          </div>
          <div style={{ textAlign: "center", minWidth: 110 }}>
            <div style={{ fontSize: 34 }}>{progress?.streak ? "🔥" : "🌱"}</div>
            <strong>{progress?.streak ?? 0}-day streak</strong>
            <div className="muted" style={{ fontSize: 12 }}>{progress?.activeToday ? "Done for today ✓" : "Practise today to keep it"}</div>
          </div>
          <div style={{ textAlign: "center", minWidth: 150 }} title="Bayesian IRT model: chance of clearing a typical medium interview problem, with its plausible range">
            <div style={{ fontSize: 30, fontWeight: 800, color: "var(--accent)" }}>{readiness ? `${readiness.readiness}%` : "–"}</div>
            <strong>Placement readiness</strong>
            <div className="muted" style={{ fontSize: 12 }}>{readiness ? `range ${readiness.low}–${readiness.high}% · ${readiness.level}` : "Finish an interview to see it"}</div>
          </div>
        </div>
      </section>
      {error && <div className="error">{error}</div>}

      {/* ---- what to do next ---- */}
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", marginBottom: 16 }}>
        {rec && (
          <div className="card" style={{ borderColor: "var(--accent)" }}>
            <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".05em" }}>🎯 Recommended for you</div>
            <h3 style={{ margin: "6px 0" }}>{rec.title} <span className={`badge ${rec.difficulty}`}>{rec.difficulty}</span></h3>
            <p className="muted" style={{ fontSize: 13, margin: "0 0 12px" }}>{rec.reason}</p>
            <button className="btn primary small" disabled={!!busy} onClick={() => start(rec.slug, "ai")}>Start AI interview</button>
          </div>
        )}
        {daily && (
          <div className="card">
            <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".05em" }}>📅 Daily challenge · +100 XP</div>
            <h3 style={{ margin: "6px 0" }}>{daily.title} <span className={`badge ${daily.difficulty}`}>{daily.difficulty}</span></h3>
            <p className="muted" style={{ fontSize: 13, margin: "0 0 12px" }}>Everyone gets the same problem today. Solve it fully for bonus XP.</p>
            <button className="btn small" disabled={!!busy} onClick={() => start(daily.slug, "ai")}>Take the challenge</button>
          </div>
        )}
        <Link href="/play" className="card tile-link" style={{ background: "var(--accent-2-soft)", borderColor: "var(--accent-2)" }}>
          <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".05em", color: "var(--accent-2)" }}>⚡ Quick Fire · 60 seconds</div>
          <h3 style={{ margin: "6px 0" }}>Train your instincts</h3>
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>Big-O Blitz, Predict the Output, Pattern Spotter. Combos, speed bonus, leaderboard.</p>
        </Link>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)" }}>
        <section className="card">
          <h3>Problems</h3>
          {problems.map((p) => (
            <div key={p.slug} className="problem-row">
              <span className="title">{p.title}{daily?.slug === p.slug && <span className="badge" style={{ marginLeft: 8 }}>today</span>}</span>
              <span className={`badge ${p.difficulty}`}>{p.difficulty}</span>
              <button className="btn small primary" disabled={!!busy} onClick={() => start(p.slug, "ai")}>
                {busy === p.slug + "ai" ? "Opening…" : "AI interview"}
              </button>
              <button className="btn small" disabled={!!busy} onClick={() => start(p.slug, "peer")} title="You interview a friend: share the room link">
                Peer room
              </button>
            </div>
          ))}
        </section>

        <div className="grid" style={{ alignContent: "start" }}>
          {progress && (
            <section className="card">
              <h3>Badges <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>{progress.badges.filter((b) => b.earned).length}/{progress.badges.length}</span></h3>
              <div className="badges">
                {progress.badges.map((b) => (
                  <div key={b.id} className={`badge-card ${b.earned ? "" : "locked"}`} title={b.desc}>
                    <span className="icon">{b.icon}</span>{b.name}
                  </div>
                ))}
              </div>
            </section>
          )}
          {!!mastery.length && (
            <section className="card">
              <h3>Topic mastery</h3>
              {mastery.map((m) => (
                <div key={m.tag} className="metric" style={{ gridTemplateColumns: "120px 1fr 40px" }}>
                  <span className="muted">{m.tag}</span>
                  <div className="bar"><div style={{ width: `${m.score}%`, background: m.score >= 70 ? "var(--good)" : m.score >= 50 ? "var(--warn)" : "var(--bad)" }} /></div>
                  <strong>{m.score}</strong>
                </div>
              ))}
            </section>
          )}
          <section className="card">
            <h3>This week&apos;s leaderboard</h3>
            {!leaders.length && <p className="muted">No one yet. Be the first!</p>}
            <table className="table"><tbody>
              {leaders.map((l) => (
                <tr key={l.rank} className={l.you ? "hl" : ""}>
                  <td style={{ width: 36 }}>{l.rank <= 3 ? ["🥇", "🥈", "🥉"][l.rank - 1] : l.rank}</td>
                  <td>{l.name}{l.you ? " (you)" : ""}</td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{l.xp} XP</td>
                </tr>
              ))}
            </tbody></table>
          </section>
          <section className="card">
            <h3>Your interviews</h3>
            {!sessions.length && <p className="muted">No interviews yet.</p>}
            <table className="table"><tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td><Link href={`/room/${s.id}`}>{s.problem_title}</Link><div className="muted" style={{ fontSize: 12 }}>{s.mode === "ai" ? "AI" : "Peer"} · {s.role} · {new Date(s.started_at).toLocaleDateString()}</div></td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{s.overall ?? (s.status === "active" ? <span className="badge">live</span> : "–")}</td>
                </tr>
              ))}
            </tbody></table>
            {stats && stats.interviews > 0 && <p className="muted" style={{ fontSize: 12 }}>Average {stats.avg_overall} · complexity {stats.avg_complexity}/10 · communication {stats.avg_communication}/10</p>}
          </section>
        </div>
      </div>
    </main>
  );
}
