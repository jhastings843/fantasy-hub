// JLCS objective: turn each candidate's simulated standing in the pool into
// expected JLCS points, and the chances that matter (1st, top 10, top 10%,
// beat a rival). Pure.
//
// Finish model, per candidate and simulated tournament: each of the N - 1
// other entries independently scores above us (qb), level with us (qt), or
// below. Ties are settled by the tiebreaker, treated as a coin flip across
// the tied group: our rank inside a tie is uniform. That is the same as
// drawing our own uniform v and letting each opponent beat us with chance
// p = qb + qt * (1 - v), so the number above us is Binomial(N - 1, p) with p
// uniform on [qb, qb + qt], and
//   P(place <= k) = (1 / qt) * integral of BinomCDF(k - 1; N - 1, p) dp over that range,
// which has a closed form through the incomplete beta function (exact, no
// sampling). JLCS base points are a step function of place (jlcs.pointSteps),
// so expected points need P(place <= k) only at the steps.

import { basePoints, BEAT_JINGLES_BONUS, ENTRY_POINTS, MAJOR_MULTIPLIER, PLACE_POINTS, pointSteps, topCut } from "./jlcs";
import type { BracketPoolTable } from "./bracket";

/** Binomial(m, p) CDF at each k in ks (ascending), written into out. */
function binomCdfs(m: number, p: number, ks: number[], out: Float64Array) {
  const L = ks.length;
  out.fill(0);
  if (p <= 0) {
    for (let i = 0; i < L; i++) out[i] = 1;
    return;
  }
  if (p >= 1) {
    for (let i = 0; i < L; i++) if (ks[i] >= m) out[i] = 1;
    return;
  }
  const mean = m * p;
  const sd = Math.sqrt(m * p * (1 - p));
  const l0 = m * Math.log1p(-p);
  if (l0 < -700) {
    // pmf(0) underflows: the mass sits far from 0. Normal approximation with continuity correction.
    for (let i = 0; i < L; i++) {
      const z = (ks[i] + 0.5 - mean) / sd;
      out[i] = ncdf(z);
    }
    return;
  }
  let pmf = Math.exp(l0);
  let cdf = pmf;
  let k = 0;
  const ratio = p / (1 - p);
  for (let i = 0; i < L; i++) {
    const kk = Math.min(ks[i], m);
    if (ks[i] < 0) continue;
    if (cdf >= 1 - 1e-13) {
      out[i] = 1;
      continue;
    }
    if (kk < mean - 12 * sd - 2) continue; // CDF is 0 to double precision
    while (k < kk) {
      pmf *= ((m - k) / (k + 1)) * ratio;
      k++;
      cdf += pmf;
    }
    out[i] = Math.min(1, cdf);
  }
}

function ncdf(z: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * P(place <= c) for each cut c in `cuts` (ascending, 1-based places), in a
 * field of m opponents, given the shares above (qb) and tied (qt).
 *
 * With F(k; m, p) the binomial CDF and a = k + 1, b = m - k:
 *   integral of F dp = dp - [p * (1 - F(k; m, p)) - (a / (m + 1)) * (1 - F(k + 1; m + 1, p))]
 * (the incomplete-beta antiderivative: d/dp [p I_p(a, b) - a/(a+b) I_p(a+1, b)] = I_p(a, b)).
 */
export function placeCdf(qb: number, qt: number, m: number, cuts: number[]): Float64Array {
  const L = cuts.length;
  const out = new Float64Array(L);
  const ks = cuts.map((c) => c - 1);
  if (m <= 0) {
    out.fill(1);
    return out;
  }
  if (qt < 1e-6) {
    binomCdfs(m, Math.min(1, qb + qt / 2), ks, out);
    return out;
  }
  const p0 = qb;
  const p1 = Math.min(1, qb + qt);
  const dp = p1 - p0;
  // So the integral over [p0, p1] is [p * F(k; m, p)] - c * [F(k + 1; m + 1, p)], each taken p1 minus p0, c = (k + 1) / (m + 1).
  const a1 = new Float64Array(L);
  const a0 = new Float64Array(L);
  const b1 = new Float64Array(L);
  const b0 = new Float64Array(L);
  binomCdfs(m, p1, ks, a1);
  binomCdfs(m, p0, ks, a0);
  const ks1 = ks.map((k) => k + 1);
  binomCdfs(m + 1, p1, ks1, b1);
  binomCdfs(m + 1, p0, ks1, b0);
  for (let i = 0; i < L; i++) {
    const k = ks[i];
    if (k >= m) {
      out[i] = 1;
      continue;
    }
    if (k < 0) continue;
    const c = (k + 1) / (m + 1);
    const integral = p1 * a1[i] - p0 * a0[i] - c * (b1[i] - b0[i]);
    out[i] = Math.min(1, Math.max(0, integral / dp));
  }
  return out;
}

/* ---------------------------------------------------------------- metrics */

export interface JlcsMetrics {
  /** Expected JLCS points: base (times 1.25 on a Major) plus 10 x P(beat the rival). */
  expPoints: number;
  /** Standard error of expPoints across sims. */
  se: number;
  /** Expected base points (before the multiplier and bonus). */
  expBase: number;
  /**
   * Expected points above the best-4 bar: E[max(0, points - bar)]. Only 4 of
   * 10 events count, so a score under the bar likely never counts; this is
   * the best-4 view of the same bracket.
   */
  expAbove: number;
  /** The bar used for expAbove. */
  bar: number;
  pFirst: number;
  pTop10: number;
  /** Top 10% of the field. */
  pTop10pct: number;
  pTop25pct: number;
  pTop50pct: number;
  /** P(finish ahead of the rival). */
  pBeatRival: number;
  /** True when the rival is modeled as a random public entry (no real or predicted bracket). */
  rivalEstimated: boolean;
  /** Mean bracket points. */
  expScore: number;
  /** Chance of each JLCS base-points tier, best first. */
  dist: { label: string; points: number; p: number }[];
}

export interface RivalInSims {
  /** Rival's bracket points per sim. */
  score: Float32Array;
  /** Our chance to win a tie in bracket points against him (tiebreaker), 0.5 when unknown. */
  tieWin: number;
}

/**
 * Best-4 bar, an estimate: a score Jack's 4th best event probably clears if
 * he plays most of the 10 (a top-10% finish is 45). Scores under it add
 * nothing to the season total.
 */
export const BEST4_BAR = 45;

export type Objective = "expected" | "best4";

export interface ObjectiveOpts {
  major?: boolean;
  rival?: RivalInSims | null;
  /** Best-4 bar for expAbove (default BEST4_BAR, an estimate). */
  bar?: number;
}

const ordinal = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][k % 10] ?? "th")}`;

/**
 * Base-points tiers for a field of N: places from..to all score `points`.
 * Split at every place where points drop and at 10th and each percentile
 * cut, so P(top 10), P(top 10%) and the rest read straight off the tiers.
 *
 *   pointTiers(300) -> 1st 100, 2nd 85, 3rd 75, 4th to 5th 65, 6th to 10th 55,
 *                      11th to 30th (top 10%) 45, 31st to 75th (top 25%) 30,
 *                      76th to 150th (top 50%) 15, any other entry 5
 */
export function pointTiers(N: number): { label: string; points: number; from: number; to: number }[] {
  const pct = [
    [topCut(N, 0.1), "top 10%"],
    [topCut(N, 0.25), "top 25%"],
    [topCut(N, 0.5), "top 50%"],
  ] as const;
  const ends = new Set<number>([...pointSteps(N).map((s) => s.place), Math.min(10, N), ...pct.map(([c]) => c)].filter((c) => c >= 1 && c <= N));
  ends.add(N);
  const sorted = [...ends].sort((a, b) => a - b);
  const out: { label: string; points: number; from: number; to: number }[] = [];
  let from = 1;
  for (const to of sorted) {
    const name = to > PLACE_POINTS.length ? pct.find(([c]) => c === to)?.[1] : undefined;
    const label = to === N && from > 1 && basePoints(from, N) === ENTRY_POINTS ? "Any other entry" : from === to ? ordinal(from) : `${ordinal(from)} to ${ordinal(to)}${name ? ` (${name})` : ""}`;
    out.push({ label, points: basePoints(from, N), from, to });
    from = to + 1;
  }
  return out;
}

interface Ctx {
  N: number;
  m: number;
  mult: number;
  bar: number;
  tiers: ReturnType<typeof pointTiers>;
  cuts: number[];
  rival: RivalInSims | null;
}

function context(fieldSize: number, opts: ObjectiveOpts): Ctx {
  const N = Math.max(2, Math.round(fieldSize));
  const tiers = pointTiers(N);
  return { N, m: N - 1, mult: opts.major ? MAJOR_MULTIPLIER : 1, bar: opts.bar ?? BEST4_BAR, tiers, cuts: tiers.map((t) => t.to), rival: opts.rival ?? null };
}

/** One candidate in one sim: expected points, expected points above the bar, tier chances, P(beat rival). */
function evalSim(x: Ctx, tab: BracketPoolTable, c: number, t: number, tierP: Float64Array) {
  const { C, T, q, score } = tab;
  const qb = Math.min(1, Math.max(0, q[c * T + t]));
  const qt = Math.min(1 - qb, Math.max(0, q[C * T + c * T + t]));
  const cdf = placeCdf(qb, qt, x.m, x.cuts);
  let prev = 0;
  let base = 0;
  for (let i = 0; i < x.tiers.length; i++) {
    const v = i === x.tiers.length - 1 ? 1 : cdf[i];
    tierP[i] = Math.max(0, v - prev);
    prev = Math.max(prev, v);
    base += tierP[i] * x.tiers[i].points;
  }
  let pb: number;
  if (x.rival) {
    const a = score[c * T + t];
    const b = x.rival.score[t];
    pb = a > b ? 1 : a < b ? 0 : x.rival.tieWin;
  } else pb = Math.max(0, 1 - qb - qt / 2);
  // Above the bar: with no rival bracket, beating a random entry follows our place (N - place) / (N - 1).
  let above = 0;
  for (let i = 0; i < x.tiers.length; i++) {
    if (!tierP[i]) continue;
    const { points, from, to } = x.tiers[i];
    const pbT = x.rival ? pb : (x.N - (from + to) / 2) / (x.N - 1);
    const s = points * x.mult;
    above += tierP[i] * (pbT * Math.max(0, s + BEAT_JINGLES_BONUS - x.bar) + (1 - pbT) * Math.max(0, s - x.bar));
  }
  return { v: base * x.mult + BEAT_JINGLES_BONUS * pb, base, above, pb, cdf };
}

/**
 * JLCS metrics for every candidate in a pool table, in a field of
 * `fieldSize` entries (us included). Rival: his bracket's scores per sim, or
 * null to treat him as a random public entry (labeled an estimate).
 */
export function jlcsMetrics(tab: BracketPoolTable, fieldSize: number, opts: ObjectiveOpts = {}): JlcsMetrics[] {
  const x = context(fieldSize, opts);
  const { C, T, score } = tab;
  const at = (place: number) => x.cuts.findIndex((c) => c >= place);
  const iTop10 = at(Math.min(10, x.N));
  const out: JlcsMetrics[] = [];
  const tierP = new Float64Array(x.tiers.length);
  for (let c = 0; c < C; c++) {
    const tierSum = new Float64Array(x.tiers.length);
    let sum = 0;
    let sum2 = 0;
    let base = 0;
    let beat = 0;
    let above = 0;
    let sc = 0;
    for (let t = 0; t < T; t++) {
      const e = evalSim(x, tab, c, t, tierP);
      for (let i = 0; i < tierP.length; i++) tierSum[i] += tierP[i];
      sum += e.v;
      sum2 += e.v * e.v;
      base += e.base;
      beat += e.pb;
      above += e.above;
      sc += score[c * T + t];
    }
    const cum = (place: number) => {
      // P(place <= cut), cut a tier end at or above `place` that the place table lines up with.
      let s = 0;
      for (let i = 0; i < x.tiers.length && x.tiers[i].to <= place; i++) s += tierSum[i];
      return s / T;
    };
    const mean = sum / T;
    out.push({
      expPoints: mean,
      se: Math.sqrt(Math.max(0, sum2 / T - mean * mean) / Math.max(1, T - 1)),
      expBase: base / T,
      expAbove: above / T,
      bar: x.bar,
      pFirst: cum(1),
      pTop10: iTop10 >= 0 ? cum(x.cuts[iTop10]) : 1,
      pTop10pct: cum(topCut(x.N, 0.1)),
      pTop25pct: cum(topCut(x.N, 0.25)),
      pTop50pct: cum(topCut(x.N, 0.5)),
      pBeatRival: beat / T,
      rivalEstimated: !x.rival,
      expScore: sc / T,
      dist: x.tiers.map((tr, i) => ({ label: tr.label, points: tr.points, p: tierSum[i] / T })),
    });
  }
  return out;
}

/** Per-sim value of one candidate under an objective (paired comparisons: every candidate shares the sims). */
export function valueBySim(tab: BracketPoolTable, c: number, fieldSize: number, objective: Objective, opts: ObjectiveOpts = {}): Float64Array {
  const x = context(fieldSize, opts);
  const out = new Float64Array(tab.T);
  const tierP = new Float64Array(x.tiers.length);
  for (let t = 0; t < tab.T; t++) {
    const e = evalSim(x, tab, c, t, tierP);
    out[t] = objective === "best4" ? e.above : e.v;
  }
  return out;
}

export interface RankedPicks {
  /** Candidate index with the top value under the objective. */
  balanced: number;
  /** Highest P(1st). */
  maxWin: number;
  /** Highest P(top 25%), ties to expected points. */
  safe: number;
  /**
   * The one to enter: among candidates within one paired standard error of
   * the top value (the sims can't tell them apart), the one with the best
   * P(1st). Only 4 of 10 events count and a win locks a Finals spot, so when
   * values tie, the bracket that wins more often is worth more.
   */
  recommended: number;
  /** Candidate indices by value under the objective, best first. */
  order: number[];
}

export function rankCandidates(tab: BracketPoolTable, metrics: JlcsMetrics[], fieldSize: number, opts: ObjectiveOpts & { objective?: Objective } = {}): RankedPicks {
  const objective = opts.objective ?? "expected";
  const key = (m: JlcsMetrics) => (objective === "best4" ? m.expAbove : m.expPoints);
  const C = metrics.length;
  const order = [...Array(C).keys()].sort((a, b) => key(metrics[b]) - key(metrics[a]));
  const balanced = order[0];
  let maxWin = 0;
  let safe = 0;
  for (let c = 1; c < C; c++) {
    if (metrics[c].pFirst > metrics[maxWin].pFirst) maxWin = c;
    const ds = metrics[c].pTop25pct - metrics[safe].pTop25pct;
    if (ds > 1e-9 || (Math.abs(ds) <= 1e-9 && metrics[c].expPoints > metrics[safe].expPoints)) safe = c;
  }
  const top = valueBySim(tab, balanced, fieldSize, objective, opts);
  const T = tab.T;
  let recommended = balanced;
  for (const c of order.slice(1, 25)) {
    const v = valueBySim(tab, c, fieldSize, objective, opts);
    let md = 0;
    for (let t = 0; t < T; t++) md += v[t] - top[t];
    md /= T;
    let s2 = 0;
    for (let t = 0; t < T; t++) s2 += (v[t] - top[t] - md) ** 2;
    const se = Math.sqrt(s2 / Math.max(1, T - 1)) / Math.sqrt(T);
    if (md < -se) continue;
    if (metrics[c].pFirst > metrics[recommended].pFirst) recommended = c;
  }
  return { balanced, maxWin, safe, recommended, order };
}
