# CodeArena

**Live: [codearena-eight-virid.vercel.app](https://codearena-eight-virid.vercel.app)** (free hosting: the first visit may take up to a minute while the server wakes)

**A live coding interview platform with an AI interviewer and four AI models of our own.**

Two people code together in one editor, run code safely in a sandbox against hidden tests, and get an AI
interviewer that asks questions, gives graded hints and writes a scorecard. Unlike tools that only wrap an
LLM, CodeArena **measures** what it reports: the complexity of your code, when you are stuck, how the code
was written, and how ready you are for real interviews.

## What's inside

| Part | Tech | What it does |
| --- | --- | --- |
| Website | Next.js 15, React 19, TypeScript, CodeMirror 6 | Dashboard, interview room, scorecard with replay, placement-cell view |
| Live editor | Yjs (CRDT) over WebSockets, served by the API at `/collab` | Real-time shared editor with live cursors; documents saved in Postgres; Redis pub/sub relays edits between servers when Redis is configured |
| API | Node.js, Express 5, PostgreSQL, Redis, Zod, JWT | Auth, rooms, problems, runs, AI interviewer, models, scorecards |
| Code runner | Go (standard library only), Docker | Worker pool that runs code in locked-down containers with a warm pool (full-server mode) |
| Browser engine | Pyodide (Python in WebAssembly), Web Workers | Runs code in the user's browser on free hosting; runaway programs are stopped by terminating the worker |
| AI engine | Our own models + LLM router (Claude / GPT) | See below |
| Ops | Docker Compose, Caddy (auto HTTPS), GitHub Actions | One-command deploy, CI with security and end-to-end tests |

## What makes it different: Interview X-Ray

Other platforms say "accepted" or "wrong answer". CodeArena shows **why**:

- **Watch your code run** (`ml/tracer.ts`, `components/XRay.tsx`). Your Python runs in the sandbox under a step
  tracer; the browser replays it like a film, with the current line highlighted, arrays drawn as cells and maps as
  key → value, and changed variables lit up. Play, pause, scrub, 1–16× speed.
- **Race vs Optimal** (`ml/analysis.ts`, `ml/references.ts`). The Big-O Profiler measures your code AND a verified
  optimal solution the same way, then extrapolates both to one million inputs: "your code 9.4 s, optimal 0.5 s".
- **Thinking Timeline.** The whole interview on one line: the Stuck Detector's reading, every run (pass/fail),
  every hint and every interviewer check-in.

## Fun, fast learning

- **Quick Fire** (`learn/quickfire.ts`, `app/play`): 60-second rounds of Big-O Blitz, Predict the Output (every
  answer verified by running Python) and Pattern Spotter. Answers are checked and timed on the server, with instant
  explanations, speed bonuses and combo multipliers.
- **XP, levels, streaks, 10 badges, a daily challenge and a weekly leaderboard** (`routes/learn.ts`).
- **Adaptive next problem.** The Bayesian IRT model picks the unsolved problem you have about a 70% chance of
  solving (the learning sweet spot), weighted towards your weakest topic. Topic mastery is shown per tag.
- **Voice mode**: speak your approach (speech-to-text) and hear the interviewer (text-to-speech), using the browser's own engines.
- **45-minute interview clock**, and a **light theme by default** with a dark mode toggle.

## The hybrid AI engine

Four models we designed and built from scratch, plus the strongest LLMs. Our models produce **measured
facts**; the LLM receives them as ground truth for grading, and our numbers override the LLM where both
measure the same thing.

1. **Big-O Profiler** (`services/api/src/ml/bigO.ts`). It runs the candidate's code on inputs that double in size
   (500 to 512,000), fits `time = a + b·f(n)` by least squares for O(1), O(log n), O(n), O(n log n), O(n²),
   O(n³) and O(2ⁿ), and picks the best fit with an Occam penalty, so a more complex class must beat a simpler
   one by 15%. A timeout at large n counts as evidence of steep growth. A language-agnostic static scan
   (loop nesting, recursion, sorting, halving) is the second opinion. It is hybrid by design: timing decides the
   growth *family*, and the code scan decides O(n) vs O(n log n), which timing noise cannot separate.
   *Result: the brute-force Two Sum was measured as O(n²) with R² = 1.000; the hash-map solution as O(n).*
2. **Stuck Detector** (`ml/nn.ts`, `ml/stuck.ts`). A sequence-aware neural network (13 → 24 → 12 → 1) written from scratch:
   dense layers, ReLU, sigmoid, cross-entropy, backpropagation and Adam, with no ML library. It reads
   behaviour (idle time, typing rate, deletions, failed runs, error streaks, time without progress) every
   15 seconds, plus how it is *changing* across windows (idle trend, new failures, length of a quiet-and-stuck streak). When it fires, the AI interviewer checks in, at most once every 3 minutes.
   Trained on a Markov-chain simulator of candidate behaviour (progressing / thinking / stuck states with
   overlapping signals) until real labelled sessions exist. *Held-out test: AUC 0.992, F1 0.946, accuracy 95.5%
   (up from AUC 0.988 / F1 0.93 before adding sequence features), against F1 0.73 for an "idle over 60 s" rule. These are simulated sessions; retrain on real telemetry (stored in
   the `telemetry` table) with `npm run train:stuck`.*
3. **Integrity Guard** (`ml/integrity.ts`). It flags large pastes, typing faster than humanly possible, bursts far
   above the candidate's *own* typing speed (robust z-score with median and MAD), time spent out of the tab, and pastes right after
   returning. It reports evidence and a risk level, never an accusation.
4. **Readiness model** (`ml/readiness.ts`). Bayesian Item Response Theory (the model behind adaptive tests like
   the GRE). Student skill and problem difficulty are learned *together* from every scorecard, with recency
   weighting (30-day half-life) and an uncertainty range from the Fisher information. Readiness = the chance of
   clearing a typical medium problem, shown with its plausible range. It also drives the adaptive next problem.
5. **LLM router** (`lib/ai.ts`). A fast model for live chat and hints (default Claude Haiku 5.5), the most capable
   model for grading (default Claude Opus 5.5). Provider-agnostic: Anthropic or OpenAI (GPT-6.2 family), set in `.env`. A rule-based `mock` provider lets everything run with no API key.

The interviewer never writes code for the candidate. Hints follow a fixed 3-level ladder
(nudge → hint → approach) stored per problem. The LLM only adapts the wording to the candidate's code, so it
cannot reveal more than the level allows.

## Architecture

```
Browser (Next.js + CodeMirror + Yjs)
   │ HTTPS                         │ WebSocket (Yjs sync + presence)
   ▼                               ▼
Caddy (auto HTTPS) ──► API (Express) ◄── Collab server(s) ──► Redis pub/sub (between servers)
                         │   │  ▲
                         │   │  └── results (pub/sub) ◄─┐
                         │   └──► Redis job queue ──► Go runner workers ──► Docker sandboxes
                         ▼                                    (no network, read-only, 256 MB,
                     PostgreSQL                                1 CPU, pids limit, user nobody)
```

- The API never runs user code. Runs go through a Redis queue to Go workers; results come back over pub/sub,
  so any number of API and runner instances can be added.
- Each job gets a **fresh container**, destroyed afterwards. A warm pool keeps containers pre-started.
- Hidden test inputs never leave the server; the browser only sees pass/fail for them.

## Tested and measured

| Check | Result |
| --- | --- |
| API model unit tests (`npm test`) | 19 passed |
| Reference solutions and Quick Fire answers | all 12 references pass every test case; all 16 output answers verified by Python |
| Runner tests, 4 languages (`go test`) | passed: correct, wrong, crash, infinite loop, compile error |
| Sandbox security (`DOCKER_TEST=1 go test`) | no network, read-only root, memory bomb killed, fork bomb contained, runs as nobody |
| End-to-end API flow (`node scripts/e2e.mjs`) | passed: register → interview → hints → telemetry → submit → profiler → scorecard → readiness |
| Browser test (`python3 scripts/ui_test.py`) | passed, no page errors: interview, X-Ray, scorecard with race and timeline, Quick Fire, dashboard, dark mode, two users editing live |
| Two API servers sharing live edits (`services/api/test-live/two-servers.mjs`) | edits converge through Redis; non-members rejected |
| Free mode in a real browser (`scripts/ui_test.py` against `EXECUTION=browser`) | passed: Python runs in the browser, judged by the server; X-Ray, profiler and race measured in the browser |
| Load test, 2-vCPU machine | ~200 sandboxed runs/min, each in a fresh container; editor sync p95 ~1 ms on a local network |

## Run it on your computer

Needs Docker, Node 22 and Go 1.24.

```bash
cp .env.example .env              # set DOMAIN=localhost for local use
./runner-images/build.sh          # sandbox images, once
docker compose up -d postgres redis
cd services/api    && npm ci && npm run dev      # :4000, also serves the live editor (AI_PROVIDER=mock needs no key)
cd services/runner && go run .                   # RUNNER_MODE=docker by default
cd apps/web        && npm ci && npm run dev      # http://localhost:3000
```

## Deploy

Two ways, same code:

- **Free, no card: [docs/DEPLOY-FREE.md](docs/DEPLOY-FREE.md).** Vercel (website) + Render (API and live editor) +
  Neon (Postgres). Code runs in the user's browser (Pyodide for Python, a Web Worker for JavaScript); the server
  still judges against expected outputs it never sends. Set by `EXECUTION=browser` (the default without Redis).
- **Full server: [docs/DEPLOY.md](docs/DEPLOY.md).** Docker Compose with Redis and the Go runner, all 4 languages in
  Docker sandboxes (`EXECUTION=runner`).

## Project layout

```
apps/web/              Next.js website
services/api/          REST API + live editor (src/collab.ts) + AI engine (src/ml/ holds our models)
services/runner/       Go code runner + Docker sandbox
runner-images/         Sandbox images for Python, C++, Java, JavaScript
scripts/               End-to-end and browser tests
docs/                  Deploy guide and how-it-works guide
```

## Compared with other platforms (Dec 2026)

| | LeetCode | HackerRank | interviewing.io | CoderPad | CodeArena |
| --- | --- | --- | --- | --- | --- |
| AI interviewer | AI assistant | Yes (paid credits after 1 free) | Free AI interviewer | AI assist in pads | Yes, with 3-level hint ladder |
| Complexity feedback | Analysis on submissions | – | – | – | Measured by running your code + race vs optimal |
| Step-by-step visualiser of your code | – | – | – | – | X-Ray |
| Keystroke replay / paste detection | – | Proctor mode | Replays | Playback + paste detection | Replay + Integrity Guard |
| Gamified micro-practice | Contests | Certifications | – | – | Quick Fire, XP, streaks, badges |
| Adaptive next problem from a skill model | – | – | – | – | Bayesian IRT |
| Problem bank | ~3,800 | Large | 200+ | Question library | 12 (small: biggest gap) |

## Known limits and next steps

- Only 12 problems. Adding problems is a data task: each needs a statement, a reference solver and an input
  generator (`db/problems.ts`, `ml/profiles.ts`, `ml/references.ts`).
- X-Ray visualises Python only; other languages show the race and timeline.

- The Stuck Detector is trained on simulated sessions; retrain on real telemetry once users exist.
- The runner uses the host Docker socket. For stronger isolation, run sandboxes under gVisor (`runsc`) or Kata.
- Profiling measures whole-program time, including reading input, so sub-linear algorithms (binary search) show as O(n).
- Presence (cursors) is per collab server; documents sync across servers.
