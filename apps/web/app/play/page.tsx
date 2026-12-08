"use client";
// Quick Fire: 60-second rounds. 100 points per right answer, up to +50 for speed,
// and a combo multiplier for answers in a row. Explanations right after each answer.
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { useRequireAuth } from "../../lib/auth";

type Game = { id: string; title: string; blurb: string; seconds: number; questions: number };
type Item = { id: string; prompt: string; code?: string; options: string[] };
type Result = { score: number; correct: number; total: number; bestCombo: number; personalBest: number; newBest: boolean; results: { id: string; right: boolean; answer: number; why: string }[] };

const ICON: Record<string, string> = { bigo: "⚡", output: "🔮", pattern: "🧩" };

export default function Play() {
  const { user } = useRequireAuth();
  const [games, setGames] = useState<Game[]>([]);
  const [round, setRound] = useState<{ roundId: string; game: string; seconds: number; items: Item[] } | null>(null);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<{ id: string; choice: number }[]>([]);
  const [feedback, setFeedback] = useState<{ choice: number; right: boolean; answer: number; why: string } | null>(null);
  const [score, setScore] = useState(0);
  const [left, setLeft] = useState(60);
  const [combo, setCombo] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const shownAt = useRef(Date.now());
  const ended = useRef(false);

  useEffect(() => { if (user) api("/learn/quickfire/games").then((d) => setGames(d.games)).catch((e) => setError(e.message)); }, [user]);

  async function start(game: string) {
    setError(""); setResult(null); setAnswers([]); setIdx(0); setCombo(0); setScore(0); setFeedback(null); ended.current = false;
    try {
      const r = await api("/learn/quickfire/start", { body: { game } });
      setRound(r); setLeft(r.seconds); shownAt.current = Date.now();
    } catch (e: any) { setError(e.message); }
  }

  async function finish() {
    if (ended.current || !round) return;
    ended.current = true;
    try { setResult(await api("/learn/quickfire/finish", { body: { roundId: round.roundId } })); window.dispatchEvent(new Event("xp-changed")); }
    catch (e: any) { setError(e.message); }
  }

  // Countdown
  useEffect(() => {
    if (!round || result) return;
    const t = setInterval(() => setLeft((s) => {
      if (s <= 1) { clearInterval(t); finish(); return 0; }
      return s - 1;
    }), 1000);
    return () => clearInterval(t);
  }, [round, result]); // eslint-disable-line react-hooks/exhaustive-deps
  // Answer, see instantly if it was right and why, then move on.
  async function choose(choice: number) {
    if (!round || feedback || ended.current) return;
    const item = round.items[idx];
    setAnswers((a) => [...a, { id: item.id, choice }]);
    try {
      const r = await api("/learn/quickfire/answer", { body: { roundId: round.roundId, id: item.id, choice } });
      setFeedback({ choice, right: r.right, answer: r.answer, why: r.why });
      setCombo(r.combo);
      setScore(r.score);
      setTimeout(() => {
        setFeedback(null);
        shownAt.current = Date.now();
        if (idx + 1 >= round.items.length) finish();
        else setIdx(idx + 1);
      }, r.right ? 700 : 1600);
    } catch (e: any) { setError(e.message); finish(); }
  }

  // Keyboard: 1-8 to answer, for speed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!round || result || feedback) return;
      const n = Number(e.key);
      if (n >= 1 && n <= round.items[idx].options.length) choose(n - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!user) return null;

  // ---- results ----
  if (result && round) {
    return (
      <main className="container" style={{ maxWidth: 820 }}>
        <div className="card pop" style={{ textAlign: "center" }}>
          <div style={{ fontSize: 44 }}>{result.correct >= 8 ? "🏆" : result.correct >= 5 ? "🎉" : "💪"}</div>
          <h1 style={{ marginBottom: 4 }}>{result.score.toLocaleString()} points</h1>
          <p className="muted">{result.correct}/{round.items.length} right · best combo ×{result.bestCombo} · {result.newBest ? "🎊 New personal best!" : `Personal best ${result.personalBest}`}</p>
          <div className="row" style={{ justifyContent: "center" }}>
            <button className="btn primary" onClick={() => start(round.game)}>Play again</button>
            <button className="btn" onClick={() => { setRound(null); setResult(null); }}>Choose another game</button>
          </div>
        </div>
        <h3 style={{ marginTop: 24 }}>Learn from this round</h3>
        {round.items.map((it, k) => {
          const r = result.results.find((x) => x.id === it.id);
          const mine = answers.find((a) => a.id === it.id);
          return (
            <div key={it.id} className="card" style={{ marginBottom: 10 }}>
              <div className="row"><strong style={{ flex: 1 }}>{k + 1}. {it.prompt}</strong><span>{!r ? "⏱ not answered" : r.right ? "✅" : "❌"}</span></div>
              {it.code && <pre>{it.code}</pre>}
              <p style={{ margin: "6px 0 0", fontSize: 14 }}>
                Answer: <strong>{r ? it.options[r.answer] : "–"}</strong>
                {mine && r && !r.right && <span className="muted"> (you chose {it.options[mine.choice]})</span>}
                {r?.why && <span className="muted"> · {r.why}</span>}
              </p>
            </div>
          );
        })}
      </main>
    );
  }

  // ---- playing ----
  if (round) {
    const item = round.items[idx];
    const pct = (left / round.seconds) * 100;
    return (
      <main className="container" style={{ maxWidth: 760 }}>
        <div className="row" style={{ marginBottom: 10 }}>
          <strong style={{ flex: 1 }}>{ICON[round.game]} Question {idx + 1}/{round.items.length}</strong>
          <strong>{score.toLocaleString()} pts</strong>
          {combo > 1 && <span className="combo pop" key={combo}>🔥 combo ×{combo}</span>}
          <span className="timer-ring" style={{ color: left <= 10 ? "var(--bad)" : "var(--text)" }}>{left}s</span>
        </div>
        <div className="level-bar" style={{ marginBottom: 16 }}><div style={{ width: `${pct}%`, transition: "width 1s linear" }} /></div>
        <div className="card pop" key={item.id}>
          <h2 style={{ fontSize: 20 }}>{item.prompt}</h2>
          {item.code && <pre style={{ fontSize: 14 }}>{item.code}</pre>}
          <div style={{ display: "grid", gridTemplateColumns: item.options.length > 4 ? "1fr 1fr" : "1fr", gap: "0 10px" }}>
            {item.options.map((o, k) => (
              <button key={o} className={`qf-option ${feedback && k === feedback.answer ? "right" : ""} ${feedback && k === feedback.choice && !feedback.right ? "wrong" : ""}`} onClick={() => choose(k)}>
                <span className="muted" style={{ marginRight: 8 }}>{k + 1}</span>{o}
              </button>
            ))}
          </div>
          {feedback ? (
            <p className="pop" style={{ margin: "8px 0 0", fontWeight: 600, color: feedback.right ? "var(--good)" : "var(--bad)" }}>
              {feedback.right ? "✓ Correct! " : "✗ Not quite. "}<span className="muted" style={{ fontWeight: 400 }}>{feedback.why}</span>
            </p>
          ) : (
            <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>Tip: press 1–{item.options.length} on your keyboard for speed.</p>
          )}
        </div>
      </main>
    );
  }

  // ---- choose a game ----
  return (
    <main className="container">
      <h1>⚡ Quick Fire</h1>
      <p className="muted">60 seconds. 10 questions. Points for speed, bonuses for combos. Every round ends with the explanations, so you learn as you play.</p>
      {error && <div className="error">{error}</div>}
      <div className="features">
        {games.map((g) => (
          <button key={g.id} className="card tile-link" style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit" }} onClick={() => start(g.id)}>
            <div style={{ fontSize: 34 }}>{ICON[g.id]}</div>
            <h3>{g.title}</h3>
            <p className="muted" style={{ margin: "0 0 12px" }}>{g.blurb}</p>
            <span className="btn primary small">Play · {g.seconds}s</span>
          </button>
        ))}
      </div>
    </main>
  );
}
