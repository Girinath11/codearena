"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";

type Sample = { n: number; ms: number };
export type ScorecardData = {
  overall: number; correctness: number; complexity: number; code_quality: number; communication: number; hints_used: number;
  summary: string; strengths: string[]; improvements: string[];
  analysis: {
    complexity?: { measured: string | null; static: string; final: string; optimal: string; agree: boolean; confidence: number; explanation: string; samples: Sample[] };
    race?: { n: number; yoursMs: number; optimalMs: number; times: number; yours: string; optimal: string } | null;
    integrity?: { risk: number; level: string; flags: string[]; stats: { pastedChars: number; typedChars: number; pasteShare: number; blurSeconds: number; maxBurstCps: number } };
  };
};

const color = (v: number) => (v >= 75 ? "var(--good)" : v >= 50 ? "var(--warn)" : "var(--bad)");

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="metric">
      <span className="muted">{label}</span>
      <div className="bar"><div style={{ width: `${value * 10}%` }} /></div>
      <strong>{value}/10</strong>
    </div>
  );
}

// Timing curve measured by the Big-O Profiler.
function TimingChart({ samples }: { samples: Sample[] }) {
  if (samples.length < 2) return null;
  const W = 420, H = 160, pad = 36;
  const maxN = Math.max(...samples.map((s) => s.n)), maxMs = Math.max(...samples.map((s) => s.ms), 1);
  const x = (n: number) => pad + (n / maxN) * (W - pad - 10);
  const y = (ms: number) => H - pad + 8 - (ms / maxMs) * (H - pad - 10);
  const path = samples.map((s, i) => `${i ? "L" : "M"}${x(s.n).toFixed(1)} ${y(s.ms).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Run time against input size">
      <line x1={pad} y1={H - pad + 8} x2={W - 10} y2={H - pad + 8} stroke="var(--line)" />
      <line x1={pad} y1={10} x2={pad} y2={H - pad + 8} stroke="var(--line)" />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" />
      {samples.map((s) => <circle key={s.n} cx={x(s.n)} cy={y(s.ms)} r="3.5" fill="var(--accent)" />)}
      <text x={W - 10} y={H - 6} textAnchor="end" fontSize="11" fill="var(--muted)">input size n (max {maxN.toLocaleString()})</text>
      <text x={pad + 6} y={16} fontSize="11" fill="var(--muted)">{maxMs} ms</text>
    </svg>
  );
}

const fmtMs = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

// Race vs Optimal: both programs measured by the Big-O Profiler, extrapolated to one million inputs.
function Race({ race }: { race: NonNullable<ScorecardData["analysis"]["race"]> }) {
  const [go, setGo] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGo(true), 150); return () => clearTimeout(t); }, []);
  const max = Math.max(race.yoursMs, race.optimalMs, 1);
  // Bars show time on a log scale so a 1000x gap still fits on screen.
  const w = (ms: number) => `${Math.max(8, (Math.log10(ms + 1) / Math.log10(max + 1)) * 100)}%`;
  const verdict = race.times <= 1.3 ? "As fast as the optimal solution. 🏁" : `${race.times}× slower than optimal at this size.`;
  return (
    <div>
      <p className="muted" style={{ fontSize: 13, margin: "0 0 8px" }}>Predicted time for an input of {race.n.toLocaleString()} items</p>
      <div style={{ fontSize: 13, fontWeight: 600 }}>You · {race.yours}</div>
      <div className="race-track"><div className="race-fill" style={{ width: go ? w(race.yoursMs) : "0%", background: race.times <= 1.3 ? "var(--good)" : "var(--accent-2)" }}>{fmtMs(race.yoursMs)}</div></div>
      <div style={{ fontSize: 13, fontWeight: 600 }}>Optimal · {race.optimal}</div>
      <div className="race-track"><div className="race-fill" style={{ width: go ? w(race.optimalMs) : "0%", background: "var(--accent)" }}>{fmtMs(race.optimalMs)}</div></div>
      <p style={{ margin: "8px 0 0", fontWeight: 700 }}>{verdict}</p>
    </div>
  );
}

type TL = { durationSec: number; stuck: { t: number; p: number; nudged: boolean }[]; runs: { t: number; kind: string; status: string; passed: number; total: number }[]; hints: { t: number; level: number }[]; messages: { t: number }[] };

// Thinking Timeline: the whole interview on one line, with the Stuck Detector's reading.
function Timeline({ roomId }: { roomId: string }) {
  const [tl, setTl] = useState<TL | null>(null);
  useEffect(() => { api(`/rooms/${roomId}/timeline`).then((d) => setTl(d.timeline)).catch(() => {}); }, [roomId]);
  if (!tl) return <p className="muted">Loading…</p>;
  const W = 640, H = 150, L = 34, R = 12, T = 14, B = 26;
  const dur = Math.max(tl.durationSec, 60);
  const x = (t: number) => L + (t / dur) * (W - L - R);
  const y = (p: number) => T + (1 - p) * (H - T - B);
  const pts = tl.stuck.map((s) => `${x(s.t).toFixed(1)},${y(s.p).toFixed(1)}`);
  const base = H - B;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Interview timeline with stuck probability, runs and hints">
        <line x1={L} x2={W - R} y1={y(0.7)} y2={y(0.7)} stroke="var(--accent-2)" strokeDasharray="4 4" />
        <text x={W - R} y={y(0.7) - 4} textAnchor="end" fontSize="10" fill="var(--accent-2)">stuck threshold</text>
        <line x1={L} x2={W - R} y1={base} y2={base} stroke="var(--line)" />
        <text x={L - 6} y={y(1) + 4} textAnchor="end" fontSize="10" fill="var(--muted)">100%</text>
        <text x={L - 6} y={base} textAnchor="end" fontSize="10" fill="var(--muted)">0</text>
        {pts.length > 1 && <polygon points={`${x(tl.stuck[0].t)},${base} ${pts.join(" ")} ${x(tl.stuck[tl.stuck.length - 1].t)},${base}`} fill="var(--accent-soft)" />}
        {pts.length > 1 && <polyline points={pts.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2" />}
        {tl.stuck.filter((s) => s.nudged).map((s, i) => <circle key={`n${i}`} cx={x(s.t)} cy={y(s.p)} r="6" fill="none" stroke="var(--accent-2)" strokeWidth="2" />)}
        {tl.runs.map((r, i) => <circle key={`r${i}`} cx={x(r.t)} cy={base} r={r.kind === "submit" ? 6 : 4.5} fill={r.status === "accepted" ? "var(--good)" : "var(--bad)"}><title>{`${r.kind} at ${Math.round(r.t / 60)} min: ${r.status} ${r.passed}/${r.total}`}</title></circle>)}
        {tl.hints.map((h, i) => <path key={`h${i}`} d={`M${x(h.t)} ${base - 18}l6 6l-6 6l-6 -6z`} fill="var(--warn)"><title>{`Hint ${h.level}`}</title></path>)}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => { const sec = Math.round(f * dur); return <text key={f} x={x(f * dur)} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--muted)">{Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}</text>; })}
      </svg>
      <p className="muted" style={{ fontSize: 12, margin: 0 }}>
        Line: Stuck Detector reading · <span style={{ color: "var(--good)" }}>●</span> passed run · <span style={{ color: "var(--bad)" }}>●</span> failed run · <span style={{ color: "var(--warn)" }}>◆</span> hint · <span style={{ color: "var(--accent-2)" }}>○</span> interviewer checked in
      </p>
    </div>
  );
}

// Step through code snapshots saved during the interview.
function Replay({ roomId }: { roomId: string }) {
  const [snaps, setSnaps] = useState<{ ts: string; payload: { code: string; language: string } }[]>([]);
  const [i, setI] = useState(0);
  useEffect(() => {
    api(`/rooms/${roomId}/events`).then((d) => {
      const s = d.events.filter((e: any) => e.type === "snapshot");
      setSnaps(s);
      setI(Math.max(0, s.length - 1));
    }).catch(() => {});
  }, [roomId]);
  if (!snaps.length) return <p className="muted">No replay recorded for this session.</p>;
  const start = new Date(snaps[0].ts).getTime();
  return (
    <div>
      <div className="row">
        <input type="range" min={0} max={snaps.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} style={{ flex: 1 }} aria-label="Replay position" />
        <span className="muted" style={{ fontSize: 13, minWidth: 70 }}>+{Math.round((new Date(snaps[i].ts).getTime() - start) / 1000)}s</span>
      </div>
      <pre style={{ maxHeight: 300 }}>{snaps[i].payload.code}</pre>
    </div>
  );
}

export default function Scorecard({ card, roomId, problemTitle }: { card: ScorecardData; roomId: string; problemTitle: string }) {
  // XP changed: tell the nav bar to refresh.
  useEffect(() => { window.dispatchEvent(new Event("xp-changed")); }, []);
  const cx = card.analysis?.complexity;
  const integ = card.analysis?.integrity;
  const ring = useMemo(() => ({ background: `conic-gradient(${color(card.overall)} ${card.overall * 3.6}deg, var(--panel-2) 0)` }), [card.overall]);
  return (
    <main className="container">
      <h1>Scorecard: {problemTitle}</h1>
      <p className="muted" style={{ marginTop: -6 }}>🩻 Interview X-Ray: what you scored, how fast your code really is, and where you got stuck.</p>
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
        <section className="card">
          <div className="row" style={{ gap: 24 }}>
            <div className="score-ring" style={ring}>
              <div style={{ background: "var(--panel)", width: 96, height: 96, borderRadius: "50%", display: "grid", placeItems: "center" }}>{card.overall}</div>
            </div>
            <p style={{ flex: 1 }}>{card.summary}</p>
          </div>
          <Metric label="Correctness" value={card.correctness} />
          <Metric label="Complexity" value={card.complexity} />
          <Metric label="Code quality" value={card.code_quality} />
          <Metric label="Communication" value={card.communication} />
          <p className="muted" style={{ fontSize: 13 }}>Hints used: {card.hints_used} of 3</p>
          {!!card.strengths.length && (<><h3 style={{ marginTop: 16 }}>Strengths</h3><ul>{card.strengths.map((s) => <li key={s}>{s}</li>)}</ul></>)}
          {!!card.improvements.length && (<><h3>To improve</h3><ul>{card.improvements.map((s) => <li key={s}>{s}</li>)}</ul></>)}
        </section>

        <section className="grid" style={{ alignContent: "start" }}>
          <div className="card model-card">
            <h4>Big-O Profiler</h4>
            {cx ? (
              <>
                <div className="row" style={{ gap: 20, margin: "6px 0 10px" }}>
                  <div><div className="muted" style={{ fontSize: 12 }}>Your code</div><strong style={{ fontSize: 22, color: cx.final === cx.optimal ? "var(--good)" : "var(--warn)" }}>{cx.final}</strong></div>
                  <div><div className="muted" style={{ fontSize: 12 }}>Optimal</div><strong style={{ fontSize: 22 }}>{cx.optimal}</strong></div>
                  <div><div className="muted" style={{ fontSize: 12 }}>Code scan</div><strong style={{ fontSize: 22 }}>{cx.static}</strong></div>
                </div>
                <TimingChart samples={cx.samples} />
                <p className="muted" style={{ fontSize: 13 }}>{cx.explanation}</p>
              </>
            ) : <p className="muted">Submit a solution to have its complexity measured.</p>}
          </div>

          {card.analysis?.race && (
            <div className="card model-card">
              <h4>Race vs Optimal</h4>
              <Race race={card.analysis.race} />
            </div>
          )}

          <div className="card model-card">
            <h4>Integrity Guard</h4>
            {integ ? (
              <>
                <p style={{ margin: "4px 0" }}>Risk: <strong style={{ color: integ.level === "low" ? "var(--good)" : integ.level === "medium" ? "var(--warn)" : "var(--bad)" }}>{integ.level}</strong> ({integ.risk}/100)</p>
                {integ.flags.length ? <ul>{integ.flags.map((f) => <li key={f} style={{ fontSize: 14 }}>{f}</li>)}</ul> : <p className="muted" style={{ fontSize: 14 }}>No unusual editing patterns.</p>}
                <p className="muted" style={{ fontSize: 12 }}>Typed {integ.stats.typedChars} characters, pasted {integ.stats.pastedChars}. Out of the tab {integ.stats.blurSeconds}s.</p>
              </>
            ) : <p className="muted">No data.</p>}
          </div>

          <div className="card model-card">
            <h4>Thinking Timeline</h4>
            <Timeline roomId={roomId} />
          </div>

          <div className="card model-card">
            <h4>Replay</h4>
            <Replay roomId={roomId} />
          </div>
        </section>
      </div>
    </main>
  );
}
