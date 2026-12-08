"use client";
// X-Ray Visualiser: replays your Python code step by step. The current line is
// highlighted, every variable is drawn (arrays as cells, maps as key → value),
// and anything that just changed lights up. Press play and watch it run.

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";

type Val = any;
type Step = { line: number; event: string; func: string; vars: Record<string, Val>; out: number };
type Trace = { steps: Step[]; stdout: string; error: string | null; truncated: boolean };

function Value({ v }: { v: Val }) {
  if (v === null) return <span className="muted">None</span>;
  if (typeof v === "boolean") return <span>{v ? "True" : "False"}</span>;
  if (typeof v === "number") return <strong>{v}</strong>;
  if (typeof v === "string") return <span>&quot;{v}&quot;</span>;
  if (v.__list__) {
    return (
      <div className="cells">
        {v.__list__.map((x: Val, i: number) => (
          <div key={i} className="cell"><sub>{i}</sub>{typeof x === "object" && x !== null ? "…" : String(x)}</div>
        ))}
        {v.len > v.__list__.length && <div className="cell">+{v.len - v.__list__.length}</div>}
      </div>
    );
  }
  if (v.__dict__) {
    return (
      <div>
        {v.__dict__.map(([k, x]: [Val, Val], i: number) => (
          <span key={i} className="kv">{typeof k === "string" ? `"${k}"` : String(k)} → {typeof x === "object" && x !== null ? "…" : String(x)}</span>
        ))}
        {!v.__dict__.length && <span className="muted">{"{ }"}</span>}
      </div>
    );
  }
  if (v.__set__) return <div>{v.__set__.map((x: Val, i: number) => <span key={i} className="kv">{String(x)}</span>)}</div>;
  return <span className="muted">{v.__repr__ ?? JSON.stringify(v)}</span>;
}

export default function XRay({ roomId, code, samples, onClose, runTrace }: {
  roomId: string; code: string; samples: { input: string }[]; onClose: () => void;
  runTrace?: (code: string, input: string) => Promise<Trace>; // set when code runs in the browser
}) {
  const [sample, setSample] = useState(0);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const lines = useMemo(() => code.split("\n"), [code]);

  async function load(idx: number) {
    setLoading(true); setError(""); setTrace(null); setI(0); setPlaying(false);
    try {
      if (runTrace) setTrace(await runTrace(code, samples[idx]?.input ?? ""));
      else setTrace((await api(`/rooms/${roomId}/xray/trace`, { body: { code, sample: idx } })).trace);
    } catch (e: any) { setError(e.message); }
    setLoading(false);
  }
  useEffect(() => { load(0); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!playing || !trace) return;
    timer.current = setInterval(() => {
      setI((x) => { if (x >= trace.steps.length - 1) { setPlaying(false); return x; } return x + 1; });
    }, 1000 / speed);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [playing, speed, trace]);

  const step = trace?.steps[i];
  const prev = trace?.steps[i - 1];
  const changed = (k: string) => !!prev && JSON.stringify(prev.vars[k]) !== JSON.stringify(step?.vars[k]);

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="X-Ray visualiser">
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0, flex: 1 }}>🩻 X-Ray: watch your code run</h2>
          <select className="input" style={{ width: "auto" }} value={sample} onChange={(e) => { const v = Number(e.target.value); setSample(v); load(v); }} aria-label="Sample test">
            {samples.map((_, k) => <option key={k} value={k}>Sample {k + 1}</option>)}
          </select>
          <button className="btn small" onClick={onClose}>Close</button>
        </div>
        {loading && <p className="muted">Running your code in the sandbox and recording every step…</p>}
        {error && <div className="error">{error}</div>}
        {trace && step && (
          <>
            <div className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
              <button className="btn small" onClick={() => setI(0)} aria-label="First step">⏮</button>
              <button className="btn small" onClick={() => setI((x) => Math.max(0, x - 1))} aria-label="Previous step">◀</button>
              <button className="btn small primary" onClick={() => { if (i >= trace.steps.length - 1) setI(0); setPlaying((p) => !p); }}>{playing ? "⏸ Pause" : "▶ Play"}</button>
              <button className="btn small" onClick={() => setI((x) => Math.min(trace.steps.length - 1, x + 1))} aria-label="Next step">▶</button>
              <input type="range" min={0} max={trace.steps.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} style={{ flex: 1, minWidth: 160 }} aria-label="Step" />
              <span className="muted" style={{ fontSize: 13 }}>step {i + 1}/{trace.steps.length}</span>
              <select className="input" style={{ width: "auto", padding: "4px 8px" }} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed">
                {[1, 2, 4, 8, 16].map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </div>
            <div className="xray">
              <div className="xray-code">
                {lines.map((l, k) => (
                  <div key={k} className={k + 1 === step.line ? "cur" : ""}><span className="ln">{k + 1}</span>{l || " "}</div>
                ))}
              </div>
              <div className="vars">
                <div className="muted" style={{ fontSize: 12 }}>
                  {step.func === "<module>" ? "Main program" : `Inside ${step.func}()`} · line {step.line}{step.event === "return" ? " · returning" : step.event === "exception" ? " · ⚠ exception" : ""}
                </div>
                {Object.keys(step.vars).length === 0 && <p className="muted">No variables yet.</p>}
                {Object.entries(step.vars).map(([k, v]) => (
                  <div key={k} className={`var ${changed(k) ? "changed pop" : ""}`}>
                    <div className="name">{k}{v && typeof v === "object" && "len" in v ? ` · len ${v.len}` : ""}</div>
                    <Value v={v} />
                  </div>
                ))}
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>Output so far</div>
                  <pre style={{ minHeight: 34 }}>{(i === trace.steps.length - 1 ? trace.stdout : trace.stdout.slice(0, step.out)) || " "}</pre>
                </div>
              </div>
            </div>
            {trace.error && <div className="error">Your code raised {trace.error}</div>}
            {trace.truncated && <p className="muted" style={{ fontSize: 12 }}>Showing the first {trace.steps.length} steps.</p>}
          </>
        )}
      </div>
    </div>
  );
}
