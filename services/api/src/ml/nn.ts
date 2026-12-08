// A small neural network library written from scratch: dense layers, ReLU,
// sigmoid output, binary cross-entropy loss, backpropagation and the Adam optimiser.
// No ML framework: every gradient is computed here by hand.

export type Layer = { w: number[][]; b: number[] }; // w[out][in]
export type MLPModel = {
  layers: Layer[];
  mean: number[]; // feature standardisation, learned from training data
  std: number[];
  featureNames: string[];
  metrics?: Record<string, number>;
};

// Seeded random numbers so training is reproducible.
export function makeRng(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const normal = () => {
    const u = Math.max(next(), 1e-12), v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, normal };
}

const relu = (x: number) => (x > 0 ? x : 0);
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, x))));

export function initModel(sizes: number[], featureNames: string[], seed = 7): MLPModel {
  const r = makeRng(seed);
  const layers: Layer[] = [];
  for (let i = 0; i < sizes.length - 1; i++) {
    const fanIn = sizes[i];
    const scale = Math.sqrt(2 / fanIn); // He initialisation for ReLU
    layers.push({
      w: Array.from({ length: sizes[i + 1] }, () => Array.from({ length: fanIn }, () => r.normal() * scale)),
      b: new Array(sizes[i + 1]).fill(0),
    });
  }
  return { layers, mean: new Array(sizes[0]).fill(0), std: new Array(sizes[0]).fill(1), featureNames };
}

function standardise(m: MLPModel, x: number[]) {
  return x.map((v, i) => (v - m.mean[i]) / (m.std[i] || 1));
}

// Forward pass. Returns every layer's activations (needed for backprop).
function forward(m: MLPModel, xStd: number[]) {
  const acts: number[][] = [xStd];
  let a = xStd;
  m.layers.forEach((L, li) => {
    const last = li === m.layers.length - 1;
    const z = L.w.map((row, j) => row.reduce((s, wij, i) => s + wij * a[i], L.b[j]));
    a = last ? z.map(sigmoid) : z.map(relu);
    acts.push(a);
  });
  return acts;
}

export function predict(m: MLPModel, x: number[]): number {
  const acts = forward(m, standardise(m, x));
  return acts[acts.length - 1][0];
}

export type TrainOptions = { epochs: number; lr: number; batch: number; l2: number; seed: number; positiveWeight?: number };

export function train(m: MLPModel, X: number[][], y: number[], opt: TrainOptions, log?: (epoch: number, loss: number) => void) {
  // Learn standardisation from the training set.
  const d = X[0].length;
  m.mean = Array.from({ length: d }, (_, i) => X.reduce((s, x) => s + x[i], 0) / X.length);
  m.std = Array.from({ length: d }, (_, i) => Math.sqrt(X.reduce((s, x) => s + (x[i] - m.mean[i]) ** 2, 0) / X.length) || 1);
  const Xs = X.map((x) => standardise(m, x));

  // Adam state for every weight and bias.
  const mW = m.layers.map((L) => L.w.map((r) => r.map(() => 0)));
  const vW = m.layers.map((L) => L.w.map((r) => r.map(() => 0)));
  const mB = m.layers.map((L) => L.b.map(() => 0));
  const vB = m.layers.map((L) => L.b.map(() => 0));
  const b1 = 0.9, b2 = 0.999, eps = 1e-8;
  let step = 0;
  const r = makeRng(opt.seed);
  const idx = X.map((_, i) => i);
  const pw = opt.positiveWeight ?? 1;

  for (let epoch = 0; epoch < opt.epochs; epoch++) {
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r.next() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    let totalLoss = 0;
    for (let start = 0; start < idx.length; start += opt.batch) {
      const batch = idx.slice(start, start + opt.batch);
      const gW = m.layers.map((L) => L.w.map((row) => row.map(() => 0)));
      const gB = m.layers.map((L) => L.b.map(() => 0));
      for (const k of batch) {
        const acts = forward(m, Xs[k]);
        const p = acts[acts.length - 1][0];
        const wgt = y[k] === 1 ? pw : 1;
        totalLoss += -wgt * (y[k] * Math.log(p + 1e-9) + (1 - y[k]) * Math.log(1 - p + 1e-9));
        // Sigmoid + cross-entropy gradient simplifies to (p - y).
        let delta = [wgt * (p - y[k])];
        for (let li = m.layers.length - 1; li >= 0; li--) {
          const L = m.layers[li];
          const aPrev = acts[li];
          for (let j = 0; j < L.w.length; j++) {
            gB[li][j] += delta[j];
            for (let i = 0; i < aPrev.length; i++) gW[li][j][i] += delta[j] * aPrev[i];
          }
          if (li > 0) {
            // Backpropagate through the weights and the ReLU of the previous layer.
            delta = aPrev.map((a, i) => (a > 0 ? L.w.reduce((s, row, j) => s + row[i] * delta[j], 0) : 0));
          }
        }
      }
      // Adam update with L2 weight decay.
      step++;
      const n = batch.length;
      m.layers.forEach((L, li) => {
        L.w.forEach((row, j) => row.forEach((w, i) => {
          const g = gW[li][j][i] / n + opt.l2 * w;
          mW[li][j][i] = b1 * mW[li][j][i] + (1 - b1) * g;
          vW[li][j][i] = b2 * vW[li][j][i] + (1 - b2) * g * g;
          const mh = mW[li][j][i] / (1 - b1 ** step), vh = vW[li][j][i] / (1 - b2 ** step);
          row[i] = w - opt.lr * mh / (Math.sqrt(vh) + eps);
        }));
        L.b.forEach((bv, j) => {
          const g = gB[li][j] / n;
          mB[li][j] = b1 * mB[li][j] + (1 - b1) * g;
          vB[li][j] = b2 * vB[li][j] + (1 - b2) * g * g;
          const mh = mB[li][j] / (1 - b1 ** step), vh = vB[li][j] / (1 - b2 ** step);
          L.b[j] = bv - opt.lr * mh / (Math.sqrt(vh) + eps);
        });
      });
    }
    log?.(epoch, totalLoss / idx.length);
  }
  return m;
}

// Evaluation helpers.
export function auc(scores: number[], labels: number[]): number {
  const pairs = scores.map((s, i) => [s, labels[i]]).sort((a, b) => a[0] - b[0]);
  let rankSum = 0, pos = 0;
  pairs.forEach(([, l], i) => { if (l === 1) { rankSum += i + 1; pos++; } });
  const neg = pairs.length - pos;
  if (!pos || !neg) return 0.5;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function classification(scores: number[], labels: number[], threshold = 0.5) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  scores.forEach((s, i) => {
    const p = s >= threshold ? 1 : 0;
    if (p && labels[i]) tp++; else if (p) fp++; else if (labels[i]) fn++; else tn++;
  });
  const precision = tp / (tp + fp || 1), recall = tp / (tp + fn || 1);
  return { accuracy: (tp + tn) / labels.length, precision, recall, f1: (2 * precision * recall) / (precision + recall || 1) };
}
