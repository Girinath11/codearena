import Link from "next/link";

const xray = [
  { icon: "🎬", title: "Watch your code run", body: "Step through your own solution line by line. Arrays, maps and variables come alive, and whatever just changed lights up." },
  { icon: "🏁", title: "Race the optimal", body: "We time your code on growing inputs, then race it against the optimal solution at a million items. You see exactly how slow \"slow\" is." },
  { icon: "📈", title: "See where you got stuck", body: "A timeline of the whole interview: every run, every hint, and the moment our Stuck Detector saw you struggling." },
];

const features = [
  { tag: "AI interviewer", title: "Interviews like a real panel", body: "Asks clarifying questions, probes your approach, and gives hints in three levels. Speak your answers out loud with voice mode." },
  { tag: "Quick Fire", title: "Learn in 60-second bursts", body: "Big-O Blitz, Predict the Output and Pattern Spotter. Combos, speed bonuses and a weekly leaderboard." },
  { tag: "Adaptive", title: "Always the right next problem", body: "A Bayesian model of your skill picks problems you have about a 70% chance of solving: the learning sweet spot." },
  { tag: "Our own models", title: "Measured, not guessed", body: "Big-O Profiler, Stuck Detector, Integrity Guard and Readiness: four models we built that measure what other tools guess." },
  { tag: "Live collaboration", title: "Practise with a friend", body: "One editor, live cursors, built on CRDTs like Figma and Google Docs. Send a link and start a peer interview." },
  { tag: "Streaks and badges", title: "Make it a habit", body: "Levels, XP, daily challenges and badges for optimal solutions, no-hint solves and speedruns." },
];

export default function Home() {
  return (
    <main className="container">
      <section className="hero">
        <div className="xp-pill" style={{ marginBottom: 18 }}>New · Interview X-Ray</div>
        <h1>See <em>inside</em> your code.<br />Not just whether it passed.</h1>
        <p>
          Other platforms tell you &quot;accepted&quot; or &quot;wrong answer&quot;. CodeArena shows you <strong>why</strong>: watch your
          code run step by step, race it against the optimal solution, and see the exact moment you got stuck. Then
          sharpen your instincts in 60-second games.
        </p>
        <div className="row" style={{ justifyContent: "center" }}>
          <Link href="/register" className="btn primary">Start free</Link>
          <Link href="/login" className="btn">Sign in</Link>
        </div>
      </section>

      <section className="card" style={{ marginBottom: 24, borderColor: "var(--accent)" }}>
        <div className="feature"><div className="tag">🩻 Interview X-Ray</div></div>
        <div className="features" style={{ marginTop: 8 }}>
          {xray.map((f) => (
            <div key={f.title}>
              <div style={{ fontSize: 30 }}>{f.icon}</div>
              <h3 style={{ fontSize: 17 }}>{f.title}</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="features">
        {features.map((f) => (
          <div key={f.title} className="card feature">
            <div className="tag">{f.tag}</div>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
