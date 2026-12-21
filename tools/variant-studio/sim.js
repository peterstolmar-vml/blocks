/*
 * Variant studio: the maths (no DOM).
 *  - run(): replays the same visitor stream through three allocation strategies
 *    (fixed weights, even split, Thompson sampling) and records cumulative regret
 *  - sampleSize(): visitors needed per variant for a two-proportion test
 */
import { mulberry32 } from '../csc-kit/csc-kit.js';

export const STRATEGIES = [
  ['weighted', 'Weighted rotation'],
  ['even', 'Even split'],
  ['thompson', 'Thompson sampling'],
];

const normal = (rnd) => {
  const u = Math.max(rnd(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
};

/* Marsaglia and Tsang */
const gamma = (shape, rnd) => {
  if (shape < 1) return gamma(shape + 1, rnd) * (rnd() ** (1 / shape));
  const d = shape - (1 / 3);
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(rnd);
    const v = (1 + (c * x)) ** 3;
    const u = rnd();
    if (v > 0 && Math.log(u) < (0.5 * x * x) + d - (d * v) + (d * Math.log(v))) return d * v;
  }
};

const beta = (a, b, rnd) => {
  const x = gamma(a, rnd);
  return x / (x + gamma(b, rnd));
};

const pickWeighted = (weights, rnd) => {
  const total = weights.reduce((n, w) => n + w, 0);
  let t = rnd() * total;
  return weights.findIndex((w) => {
    t -= w;
    return t <= 0;
  });
};

const choosers = {
  weighted: (ctx) => pickWeighted(ctx.weights, ctx.rnd),
  even: (ctx) => Math.floor(ctx.rnd() * ctx.k),
  thompson: (ctx) => {
    const draws = ctx.stats.map((s) => beta(s.wins + 1, s.shown - s.wins + 1, ctx.rnd));
    return draws.indexOf(Math.max(...draws));
  },
};

export const normalize = (weights) => {
  const clean = weights.map((w) => Math.max(0, Number(w) || 0));
  const total = clean.reduce((n, w) => n + w, 0);
  return clean.map((w) => (total ? w / total : 1 / clean.length));
};

export const run = ({
  rates, weights, visitors, seed, points = 100,
}) => {
  const k = rates.length;
  const best = Math.max(...rates);
  const draws = mulberry32(seed);
  const outcomes = Float64Array.from({ length: visitors }, () => draws());
  const every = Math.max(1, Math.floor(visitors / points));
  return Object.fromEntries(STRATEGIES.map(([key], s) => {
    const rnd = mulberry32(seed + 101 + s);
    const stats = rates.map(() => ({ shown: 0, wins: 0 }));
    const ctx = {
      k,
      rnd,
      stats,
      weights: normalize(weights),
    };
    const series = [];
    let regret = 0;
    let wins = 0;
    outcomes.forEach((u, i) => {
      const at = choosers[key](ctx);
      const hit = u < rates[at];
      stats[at].shown += 1;
      if (hit) {
        stats[at].wins += 1;
        wins += 1;
      }
      regret += best - rates[at];
      if ((i + 1) % every === 0 || i === visitors - 1) {
        series.push({ n: i + 1, regret, wins });
      }
    });
    return [key, {
      series,
      wins,
      regret,
      shares: stats.map((x) => x.shown / visitors),
      cvr: wins / visitors,
    }];
  }));
};

/* inverse normal CDF (Acklam) */
export const zOf = (p) => {
  const a = [
    -39.69683028665376,
    220.9460984245205,
    -275.9285104469687,
    138.357751867269,
    -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406,
    161.5858368580409,
    -155.6989798598866,
    66.80131188771972,
    -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293,
    -0.3223964580411365,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const poly = (k, x) => k.reduce((acc, coef) => (acc * x) + coef, 0);
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    return poly(c, q) / ((poly(d, q) * q) + 1);
  }
  if (p > 1 - 0.02425) return -zOf(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (poly(a, r) * q) / poly([...b, 1], r);
};

/* visitors per variant for a two-sided test; alpha is split across the comparisons */
export const sampleSize = ({
  baseline, lift, alpha, power, variants,
}) => {
  const p1 = baseline;
  const p2 = Math.min(0.999, baseline * (1 + lift));
  const comparisons = Math.max(1, variants - 1);
  const za = zOf(1 - (alpha / comparisons / 2));
  const zb = zOf(power);
  const pbar = (p1 + p2) / 2;
  const top = (za * Math.sqrt(2 * pbar * (1 - pbar)))
    + (zb * Math.sqrt((p1 * (1 - p1)) + (p2 * (1 - p2))));
  return Math.ceil((top * top) / ((p2 - p1) ** 2));
};
