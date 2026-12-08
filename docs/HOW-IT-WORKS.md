# How CodeArena works: your interview guide

Read this until you can explain each part without looking. Interviewers will ask "walk me through your
project", then dig into one part. Each section says what the part does, why it was built that way, and
the questions you will get.

## The 30-second pitch

"CodeArena is a live coding interview platform. Two people share one editor in real time, code runs in a
secure sandbox against hidden tests, and an AI interviewer asks questions and gives graded hints. What makes it
different is that we don't just wrap an LLM. We built four models of our own that measure things: the Big-O
Profiler runs your code on growing inputs and fits the timing curve to find its real complexity. A neural
network I wrote from scratch detects when a candidate is stuck. An integrity model flags pasted code. An Item
Response Theory model predicts placement readiness. Those measured facts are fed to the LLM, so the grading
rests on evidence."

## 1. The journey of one click on "Run"

1. The browser sends the code to the **API** (`POST /rooms/:id/runs`).
2. The API checks you are in the room, rate-limits you (10 runs / 30 s), saves a `submission` row with
   status `queued`, and pushes a **job** onto a **Redis list** (a queue). It answers immediately (HTTP 202).
3. A **Go worker** is blocked on `BRPOP` (wait for an item). It takes the job.
4. It grabs a pre-started **container** from the warm pool, copies the code in through stdin, compiles it if
   needed (C++, Java), and runs it once per test, with a time limit.
5. It compares output to the expected output (ignoring trailing spaces), builds a verdict, and **publishes**
   the result on a Redis pub/sub channel. The container is destroyed.
6. The API is subscribed to that channel and saves the result. The browser has been polling, so it shows it.

**Why a queue?** Running code is slow and risky. The queue separates "accept the request" from "do the work",
so a slow C++ compile never blocks the website, and we scale by adding workers.

**Questions:** *What if 1,000 people press Run together?* Jobs wait in the queue; the API stays fast; add more
runner machines, since they all read the same queue. *What if a worker crashes mid-job?* Each job panics into
`internal_error` instead of killing the worker. Stale runs are marked failed after 20 s, so the UI never spins forever.

## 2. The sandbox: running strangers' code safely

Every container is started with:
- `--network none`: no internet, so it can't attack our servers or download anything
- `--read-only` plus a small `/tmp`: it can't change the system
- `--memory 256m`, `--cpus 1`: memory bombs get killed, one job can't hog the machine
- `--pids-limit 64`: fork bombs (programs that copy themselves forever) are stopped
- `--cap-drop ALL`, `no-new-privileges`, user `65534` (nobody): no admin powers
- `timeout -s KILL` inside the container plus a backstop in Go: infinite loops die
- one container per job, destroyed after: nothing leaks between users

We **tested every attack**: network call, writing to `/etc`, 1 GB allocation, fork bomb, checking the user id.
See `services/runner/docker_test.go`.

**Warm pool:** starting a container takes time, so we keep a few already started per language. A job takes
one (no start-up wait), and a replacement starts in the background.

**Questions:** *Is Docker enough?* Containers share the host kernel, so a kernel bug could escape. The next
step is gVisor, which gives each container its own small kernel. *Why Go for the runner?* Goroutines make a
worker pool simple, it compiles to one small binary, and it shows a second language. We even wrote our own
small Redis client (`resp.go`), because the runner needs only three commands.

## 3. Real-time editing: CRDTs

Two people typing in the same place at once is a classic distributed-systems problem. If both send "insert at
position 10", one of them ends up in the wrong place.

**Yjs** is a **CRDT** (Conflict-free Replicated Data Type). Every character gets a unique id (who wrote it +
a counter) and remembers what it was inserted after. Any two copies that receive the same edits, in any order,
end up identical. There's no central lock and no "last write wins" losing someone's typing.

The **collab server** speaks the Yjs protocol: step 1 "here's what I have", step 2 "here's what you're
missing", then live updates. Cursors and names ("awareness") travel the same way.

**Scaling:** one server can't hold every room. When an edit arrives, the server also **publishes** it on Redis;
other collab servers apply it for their users. We tested two servers with one user on each. The document
state is saved to Redis, so a restart loses nothing.

**Questions:** *CRDT vs Operational Transform (Google Docs' original method)?* OT needs a central server to
transform conflicting operations. CRDTs merge anywhere, even offline, at the cost of some extra memory per
character. *How do you stop strangers joining?* The connection must carry a valid login token (JWT), and the
server asks the API whether that user is a member of the room.

## 4. Our own models

### Big-O Profiler
- Runs the final code on 8 input sizes (500 → 512,000), 3 times each, keeping the fastest run (less noise).
- Subtracts the start-up time measured at the smallest input.
- For each class f (1, log n, n, n log n, n², n³, 2ⁿ) fits `time = a + b·f(n)` by **least squares** and
  measures the error.
- **Occam's razor:** a more complex class must be at least 15% better to win, because noise favours over-fitting.
- A **timeout** at large n means "at least this steep".
- **Static scan** as a second opinion: loop nesting depth (by indentation in Python, by braces in C-like
  languages), recursion, sorting, halving patterns. It strips comments and strings first so they can't fool it.
- **Hybrid rule:** O(n) and O(n log n) differ by only ~1.2x over our sizes, which is within timing noise. So
  timing decides the *family* and the code scan decides *within* it. That's an honest engineering trade-off
  and a good thing to talk about.
- Result on Two Sum: brute force measured **O(n²), R² = 1.000**; the hash map measured **O(n)**.

*Question: why not just ask the LLM for the complexity?* LLMs guess from reading, and they're often wrong on
tricky code. Measurement is evidence. We give the measured result to the LLM as a fact.

### Stuck Detector (neural network from scratch)
- Inputs (10 features every 15 s): seconds idle, edits per minute, share of edits that delete, failed runs in
  5 min, same-error streak, minutes since tests-passed went up, session minutes, hints used, chat messages,
  net code growth. The browser sends only counts and timings, never keystrokes. The server computes the run,
  hint and chat features itself, so they can't be faked.
- Network: 10 → 16 → 8 → 1, ReLU hidden layers, sigmoid output = probability of "stuck".
- Training: **binary cross-entropy** loss, **backpropagation** written by hand, **Adam** optimiser, L2
  regularisation, features standardised (mean 0, std 1), He initialisation.
- Data: no real data exists yet, so we built a **simulator**. Each fake candidate moves between progressing,
  thinking and stuck (a Markov chain whose transition odds depend on skill). Thinking and stuck look alike on
  idle time alone, which is exactly why a model beats a simple rule.
- Result (held out): **AUC 0.988, F1 0.93**, against **F1 0.73** for "idle > 60 s". Be upfront that this is
  simulated; real telemetry is stored so it can be retrained (`npm run train:stuck`).

*Question: why build it yourself instead of using TensorFlow?* To understand it fully, and because the model is
tiny. It runs in microseconds inside the API with no extra service.

### Integrity Guard
- Signals: paste size, typing bursts (characters per second), time out of the tab, a paste soon after returning.
- **Robust z-score:** compares each burst to the person's own median speed using MAD (median absolute
  deviation), which isn't thrown off by outliers. Fast typists aren't punished.
- Output: risk 0–100, a level, and the reasons. Evidence for the interviewer, never an automatic accusation.

### Readiness model (Item Response Theory)
- `P(student solves problem) = sigmoid(skill − difficulty)`, the model behind adaptive exams like the GRE.
- Learns every student's skill and every problem's difficulty **together** from all scorecards (gradient
  ascent on log-likelihood). A prior pulls new students towards average, so two lucky interviews don't make
  you "strong".
- Readiness = chance of solving a typical medium problem. The placement cell sees a ranked list.

### LLM router and the AI interviewer
- **Fast model** for live chat and hints (speed, cost); **smart model** for final grading (quality).
- The interviewer's instructions forbid writing code or revealing the optimal answer. It asks probing questions instead.
- **Hint ladder:** three fixed levels per problem (nudge → hint → approach), and each costs score. The LLM only
  rewords the stored hint to fit the candidate's code, so it can't leak more.
- **Scorecard:** correctness from tests (40%), complexity from the profiler (20%), code quality and
  communication from the LLM (15% + 15%), hints (10%). Daily AI limit per user controls cost.

## 5. Interview X-Ray and gamified learning (the features users choose us for)

- **X-Ray visualiser:** the API wraps the candidate's Python in a small harness that runs it under
  `sys.settrace`. Python calls our function on every line, and we record the line number and every variable
  (lists, dicts and sets turned into JSON, capped in size, max 600 steps). It runs in the same sandbox as normal
  code. The browser replays the steps. *Question: why only Python?* `sys.settrace` makes it easy and safe; C++
  would need a debugger (gdb) inside the sandbox, which is the next step.
- **Race vs Optimal:** each problem has a reference solution, checked against every test case. The profiler
  measures it exactly like the candidate's code (cached for a week), and both fitted curves are extrapolated to
  n = 1,000,000. Same machine, same method, so the comparison is fair.
- **Thinking Timeline:** the Stuck Detector's readings (stored every 15 s), runs, hints and check-ins on one time axis.
- **Quick Fire:** the server sends questions without answers. Each answer is checked and timed on the server, so
  scores can't be faked. Score = 100 per right answer + up to 50 for speed, × a combo multiplier (up to 2×).
- **Adaptive next problem:** for every unsolved problem, the IRT model predicts P(solve). We pick the one closest
  to 70%, the "zone of proximal development" from learning science, nudged towards your weakest topic.
- **Model upgrades:** the Stuck Detector now also sees how behaviour *changes* between windows (sequence features),
  which lifted F1 from 0.93 to 0.946. Readiness now weights recent interviews more (30-day half-life) and reports
  a range, not a single number.

## 6. Security and data

- Passwords hashed with **bcrypt**. Login says "wrong email or password" for both cases, so attackers can't
  probe which emails exist.
- **JWT** tokens (7 days), checked on every request and on the editor connection.
- Every input validated with **Zod**. Hidden tests never sent to the browser.
- Rate limits: login (100 / 15 min), runs (10 / 30 s), AI (60 / day).

## 7. Questions to practise aloud

1. Walk me through the architecture. (Draw the diagram in the README.)
2. How do you run untrusted code safely? What would you add next? (gVisor)
3. What happens when 1,000 users press Run at once?
4. How does real-time collaboration avoid conflicts? Why CRDTs?
5. How does the Big-O Profiler work, and where does it fail? (input reading dominates sub-linear algorithms;
   timing noise for n vs n log n, which is why we built the hybrid rule)
6. How did you train a model without data? How would you validate it on real users?
7. Why build your own neural network?
8. How do you stop the AI from giving away the answer?
9. How would you scale to a million users? (more API and collab instances behind the load balancer, Redis
   Cluster, read replicas for Postgres, runners on many machines, sandboxes on gVisor)
10. How does the visualiser work, and why is it safe? (settrace harness inside the same sandbox)
11. How did you compare with LeetCode, HackerRank and CoderPad, and what did you build that they don't have?
12. What was the hardest bug? (Our first sync test reported 0 ms because the test clients talked to each other
    inside one process and skipped the server. We caught it because 0 ms is physically impossible, and fixed it
    with `disableBc`. Good story: always question numbers that look too good.)
