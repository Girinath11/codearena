import { extractJson, getProvider, type ChatMessage, type LlmProvider } from "./ai.js";
import type { ComplexityVerdict } from "../ml/bigO.js";
import type { IntegrityReport } from "../ml/integrity.js";

export type ProblemInfo = { title: string; statement: string; hints: string[]; optimal: string; difficulty: string };
export type SubmissionInfo = { kind: string; status: string; passed: number; total: number; created_at: Date | string };
export type MessageInfo = { sender: string; body: string };

const MAX_HINT_LEVEL = 3;

export function interviewerSystemPrompt(p: ProblemInfo, hintsUsed: number) {
  return `You are a friendly but rigorous technical interviewer at a top software company, running a live coding interview.

Problem: ${p.title} (${p.difficulty})
${p.statement}

Optimal solution complexity (private, never state it directly): ${p.optimal}
Hints already given to the candidate: ${hintsUsed} of ${MAX_HINT_LEVEL}.

Rules:
- Never write the solution or any code for the candidate, even if asked. Do not reveal the optimal complexity.
- Ask the candidate to explain their approach and its time and space complexity.
- Answer clarifying questions about the problem honestly and briefly.
- If their approach is suboptimal, ask a probing question ("can you avoid the nested loop?") instead of giving the answer.
- Point out bugs by asking about a failing case, not by fixing them.
- Keep every reply under 80 words, conversational, like a real interviewer.`;
}

// Interviewer chat reply, given the conversation so far and the candidate's current code.
export async function interviewerReply(
  p: ProblemInfo, hintsUsed: number, history: MessageInfo[], code: string, lastRun?: SubmissionInfo,
  provider: LlmProvider = getProvider(),
) {
  const msgs: ChatMessage[] = history
    .filter((m) => m.sender === "candidate" || m.sender === "ai")
    .slice(-16)
    .map((m) => ({ role: m.sender === "ai" ? "assistant" : "user", content: m.body }));
  // Attach the live code and latest run to the newest candidate message as context.
  const context = `\n\n[Candidate's current code]\n${code.slice(0, 6000)}\n[Latest run] ${
    lastRun ? `${lastRun.kind}: ${lastRun.status}, ${lastRun.passed}/${lastRun.total} tests passed` : "none yet"
  }`;
  if (msgs.length && msgs[msgs.length - 1].role === "user") msgs[msgs.length - 1].content += context;
  // Providers require the conversation to start with a user turn.
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length) msgs.push({ role: "user", content: "Hi, I'm ready to start." + context });
  return provider.complete(interviewerSystemPrompt(p, hintsUsed), msgs, 300, "fast");
}

// The adaptive hint ladder: level 1 is a nudge, level 2 a hint, level 3 the approach.
// The stored hint fixes HOW MUCH is revealed; the LLM only adapts its wording to the code.
export async function nextHint(p: ProblemInfo, level: number, code: string, provider: LlmProvider = getProvider()) {
  const base = p.hints[Math.min(level, p.hints.length) - 1] ?? "Think about the brute force first, then find the bottleneck.";
  const system = `TAILOR_HINT. You are a coding interviewer giving hint level ${level} of ${MAX_HINT_LEVEL} for "${p.title}".
Rewrite the hint below so it fits the candidate's current code. Reveal no more than the hint itself reveals. Never write code. Max 60 words.
Hint: ${base}`;
  try {
    const tailored = await provider.complete(system, [{ role: "user", content: `My code so far:\n${code.slice(0, 6000)}` }], 200, "fast");
    return tailored || base;
  } catch {
    return base;
  }
}

export const HINT_PENALTY = 1.5; // points off the 10-point hint score per hint

export type Scorecard = {
  correctness: number; complexity: number; code_quality: number; communication: number;
  hints_used: number; overall: number; summary: string; strengths: string[]; improvements: string[];
  analysis: { complexity?: ComplexityVerdict; integrity?: IntegrityReport };
};

// Facts measured by our own models. They are given to the LLM as ground truth,
// and they override the LLM where they measure the same thing.
export type MeasuredFacts = { complexity?: ComplexityVerdict; integrity?: IntegrityReport };

const clamp = (x: number) => Math.max(0, Math.min(10, Math.round(x)));

// Objective scores come from code (test results, hints). Subjective scores come from the LLM,
// with heuristics as a fallback, so a scorecard is always produced.
export async function buildScorecard(
  p: ProblemInfo, code: string, subs: SubmissionInfo[], messages: MessageInfo[], hintsUsed: number,
  facts: MeasuredFacts = {}, provider: LlmProvider = getProvider(),
): Promise<Scorecard> {
  const submits = subs.filter((s) => s.kind === "submit");
  const best = submits.reduce((b, s) => (s.total && s.passed / s.total > b ? s.passed / s.total : b), 0);
  const accepted = submits.some((s) => s.status === "accepted");
  const correctness = clamp(accepted ? 10 : best * 9);
  const failedRuns = subs.filter((s) => s.status !== "accepted").length;
  const candidateMsgs = messages.filter((m) => m.sender === "candidate");

  let judged: any = null;
  try {
    const system = `RETURN_JSON. You grade a coding interview. Return ONLY a JSON object:
{"complexity":0-10,"code_quality":0-10,"communication":0-10,"summary":"2-3 sentences","strengths":["..."],"improvements":["..."]}
complexity: how close the final code is to the optimal (${p.optimal}).
code_quality: naming, structure, edge cases, readability.
communication: did the candidate explain approach and complexity clearly in chat.`;
    const transcript = messages.slice(-30).map((m) => `${m.sender}: ${m.body}`).join("\n");
    const measured = [
      facts.complexity ? `MEASURED complexity (by running the code on growing inputs; treat as fact): ${facts.complexity.final}. ${facts.complexity.explanation}` : "",
      facts.integrity && facts.integrity.flags.length ? `Integrity signals (evidence, not proof): ${facts.integrity.flags.join("; ")}` : "",
    ].filter(Boolean).join("\n");
    const raw = await provider.complete(system, [{
      role: "user",
      content: `Problem: ${p.title}\n\nFinal code:\n${code.slice(0, 8000)}\n\nTest results: ${accepted ? "all tests passed" : `best ${Math.round(best * 100)}% of tests`}, ${failedRuns} failed runs, ${hintsUsed} hints.\n${measured}\n\nChat transcript:\n${transcript || "(no chat)"}`,
    }], 700, "smart");
    judged = extractJson(raw);
  } catch { judged = null; }

  const avgLen = candidateMsgs.length ? candidateMsgs.reduce((a, m) => a + m.body.length, 0) / candidateMsgs.length : 0;
  // Our measured complexity wins over the LLM's opinion when we have it.
  const complexity = clamp(facts.complexity?.measured ? facts.complexity.score : judged?.complexity ?? facts.complexity?.score ?? (accepted ? 8 : best > 0.5 ? 5 : 3));
  const code_quality = clamp(judged?.code_quality ?? (code.trim().length > 40 ? (accepted ? 7 : 5) : 2));
  const communication = clamp(judged?.communication ?? Math.min(10, 2 + candidateMsgs.length * 1.5 + (avgLen > 60 ? 2 : 0)));
  const hintScore = Math.max(0, 10 - hintsUsed * HINT_PENALTY * 2);
  const overall = Math.round(
    (correctness * 0.4 + complexity * 0.2 + code_quality * 0.15 + communication * 0.15 + hintScore * 0.1) * 10,
  );

  const strengths: string[] = Array.isArray(judged?.strengths) ? judged.strengths.slice(0, 4).map(String) : [
    ...(accepted ? ["Solved the problem and passed every hidden test"] : []),
    ...(hintsUsed === 0 ? ["Worked without hints"] : []),
    ...(candidateMsgs.length >= 3 ? ["Kept the interviewer informed"] : []),
  ];
  const improvements: string[] = Array.isArray(judged?.improvements) ? judged.improvements.slice(0, 4).map(String) : [
    ...(!accepted ? ["Test edge cases and large inputs before submitting"] : []),
    ...(candidateMsgs.length < 3 ? ["Think aloud: explain your approach and complexity before coding"] : []),
    ...(failedRuns > 3 ? ["Dry-run your code on the examples to cut down failed runs"] : []),
  ];
  const summary = typeof judged?.summary === "string" && judged.summary
    ? judged.summary
    : `${accepted ? "Solved" : "Did not fully solve"} ${p.title} with ${hintsUsed} hint${hintsUsed === 1 ? "" : "s"} and ${failedRuns} failed run${failedRuns === 1 ? "" : "s"}.`;

  if (facts.complexity && facts.complexity.score < 10 && !improvements.some((x) => /complexit/i.test(x))) {
    improvements.push(`Measured ${facts.complexity.final}; the optimal is ${facts.complexity.optimal}. Look for a faster approach.`);
  }
  if (facts.integrity && facts.integrity.level !== "low") {
    improvements.push(`Integrity check: ${facts.integrity.flags[0]}`);
  }
  return { correctness, complexity, code_quality, communication, hints_used: hintsUsed, overall, summary, strengths, improvements, analysis: facts };
}

export { MAX_HINT_LEVEL };

// Proactive nudge, sent when the Stuck Detector fires. Short and non-revealing.
export async function stuckNudge(p: ProblemInfo, code: string, signals: string, provider: LlmProvider = getProvider()) {
  const fallback = "You've been quiet for a bit. Want to talk me through where you are? Sometimes explaining the idea out loud unblocks it.";
  if (provider.name === "mock") return fallback;
  try {
    const system = `You are a supportive coding interviewer for "${p.title}". The candidate seems stuck (${signals}).
Write ONE short, warm check-in question (max 35 words) that helps them think, without giving any hint about the solution. Never write code.`;
    return (await provider.complete(system, [{ role: "user", content: `Current code:\n${code.slice(0, 4000)}` }], 120, "fast")) || fallback;
  } catch {
    return fallback;
  }
}
