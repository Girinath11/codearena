// Trains the Stuck Detector and saves it to src/ml/models/stuck-model.json.
//   npm run train:stuck
// Uses simulated sessions now. To retrain on real data, replace simulateSessions()
// with features exported from the telemetry table and labels from interviewer feedback.

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { initModel, train, predict, auc, classification } from "./nn.js";
import { simulateSessions, STUCK_FEATURES } from "./stuck.js";

const all = simulateSessions(700, 42);
// Hold out the last 20% of windows for testing (whole sessions, generated last).
const cut = Math.floor(all.X.length * 0.8);
const Xtr = all.X.slice(0, cut), ytr = all.y.slice(0, cut);
const Xte = all.X.slice(cut), yte = all.y.slice(cut);
console.log(`train ${Xtr.length} windows, test ${Xte.length}, stuck rate ${(ytr.reduce((a, b) => a + b, 0) / ytr.length * 100).toFixed(1)}%`);

const model = initModel([STUCK_FEATURES.length, 24, 12, 1], [...STUCK_FEATURES], 7);
train(model, Xtr, ytr, { epochs: 30, lr: 0.003, batch: 64, l2: 1e-4, seed: 1 }, (e, loss) => {
  if (e % 5 === 4) console.log(`epoch ${e + 1}: loss ${loss.toFixed(4)}`);
});

const scores = Xte.map((x) => predict(model, x));
// Baseline to beat: a rule "idle for more than 60 seconds means stuck".
const baseline = Xte.map((x) => (x[0] > 60 ? 1 : 0));
const metrics = {
  test_auc: auc(scores, yte),
  ...Object.fromEntries(Object.entries(classification(scores, yte, 0.5)).map(([k, v]) => [`test_${k}`, v])),
  baseline_idle_rule_auc: auc(baseline, yte),
  ...Object.fromEntries(Object.entries(classification(baseline, yte, 0.5)).map(([k, v]) => [`baseline_${k}`, v])),
};
model.metrics = Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, Math.round(v * 1000) / 1000]));
console.log(model.metrics);

const here = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(path.join(here, "models"), { recursive: true });
writeFileSync(path.join(here, "models", "stuck-model.json"), JSON.stringify(model));
console.log("saved src/ml/models/stuck-model.json");
