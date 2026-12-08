// Readiness model: Bayesian Item Response Theory (the model family behind GRE and
// GMAT adaptive tests), learned from every interview on the platform.
//
//   P(student s solves problem p) = sigmoid(skill_s - difficulty_p)
//
// Upgrades over plain IRT:
//  - Recency weighting: an interview from 30 days ago counts half as much as today's,
//    so readiness tracks how good you are NOW, not on average.
//  - Uncertainty: each skill gets a standard error from the Fisher information
//    (Laplace approximation), so readiness is reported as a range, and a student
//    with two interviews is honestly shown as "uncertain".
//  - Gaussian priors on skill and on difficulty (centred on the easy/medium/hard label).
// Skill and difficulty are learned together by damped Newton steps on the weighted log-posterior.

import { sigmoid } from "./nn.js";

export type Attempt = { student: string; problem: string; difficultyLabel: string; outcome: number; ageDays?: number };

export type IrtModel = {
  skill: Map<string, number>;
  skillSe: Map<string, number>;
  difficulty: Map<string, number>;
  mediumBar: number;
  attemptsBy: Map<string, number>;
};

export const PRIOR_DIFFICULTY: Record<string, number> = { easy: -1, medium: 0, hard: 1 };
const HALF_LIFE_DAYS = 30;
const recency = (ageDays = 0) => Math.pow(0.5, Math.max(0, ageDays) / HALF_LIFE_DAYS);

export function fitIrt(attempts: Attempt[], iterations = 300, lr = 0.05, priorStrength = 0.3): IrtModel {
  const skill = new Map<string, number>();
  const difficulty = new Map<string, number>();
  const label = new Map<string, string>();
  const attemptsBy = new Map<string, number>();
  for (const a of attempts) {
    skill.set(a.student, 0);
    difficulty.set(a.problem, PRIOR_DIFFICULTY[a.difficultyLabel] ?? 0);
    label.set(a.problem, a.difficultyLabel);
    attemptsBy.set(a.student, (attemptsBy.get(a.student) ?? 0) + 1);
  }
  const w = attempts.map((a) => recency(a.ageDays));
  // Damped Newton steps per parameter (gradient over observed information). A fixed
  // learning rate on summed gradients diverges once a problem has hundreds of attempts.
  for (let it = 0; it < iterations; it++) {
    const gS = new Map<string, number>(), gD = new Map<string, number>();
    const hS = new Map<string, number>(), hD = new Map<string, number>();
    attempts.forEach((a, i) => {
      const p = sigmoid(skill.get(a.student)! - difficulty.get(a.problem)!);
      const err = w[i] * (a.outcome - p);
      const h = w[i] * p * (1 - p);
      gS.set(a.student, (gS.get(a.student) ?? 0) + err);
      gD.set(a.problem, (gD.get(a.problem) ?? 0) - err);
      hS.set(a.student, (hS.get(a.student) ?? 0) + h);
      hD.set(a.problem, (hD.get(a.problem) ?? 0) + h);
    });
    const step = (g: number, h: number) => Math.max(-1, Math.min(1, (lr / 0.05) * 0.8 * g / (h + priorStrength)));
    for (const [s, v] of skill) skill.set(s, v + step((gS.get(s) ?? 0) - priorStrength * v, hS.get(s) ?? 0));
    for (const [p, v] of difficulty) {
      const prior = PRIOR_DIFFICULTY[label.get(p)!] ?? 0;
      difficulty.set(p, v + step((gD.get(p) ?? 0) - priorStrength * (v - prior), hD.get(p) ?? 0));
    }
  }
  // Standard error of each skill from the observed information: 1 / sqrt(sum w p (1-p) + prior precision).
  const info = new Map<string, number>();
  attempts.forEach((a, i) => {
    const p = sigmoid(skill.get(a.student)! - difficulty.get(a.problem)!);
    info.set(a.student, (info.get(a.student) ?? 0) + w[i] * p * (1 - p));
  });
  const skillSe = new Map<string, number>();
  for (const s of skill.keys()) skillSe.set(s, 1 / Math.sqrt((info.get(s) ?? 0) + priorStrength));

  const mediums = [...difficulty].filter(([p]) => label.get(p) === "medium").map(([, d]) => d);
  const mediumBar = mediums.length ? mediums.reduce((a, b) => a + b, 0) / mediums.length : 0;
  return { skill, skillSe, difficulty, mediumBar, attemptsBy };
}

export type Readiness = {
  skill: number;
  readiness: number; // 0..100: chance of clearing a typical medium problem
  low: number;       // plausible range (about 68%)
  high: number;
  level: "not ready" | "getting there" | "ready" | "strong";
  interviews: number;
  confidence: "low" | "medium" | "high";
};

export function readinessOf(model: IrtModel, student: string): Readiness | null {
  if (!model.skill.has(student)) return null;
  const skill = model.skill.get(student)!;
  const se = model.skillSe.get(student) ?? 1;
  const pct = (x: number) => Math.round(sigmoid(x - model.mediumBar) * 100);
  const readiness = pct(skill);
  const n = model.attemptsBy.get(student) ?? 0;
  return {
    skill: Math.round(skill * 100) / 100,
    readiness,
    low: pct(skill - se),
    high: pct(skill + se),
    level: readiness >= 80 ? "strong" : readiness >= 60 ? "ready" : readiness >= 40 ? "getting there" : "not ready",
    interviews: n,
    confidence: se < 0.6 ? "high" : se < 1.0 ? "medium" : "low",
  };
}

// Chance this student solves this problem: used to pick the next problem in the
// "sweet spot" (about 70%: hard enough to learn from, easy enough to finish).
export function solveChance(model: IrtModel, student: string, problem: string, label: string): number {
  const s = model.skill.get(student) ?? 0;
  const d = model.difficulty.get(problem) ?? PRIOR_DIFFICULTY[label] ?? 0;
  return sigmoid(s - d);
}
export const SWEET_SPOT = 0.7;
