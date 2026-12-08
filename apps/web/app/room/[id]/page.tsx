"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import ReactMarkdown from "react-markdown";
import { api, getToken, LANGUAGES, STATUS_LABEL, type LanguageId } from "../../../lib/api";
import { useRequireAuth } from "../../../lib/auth";
import type { EditorHandle } from "../../../components/CodeEditor";
import Scorecard, { type ScorecardData } from "../../../components/Scorecard";
import XRay from "../../../components/XRay";
import { useVoice } from "../../../lib/voice";
import { execute as runInBrowser, runTests, profile as profileInBrowser, preload, supportsBrowser, limitFor } from "../../../lib/engine";
import { profiles } from "../../../lib/profiles";
import { tracerHarness } from "../../../lib/tracer";

// The editor uses browser-only APIs, so it is loaded on the client only.
const CodeEditor = dynamic(() => import("../../../components/CodeEditor"), { ssr: false, loading: () => <div className="editor-wrap" /> });

type Room = {
  startedAt: string;
  id: string; mode: "ai" | "peer"; status: "active" | "ended"; hintsUsed: number; maxHints: number; myRole: "candidate" | "interviewer";
  problem: { slug: string; title: string; difficulty: string; statement: string; starter_code: Record<string, string>; samples: { input: string; expected_output: string }[] };
  members: { id: string; name: string; role: string }[];
  scorecard: ScorecardData | null;
};
type Message = { id: string; sender: string; body: string; author?: string };
type TestRes = { index: number; status: string; hidden: boolean; input?: string; expected?: string; stdout?: string; stderr?: string; timeMs: number };
type Run = { id: string; kind: string; status: string; passed: number; total: number; runtime_ms: number | null; finished_at: string | null; results: { compileOutput: string; tests: TestRes[] } | null };

const COLORS = ["#5b8cff", "#e6a23c", "#3fb27f", "#f05d5e", "#b07cff", "#2ec4c4"];
const colorFor = (s: string) => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function RoomPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useRequireAuth();
  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"problem" | "chat">("problem");
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [language, setLanguage] = useState<LanguageId>("python");
  const [run, setRun] = useState<Run | null>(null);
  const [running, setRunning] = useState(false);
  const [openTest, setOpenTest] = useState(0);
  const [peers, setPeers] = useState<{ name: string; color: string }[]>([]);
  const [conn, setConn] = useState("connecting");
  const [ending, setEnding] = useState(false);
  const [nudge, setNudge] = useState(false);
  const [copied, setCopied] = useState(false);
  const [xray, setXray] = useState<string | null>(null);
  // Where code runs: "browser" on free hosting, "runner" (Docker sandboxes) on a full server.
  const [execMode, setExecMode] = useState<"browser" | "runner">("runner");
  const [engineMsg, setEngineMsg] = useState("");
  const [endMsg, setEndMsg] = useState("");
  useEffect(() => { api("/config").then((c) => setExecMode(c.execution)).catch(() => {}); }, []);
  const browser = execMode === "browser";
  const [now, setNow] = useState(Date.now());
  const voice = useVoice((text) => setDraft((d) => (d ? d + " " : "") + text));
  const spokenIds = useRef(new Set<string>());

  // Warm up the language runtime in the browser (Python downloads once, then is cached).
  useEffect(() => {
    if (!browser || !supportsBrowser(language)) return;
    setEngineMsg(language === "python" ? "Loading Python…" : "");
    preload(language).then(() => setEngineMsg("")).catch((e) => setEngineMsg(`Could not load ${language}: ${e.message}`));
  }, [browser, language]);

  // Interview clock (45 minutes, like a real round).
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  // Read new interviewer messages aloud when the candidate turned that on.
  useEffect(() => {
    for (const m of messages) {
      if (m.sender !== "ai" || spokenIds.current.has(m.id)) continue;
      spokenIds.current.add(m.id);
      if (voice.readAloud && messages.length > 1) voice.speak(m.body);
    }
  }, [messages]); // eslint-disable-line react-hooks/exhaustive-deps
  const editor = useRef<EditorHandle | null>(null);
  const lastSnapshot = useRef("");

  const load = useCallback(async () => {
    try {
      const d = await api<{ room: Room }>(`/rooms/${id}`);
      setRoom(d.room);
    } catch (e: any) {
      if (e.status === 403) {
        try { await api(`/rooms/${id}/join`, { body: {} }); const d = await api<{ room: Room }>(`/rooms/${id}`); setRoom(d.room); }
        catch (e2: any) { setError(e2.message); }
      } else setError(e.message);
    }
  }, [id]);
  useEffect(() => { if (user) load(); }, [user, load]);

  const loadMessages = useCallback(() => api(`/rooms/${id}/messages`).then((d) => setMessages(d.messages)).catch(() => {}), [id]);
  useEffect(() => {
    if (!room || room.status !== "active") return;
    loadMessages();
    const t = setInterval(loadMessages, 3000);
    return () => clearInterval(t);
  }, [room?.status, loadMessages]); // eslint-disable-line react-hooks/exhaustive-deps

  const isCandidate = room?.myRole === "candidate";
  const active = room?.status === "active";

  // Live telemetry for our models (candidate only), plus code snapshots for replay.
  useEffect(() => {
    if (!room || !active || !isCandidate) return;
    const t = setInterval(async () => {
      const ed = editor.current;
      if (!ed) return;
      const code = ed.getCode();
      try {
        const r = await api(`/rooms/${id}/telemetry`, { body: { ...ed.takeTelemetry(), code } });
        if (r.nudged) { setNudge(true); setTab("chat"); loadMessages(); }
      } catch { /* telemetry is best-effort */ }
      if (code !== lastSnapshot.current) {
        lastSnapshot.current = code;
        api(`/rooms/${id}/events`, { body: { events: [{ type: "snapshot", payload: { code, language } }] } }).catch(() => {});
      }
    }, 15000);
    return () => clearInterval(t);
  }, [room?.id, active, isCandidate, id, language, loadMessages]); // eslint-disable-line react-hooks/exhaustive-deps

  // First person in the room sets the language and starter code (shared with everyone through Yjs).
  const onSynced = useCallback(() => {
    const ed = editor.current;
    if (!ed || !room) return;
    const meta = ed.meta;
    if (!meta.get("language")) {
      meta.set("language", "python");
      if (!ed.getCode().trim()) ed.replaceCode(room.problem.starter_code.python ?? "");
    }
    setLanguage(meta.get("language"));
    meta.observe(() => setLanguage(meta.get("language")));
  }, [room]);

  function changeLanguage(l: LanguageId) {
    const ed = editor.current;
    if (!ed || !room) return;
    const current = ed.getCode().trim();
    const isStarter = !current || Object.values(room.problem.starter_code).some((s) => s.trim() === current);
    if (!isStarter && !confirm("Switch language? Your code stays in the editor; you will need to rewrite it.")) return;
    ed.meta.set("language", l);
    if (isStarter) ed.replaceCode(room.problem.starter_code[l] ?? "");
  }

  async function execute(kind: "run" | "submit") {
    const ed = editor.current;
    if (!ed) return;
    setRunning(true);
    setRun(null);
    try {
      const code = ed.getCode();
      if (browser) await preload(language);
      const created = await api(`/rooms/${id}/runs`, { body: { language, code, kind } });
      const { submission } = created;
      if (created.browser) {
        // Run the tests here in the browser, then let the server judge the output.
        const results = await runTests(language, code, created.browser.tests, created.browser.timeLimitMs);
        await api(`/rooms/${id}/runs/${submission.id}/report`, { body: { results } });
      }
      for (let i = 0; i < 160; i++) {
        await sleep(i < 10 ? 300 : 700);
        const d = await api<{ submission: Run }>(`/rooms/${id}/runs/${submission.id}`);
        if (d.submission.finished_at) {
          setRun(d.submission);
          const firstFail = d.submission.results?.tests.findIndex((t) => t.status !== "passed") ?? -1;
          setOpenTest(firstFail >= 0 ? firstFail : 0);
          break;
        }
      }
    } catch (e: any) {
      setRun({ id: "", kind, status: "internal_error", passed: 0, total: 0, runtime_ms: null, finished_at: "", results: { compileOutput: e.message, tests: [] } });
    } finally {
      setRunning(false);
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    setMessages((m) => [...m, { id: "tmp" + Date.now(), sender: room!.myRole, body }]);
    try { await api(`/rooms/${id}/messages`, { body: { body, code: editor.current?.getCode() ?? "" } }); } catch (err: any) { setError(err.message); }
    loadMessages();
  }

  async function hint() {
    try {
      await api(`/rooms/${id}/hints`, { body: { code: editor.current?.getCode() ?? "" } });
      setRoom((r) => (r ? { ...r, hintsUsed: r.hintsUsed + 1 } : r));
      setTab("chat");
      loadMessages();
    } catch (e: any) { setError(e.message); }
  }

  async function end() {
    if (!confirm("End the interview and get your scorecard?")) return;
    setEnding(true);
    try {
      // Flush the last stretch of behaviour and code so the scorecard and replay see all of it.
      const ed = editor.current;
      if (ed && isCandidate) {
        const code = ed.getCode();
        await api(`/rooms/${id}/telemetry`, { body: { ...ed.takeTelemetry(), code } }).catch(() => {});
        await api(`/rooms/${id}/events`, { body: { events: [{ type: "snapshot", payload: { code, language } }] } }).catch(() => {});
      }
      let extra: Record<string, unknown> = {};
      if (browser) {
        // Close the room, then measure your code and the optimal solution in this browser,
        // so both are timed on the same machine.
        const f = await api(`/rooms/${id}/finish`, { body: {} });
        const prof = profiles[f.slug];
        if (prof && f.final && supportsBrowser(f.final.language) && f.sizes.length) {
          await preload(f.final.language);
          const mine = await profileInBrowser(f.final.language, f.final.code, f.sizes, prof.gen, (n) => setEndMsg(`Timing your code on ${n.toLocaleString()} items…`));
          extra.profile = { samples: mine.samples, ...(mine.timedOutAt ? { timedOutAt: mine.timedOutAt } : {}) };
          if (f.reference) {
            await preload("python");
            const ref = await profileInBrowser("python", f.reference, f.sizes, prof.gen, (n) => setEndMsg(`Timing the optimal solution on ${n.toLocaleString()} items…`));
            extra.refProfile = { samples: ref.samples, ...(ref.timedOutAt ? { timedOutAt: ref.timedOutAt } : {}) };
          }
        }
        setEndMsg("Writing your scorecard…");
      }
      await api(`/rooms/${id}/end`, { body: { code: editor.current?.getCode() ?? "", ...extra } });
      await load();
    } catch (e: any) { setError(e.message); }
    setEnding(false);
  }

  if (!user) return null;
  if (error && !room) return <main className="container"><div className="error">{error}</div></main>;
  if (!room) return <main className="container muted">Loading interview…</main>;
  if (room.status === "ended" && room.scorecard) return <Scorecard card={room.scorecard} roomId={room.id} problemTitle={room.problem.title} />;
  if (room.status === "ended") {
    return (
      <main className="container">
        <p className="muted">This interview has ended, but its scorecard was not finished.</p>
        <button className="btn primary" onClick={async () => { await api(`/rooms/${id}/end`, { body: {} }).catch((e) => setError(e.message)); load(); }}>Create the scorecard now</button>
      </main>
    );
  }
  if (ending) {
    return (
      <main className="container" style={{ textAlign: "center", paddingTop: 80 }}>
        <h2>Scoring your interview…</h2>
        {endMsg && <p style={{ fontWeight: 600 }}>{endMsg}</p>}
        <p className="muted">The Big-O Profiler is running your code on growing inputs, the Integrity Guard is reviewing the session, and the AI is writing your feedback.</p>
      </main>
    );
  }

  const tests = run?.results?.tests ?? [];
  const shown = tests[openTest];
  return (
    <div className="room">
      <aside className="left">
        <div className="tabs">
          <button className={tab === "problem" ? "active" : ""} onClick={() => setTab("problem")}>Problem</button>
          <button className={tab === "chat" ? "active" : ""} onClick={() => { setTab("chat"); setNudge(false); }}>
            {room.mode === "ai" ? "AI interviewer" : "Chat"}
          </button>
        </div>
        {tab === "problem" ? (
          <div className="tab-body statement">
            <div className="row" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0, flex: 1 }}>{room.problem.title}</h2>
              <span className={`badge ${room.problem.difficulty}`}>{room.problem.difficulty}</span>
            </div>
            <ReactMarkdown>{room.problem.statement.replace(/\nInput:\n/g, "\n\nInput:\n").replace(/\n(Input|Output):\n([\s\S]*?)(?=\n(?:Output:|$))/g, "\n$1:\n```\n$2\n```")}</ReactMarkdown>
          </div>
        ) : (
          <div className="chat">
            <div className="messages">
              {nudge && <div className="nudge-banner">The Stuck Detector noticed you might be stuck, so your interviewer checked in.</div>}
              {messages.map((m) => (
                <div key={m.id} className={`msg ${m.sender}`}>
                  {m.sender !== "system" && <div className="who">{m.sender === "ai" ? "Interviewer (AI)" : m.author ?? m.sender}</div>}
                  {m.body}
                </div>
              ))}
            </div>
            <form onSubmit={send}>
              {voice.supported && (
                <button type="button" className={`btn ${voice.listening ? "primary" : ""}`} onClick={voice.toggleListen} title="Think aloud: speak instead of typing" aria-label="Voice input">
                  {voice.listening ? "● Listening" : "🎤"}
                </button>
              )}
              <button type="button" className={`btn ${voice.readAloud ? "primary" : ""}`} onClick={voice.toggleReadAloud} title="Read the interviewer's replies aloud" aria-label="Read replies aloud">🔊</button>
              <input className="input" value={draft} onChange={(e) => setDraft(e.target.value)}
                placeholder={room.mode === "ai" ? "Explain your approach, ask a question…" : "Message"} maxLength={2000} />
              <button className="btn primary">Send</button>
            </form>
          </div>
        )}
      </aside>

      <section className="right">
        <div className="toolbar">
          <select className="input" value={language} onChange={(e) => changeLanguage(e.target.value as LanguageId)} aria-label="Language">
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id} disabled={browser && !supportsBrowser(l.id)}>
                {l.label}{browser && !supportsBrowser(l.id) ? " (needs the server runner)" : ""}
              </option>
            ))}
          </select>
          <button className="btn" disabled={running} onClick={() => execute("run")}>▶ Run</button>
          <button className="btn good" disabled={running} onClick={() => execute("submit")}>Submit</button>
          {isCandidate && (
            <button className="btn" onClick={hint} disabled={room.hintsUsed >= room.maxHints} title="Each hint reduces your score">
              💡 Hint ({room.maxHints - room.hintsUsed} left)
            </button>
          )}
          {language === "python" ? (
            <button className="btn" onClick={() => setXray(editor.current?.getCode() ?? "")} title="Watch your code run step by step">🩻 X-Ray</button>
          ) : (
            <button className="btn" disabled title="X-Ray supports Python">🩻 X-Ray</button>
          )}
          <div style={{ flex: 1 }} />
          {(() => {
            const left = 45 * 60 - Math.floor((now - new Date(room.startedAt).getTime()) / 1000);
            const t = Math.abs(left);
            return <span className="timer-ring" style={{ fontSize: 15, color: left < 0 ? "var(--bad)" : left < 300 ? "var(--warn)" : "var(--muted)" }} title="45-minute interview clock">
              ⏱ {left < 0 ? "-" : ""}{Math.floor(t / 60)}:{String(t % 60).padStart(2, "0")}
            </span>;
          })()}
          {room.mode === "peer" && (
            <button className="btn small" onClick={() => { navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? "Link copied" : "Copy invite link"}
            </button>
          )}
          <div className="presence" title={peers.map((p) => p.name).join(", ")}>
            {peers.map((p, i) => <div key={i} className="avatar" style={{ background: p.color }}>{p.name.slice(0, 1).toUpperCase()}</div>)}
          </div>
          <span className="muted" style={{ fontSize: 12 }}><span className="live-dot" style={{ background: conn === "connected" ? "var(--good)" : "var(--warn)" }} /> {conn}</span>
          <button className="btn danger small" onClick={end}>End interview</button>
        </div>

        <CodeEditor
          roomId={room.id}
          token={getToken()}
          user={{ name: user.name, color: colorFor(user.id) }}
          language={language}
          onReady={(h) => { editor.current = h; }}
          onSynced={onSynced}
          onPeers={setPeers}
          onStatus={setConn}
        />

        <div className="output">
          {error && <div className="error" style={{ marginTop: 0 }}>{error}</div>}
          {engineMsg && <p className="muted">{engineMsg}</p>}
          {running && <p className="muted">{browser ? "Running in your browser…" : "Running in the sandbox…"}</p>}
          {!running && !run && <p className="muted">Run checks the sample tests. Submit runs the hidden tests too.</p>}
          {run && (
            <>
              <h3 className={`status-${run.status}`} style={{ marginBottom: 6 }}>
                {STATUS_LABEL[run.status] ?? run.status}
                <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}> · {run.passed}/{run.total} tests{run.runtime_ms != null ? ` · slowest ${run.runtime_ms} ms` : ""}</span>
              </h3>
              {run.results?.compileOutput && <pre className="status-compile_error">{run.results.compileOutput}</pre>}
              <div>
                {tests.map((t, i) => (
                  <span key={i} className="test-pill" onClick={() => setOpenTest(i)} style={i === openTest ? { borderColor: "var(--accent)" } : {}}>
                    <span className={`status-${t.status}`}>●</span> {t.hidden ? `Hidden ${i + 1}` : `Test ${i + 1}`}
                  </span>
                ))}
              </div>
              {shown && (shown.hidden ? (
                <p className="muted" style={{ fontSize: 13 }}>Hidden test: {STATUS_LABEL[shown.status] ?? shown.status} in {shown.timeMs} ms. Hidden inputs are not shown.</p>
              ) : (
                <div className="grid" style={{ gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  <div><div className="muted" style={{ fontSize: 12 }}>Input</div><pre>{shown.input}</pre></div>
                  <div><div className="muted" style={{ fontSize: 12 }}>Expected</div><pre>{shown.expected}</pre></div>
                  <div><div className="muted" style={{ fontSize: 12 }}>Your output</div><pre>{shown.status === "passed" ? shown.expected : shown.stdout || shown.stderr || "(nothing)"}</pre></div>
                </div>
              ))}
              {shown?.stderr && !shown.hidden && <pre className="status-runtime_error">{shown.stderr}</pre>}
            </>
          )}
        </div>
      </section>
      {xray !== null && (
        <XRay roomId={room.id} code={xray} samples={room.problem.samples} onClose={() => setXray(null)}
          runTrace={browser ? async (code, input) => {
            // X-Ray in the browser: run the tracer harness with Python here.
            const r = await runInBrowser("python", tracerHarness(code), input, limitFor("python", 5000));
            if (r.status === "time_limit") throw new Error("Your code took too long to trace. Try a smaller input.");
            try { return JSON.parse(r.stdout.trim().split("\n").pop() ?? ""); } catch { throw new Error(r.stderr || "Could not read the trace"); }
          } : undefined} />
      )}
    </div>
  );
}
