// Integrity Guard: flags behaviour that suggests the code was not written live,
// such as large pastes, typing faster than a human can, or code that appears
// right after the candidate left the tab. It reports evidence, never a verdict:
// the interviewer decides.
//
// Method: rules for hard signals + an anomaly score that compares each burst of
// typing against the candidate's OWN typing speed in this session (robust z-score),
// so a fast typist is not punished for being fast.

export type EditorSignal =
  | { type: "paste"; chars: number; t: number }
  | { type: "typing"; chars: number; ms: number; t: number } // a burst of keystrokes
  | { type: "blur"; ms: number; t: number }                  // candidate left the tab for ms
  | { type: "insert"; chars: number; t: number };           // large insert that was not typed (e.g. drag/drop, extension)

export type IntegrityReport = {
  risk: number; // 0..100
  level: "low" | "medium" | "high";
  flags: string[];
  stats: { pastedChars: number; typedChars: number; pasteShare: number; blurSeconds: number; maxBurstCps: number };
};

const HUMAN_MAX_CPS = 15; // sustained characters per second; very fast typists reach ~12

function median(a: number[]) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function analyseIntegrity(signals: EditorSignal[], finalCodeChars: number): IntegrityReport {
  const flags: string[] = [];
  let risk = 0;
  const pastes = signals.filter((s): s is Extract<EditorSignal, { type: "paste" }> => s.type === "paste");
  const inserts = signals.filter((s): s is Extract<EditorSignal, { type: "insert" }> => s.type === "insert");
  const bursts = signals.filter((s): s is Extract<EditorSignal, { type: "typing" }> => s.type === "typing" && s.ms > 0);
  const blurs = signals.filter((s): s is Extract<EditorSignal, { type: "blur" }> => s.type === "blur");

  const pastedChars = pastes.reduce((a, p) => a + p.chars, 0) + inserts.reduce((a, p) => a + p.chars, 0);
  const typedChars = bursts.reduce((a, b) => a + b.chars, 0);
  const pasteShare = pastedChars / Math.max(1, pastedChars + typedChars);
  const blurSeconds = blurs.reduce((a, b) => a + b.ms, 0) / 1000;

  // 1. Large pastes. Small ones (a variable name, a line) are normal.
  const bigPastes = [...pastes, ...inserts].filter((p) => p.chars >= 120);
  if (bigPastes.length) {
    risk += Math.min(45, 20 + bigPastes.length * 10);
    flags.push(`${bigPastes.length} large paste${bigPastes.length > 1 ? "s" : ""} (largest ${Math.max(...bigPastes.map((p) => p.chars))} characters)`);
  }
  if (pasteShare > 0.5 && finalCodeChars > 150) {
    risk += 20;
    flags.push(`${Math.round(pasteShare * 100)}% of the code was pasted, not typed`);
  }

  // 2. Typing faster than humanly possible, or far faster than this person's own normal speed.
  const cps = bursts.filter((b) => b.chars >= 20).map((b) => (b.chars / b.ms) * 1000);
  const maxBurstCps = cps.length ? Math.max(...cps) : 0;
  if (maxBurstCps > HUMAN_MAX_CPS) {
    risk += 25;
    flags.push(`typing burst of ${maxBurstCps.toFixed(0)} characters/second (human maximum is about ${HUMAN_MAX_CPS})`);
  } else if (cps.length >= 5) {
    const med = median(cps);
    const mad = median(cps.map((c) => Math.abs(c - med))) || 0.5;
    const outliers = cps.filter((c) => (c - med) / (1.4826 * mad) > 4); // robust z-score > 4
    if (outliers.length) {
      risk += 10;
      flags.push(`${outliers.length} typing burst${outliers.length > 1 ? "s" : ""} far above the candidate's own usual speed`);
    }
  }

  // 3. Leaving the tab, then a paste soon after coming back.
  if (blurSeconds > 60) {
    risk += Math.min(20, Math.round(blurSeconds / 30) * 5);
    flags.push(`left the interview tab for ${Math.round(blurSeconds)} seconds in total`);
  }
  const pasteAfterBlur = blurs.some((b) => [...pastes, ...inserts].some((p) => p.chars >= 60 && p.t >= b.t && p.t - b.t < 20000));
  if (pasteAfterBlur) {
    risk += 15;
    flags.push("pasted code within 20 seconds of returning to the tab");
  }

  risk = Math.min(100, risk);
  return {
    risk,
    level: risk >= 50 ? "high" : risk >= 20 ? "medium" : "low",
    flags,
    stats: { pastedChars, typedChars, pasteShare: Math.round(pasteShare * 100) / 100, blurSeconds: Math.round(blurSeconds), maxBurstCps: Math.round(maxBurstCps * 10) / 10 },
  };
}
