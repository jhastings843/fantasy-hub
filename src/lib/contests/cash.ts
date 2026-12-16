// Cash-pool objective (Jack, 2026-12-16): expected dollars in a small private
// pool that pays the top score, with exact tie splits. Pure: no server
// imports, runs in tests, a worker or a server component.
//
// Payout rule (the tailgate pool, tailgate.ts): every entry at the top score
// splits the pot less the runner-up prize; every entry at the next score down
// splits the runner-up prize. If every entry ties, there is no runner-up and
// the top group splits the whole pot.
//
// Opponents: each simulated tournament gets its own fresh set of opponent
// brackets, drawn from the public model (champion by the public's champion
// shares, the rest of the bracket by sampleGiven). Fresh draws per sim, not a
// resampled pool: with 9 opponents the pool's exact makeup is the whole game,
// and fresh draws cost little (9 brackets x 11 games per sim).
//
// Per sim, only the opponents' top two distinct scores and how many sit at
// each matter: Jack's 1 or 2 entries can only land in the top two groups next
// to those. So a sim is stored as (o1, c1, o2, c2) and any bracket, or pair
// of brackets, is scored against every sim in one pass.
//
// Dollars are linear in the pot: a sim pays P * X + Y, with X = Jack's share
// of the top group and Y = 2nd-prize terms. Each option keeps the means and
// covariance of (X, Y), so the page can change the pot and still show exact
// expected dollars and standard errors.

import { gameTeams, mulberry32, picksFromRecord, picksToRecord, pickRows, pointTable, sampleGiven, type Picks, type PreparedBracket } from "./bracket";
import type { ScoringConfig } from "./types";

/* ---------------------------------------------------------------- payout */

/**
 * Exact payouts for one finished pool. Top score splits pot - second; next
 * score down splits second; everyone tied splits the whole pot.
 *
 *   splitPayouts([300, 300, 150], 75, 50) -> [12.5, 12.5, 50]
 *   splitPayouts([300, 150, 150], 75, 50) -> [25, 25, 25]
 *   splitPayouts([150, 150, 150], 75, 50) -> [25, 25, 25]
 */
export function splitPayouts(scores: number[], pot: number, second: number): number[] {
  if (!scores.length) return [];
  const top = Math.max(...scores);
  const below = scores.filter((s) => s < top);
  const out = scores.map(() => 0);
  const nTop = scores.length - below.length;
  if (!below.length) return out.map(() => pot / nTop);
  const sec = Math.max(...below);
  const nSec = below.filter((s) => s === sec).length;
  scores.forEach((s, i) => {
    if (s === top) out[i] = (pot - second) / nTop;
    else if (s === sec) out[i] = second / nSec;
  });
  return out;
}

/** One sim from Jack's side: the opponents' top two distinct scores (o2 unused when c2 = 0). */
export interface OppTop {
  o1: number;
  c1: number;
  o2: number;
  c2: number;
}

/**
 * Jack's share of each prize in one sim, for his entries' scores xs.
 * a: his fraction of the top group when a runner-up exists (pays pot - second).
 * b: his fraction of the top group when every entry ties (pays the whole pot).
 * s: his fraction of the runner-up group (pays second).
 * Dollars = a * (pot - second) + b * pot + s * second.
 */
export function jackShares(xs: ArrayLike<number>, o: OppTop): { a: number; b: number; s: number } {
  let top = -Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i] > top) top = xs[i];
  if (o.c1 > 0 && o.o1 > top) top = o.o1;
  const at = (v: number) => {
    let mine = 0;
    for (let i = 0; i < xs.length; i++) if (xs[i] === v) mine++;
    let all = mine;
    if (o.c1 > 0 && o.o1 === v) all += o.c1;
    if (o.c2 > 0 && o.o2 === v) all += o.c2;
    return { mine, all };
  };
  let sec = -Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i] < top && xs[i] > sec) sec = xs[i];
  if (o.c1 > 0 && o.o1 < top && o.o1 > sec) sec = o.o1;
  if (o.c2 > 0 && o.o2 < top && o.o2 > sec) sec = o.o2;
  const T = at(top);
  if (sec === -Infinity) return { a: 0, b: T.mine / T.all, s: 0 };
  const S = at(sec);
  return { a: T.mine / T.all, b: 0, s: S.mine / S.all };
}

/* ---------------------------------------------------------------- field */

export interface CashField {
  T: number;
  /** Opponent entries per sim. */
  nOpp: number;
  /** T tournaments, G winners each. */
  outcomes: Uint8Array;
  o1: Float32Array;
  c1: Uint8Array;
  o2: Float32Array;
  c2: Uint8Array;
  /** Points for team i winning game g: pts[g * n + i]. */
  pts: Float64Array;
}

/** Draw a champion by the public's champion shares. */
function championSampler(p: PreparedBracket) {
  const final = p.G - 1;
  const cdf = new Float64Array(p.n);
  let s = 0;
  for (let i = 0; i < p.n; i++) cdf[i] = s += Math.max(0, p.pubGame[final * p.n + i]);
  return (u: number) => {
    const x = u * s;
    for (let i = 0; i < p.n; i++) if (x <= cdf[i]) return i;
    return p.n - 1;
  };
}

/** T tournaments from our odds, and nOpp fresh public brackets in each. */
export function simulateCashField(p: PreparedBracket, scoring: ScoringConfig, { T = 100_000, nOpp = 9, seed = 11 }: { T?: number; nOpp?: number; seed?: number } = {}): CashField {
  const rand = mulberry32(seed);
  const { G, n, win } = p;
  const pts = pointTable(p, scoring);
  const outcomes = new Uint8Array(T * G);
  const o1 = new Float32Array(T);
  const o2 = new Float32Array(T);
  const c1 = new Uint8Array(T);
  const c2 = new Uint8Array(T);
  const champ = championSampler(p);
  const buf = new Uint8Array(G);
  for (let t = 0; t < T; t++) {
    const at = t * G;
    for (let g = 0; g < G; g++) {
      const [a, b] = gameTeams(p, g, outcomes, at);
      outcomes[at + g] = rand() < win[a * n + b] ? a : b;
    }
    let t1 = -Infinity;
    let n1 = 0;
    let t2 = -Infinity;
    let n2 = 0;
    for (let k = 0; k < nOpp; k++) {
      sampleGiven(buf, 0, rand, p, champ(rand()));
      let s = 0;
      for (let g = 0; g < G; g++) if (buf[g] === outcomes[at + g]) s += pts[g * n + buf[g]];
      if (s > t1) {
        t2 = t1;
        n2 = n1;
        t1 = s;
        n1 = 1;
      } else if (s === t1) n1++;
      else if (s > t2) {
        t2 = s;
        n2 = 1;
      } else if (s === t2) n2++;
    }
    o1[t] = n1 ? t1 : 0;
    c1[t] = n1;
    o2[t] = n2 ? t2 : 0;
    c2[t] = n2;
  }
  return { T, nOpp, outcomes, o1, c1, o2, c2, pts };
}

/** A bracket's points in every sim of the field. */
export function cashScores(p: PreparedBracket, field: CashField, picks: ArrayLike<number>): Float32Array {
  const { G, n } = p;
  const out = new Float32Array(field.T);
  for (let t = 0; t < field.T; t++) {
    const at = t * G;
    let s = 0;
    for (let g = 0; g < G; g++) if (picks[g] === field.outcomes[at + g]) s += field.pts[g * n + picks[g]];
    out[t] = s;
  }
  return out;
}

/* ---------------------------------------------------------------- stats */

/** Per-sim dollars = pot * X + Y. Means and (co)variances, so any pot gives an exact mean and SE. */
export interface LinearStat {
  T: number;
  mx: number;
  my: number;
  vxx: number;
  vyy: number;
  vxy: number;
}

export function linearStat(X: Float64Array, Y: Float64Array): LinearStat {
  const T = X.length;
  let mx = 0;
  let my = 0;
  for (let t = 0; t < T; t++) {
    mx += X[t];
    my += Y[t];
  }
  mx /= T;
  my /= T;
  let vxx = 0;
  let vyy = 0;
  let vxy = 0;
  for (let t = 0; t < T; t++) {
    const dx = X[t] - mx;
    const dy = Y[t] - my;
    vxx += dx * dx;
    vyy += dy * dy;
    vxy += dx * dy;
  }
  const d = Math.max(1, T - 1);
  return { T, mx, my, vxx: vxx / d, vyy: vyy / d, vxy: vxy / d };
}

/** Mean dollars and its standard error at a pot. */
export function statAt(s: LinearStat, pot: number): { mean: number; se: number } {
  const v = pot * pot * s.vxx + s.vyy + 2 * pot * s.vxy;
  return { mean: pot * s.mx + s.my, se: Math.sqrt(Math.max(0, v) / s.T) };
}

/**
 * jackShares for one or two entries without allocating (the hot loop). x1 is
 * ignored when two is false. Writes [a, b, s] into out.
 */
export function sharesFast(x0: number, x1: number, two: boolean, o1: number, c1: number, o2: number, c2: number, out: Float64Array): void {
  let top = x0;
  if (two && x1 > top) top = x1;
  if (c1 > 0 && o1 > top) top = o1;
  let sec = -Infinity;
  if (x0 < top) sec = x0;
  if (two && x1 < top && x1 > sec) sec = x1;
  if (c1 > 0 && o1 < top && o1 > sec) sec = o1;
  if (c2 > 0 && o2 < top && o2 > sec) sec = o2;
  const mineT = (x0 === top ? 1 : 0) + (two && x1 === top ? 1 : 0);
  const allT = mineT + (c1 > 0 && o1 === top ? c1 : 0) + (c2 > 0 && o2 === top ? c2 : 0);
  if (sec === -Infinity) {
    out[0] = 0;
    out[1] = mineT / allT;
    out[2] = 0;
    return;
  }
  const mineS = (x0 === sec ? 1 : 0) + (two && x1 === sec ? 1 : 0);
  const allS = mineS + (c1 > 0 && o1 === sec ? c1 : 0) + (c2 > 0 && o2 === sec ? c2 : 0);
  out[0] = mineT / allT;
  out[1] = 0;
  out[2] = mineS / allS;
}

/** Per-sim dollars as pot * X + Y for Jack's entries (1 or 2), plus how often each prize lands. */
export interface EntrySims {
  X: Float64Array;
  Y: Float64Array;
  /** P(his entries alone hold 1st). */
  pSole1: number;
  /** P(he shares 1st with someone else). */
  pShare1: number;
  /** P(he holds or shares the runner-up prize). */
  pSecond: number;
}

/** potOffset: what his extra entries add to the base pot (a second entry adds fee[1] - fee[0]). */
export function entrySims(field: CashField, entries: Float32Array[], second: number, potOffset = 0): EntrySims {
  if (entries.length < 1 || entries.length > 2) throw new Error("1 or 2 entries");
  const T = field.T;
  const X = new Float64Array(T);
  const Y = new Float64Array(T);
  const sh = new Float64Array(3);
  const e0 = entries[0];
  const e1 = entries[1] ?? entries[0];
  const two = entries.length === 2;
  let sole = 0;
  let share = 0;
  let sec = 0;
  for (let t = 0; t < T; t++) {
    sharesFast(e0[t], e1[t], two, field.o1[t], field.c1[t], field.o2[t], field.c2[t], sh);
    const f = sh[0] + sh[1];
    // dollars = a (P + off - second) + b (P + off) + s second, with P the base pot.
    X[t] = f;
    Y[t] = f * potOffset + (sh[2] - sh[0]) * second;
    if (f >= 1 - 1e-12) sole++;
    else if (f > 0) share++;
    if (sh[2] > 0) sec++;
  }
  return { X, Y, pSole1: sole / T, pShare1: share / T, pSecond: sec / T };
}

/** Mean dollars at a pot (pot already includes any extra entry), no arrays kept: the search loop. */
export function meanDollars(field: CashField, entries: Float32Array[], second: number, pot: number): number {
  const sh = new Float64Array(3);
  const e0 = entries[0];
  const e1 = entries[1] ?? entries[0];
  const two = entries.length === 2;
  const { o1, c1, o2, c2 } = field;
  let A = 0;
  let B = 0;
  let S = 0;
  for (let t = 0; t < field.T; t++) {
    sharesFast(e0[t], e1[t], two, o1[t], c1[t], o2[t], c2[t], sh);
    A += sh[0];
    B += sh[1];
    S += sh[2];
  }
  return (A * (pot - second) + B * pot + S * second) / field.T;
}

/** Paired difference of two options on the same sims, A minus B, as a linear stat. */
export function diffStat(A: EntrySims, B: EntrySims): LinearStat {
  const T = A.X.length;
  const X = new Float64Array(T);
  const Y = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    X[t] = A.X[t] - B.X[t];
    Y[t] = A.Y[t] - B.Y[t];
  }
  return linearStat(X, Y);
}

/* ---------------------------------------------------------------- search */

/**
 * Change the pick in game g to the other team, and carry the new winner as
 * far as the old one went; any later pick left without its team goes to the
 * model favorite of that game.
 */
export function flipPick(p: PreparedBracket, picks: Picks, g: number): Picks {
  const out = picks.slice() as Picks;
  const [a, b] = gameTeams(p, g, out);
  const x = out[g] === a ? b : a;
  out[g] = x;
  for (let h = g + 1; h < p.G; h++) {
    const [c, d] = gameTeams(p, h, out);
    if (out[h] === c || out[h] === d) continue;
    out[h] = x === c || x === d ? x : p.win[c * p.n + d] >= 0.5 ? c : d;
  }
  return out;
}

/**
 * Hill climb one bracket: try every one-game flip, keep the best if it beats
 * the current bracket by more than `minSe` paired standard errors on the
 * search sims, repeat. `partner`: a fixed second entry (the JLCS bracket),
 * so the climb improves the pair; potOffset then adds the second fee.
 */
export function hillClimb(
  p: PreparedBracket,
  field: CashField,
  start: Picks,
  second: number,
  pot: number,
  { minSe = 2, maxSteps = 12, partner = null as Float32Array | null, potOffset = 0 } = {},
): { picks: Picks; steps: number } {
  const set = (s: Float32Array) => (partner ? [s, partner] : [s]);
  let cur = start;
  let base = entrySims(field, set(cashScores(p, field, cur)), second, potOffset);
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    let best: { picks: Picks; sims: EntrySims; gain: number } | null = null;
    for (let g = 0; g < p.G; g++) {
      const nb = flipPick(p, cur, g);
      const sims = entrySims(field, set(cashScores(p, field, nb)), second, potOffset);
      const d = statAt(diffStat(sims, base), pot);
      if (d.mean > minSe * d.se && (!best || d.mean > best.gain)) best = { picks: nb, sims, gain: d.mean };
    }
    if (!best) break;
    cur = best.picks;
    base = best.sims;
  }
  return { picks: cur, steps };
}

/* ---------------------------------------------------------------- analysis */

export interface CashRow {
  slot: string;
  round: number;
  roundName: string;
  teamId: string;
  teamAbbr: string;
  oppId: string;
  oppAbbr: string;
  /** Our chance the team wins this game. */
  model: number;
  /** Our head-to-head chance in this matchup. */
  h2h: number;
  /** Public share picking it to win this game. */
  pub: number;
  pubKnown: boolean;
  /** True when this pick differs from Jack's current bracket. */
  changed: boolean;
}

export interface CashBracket {
  label: string;
  picks: Record<string, string>;
  champion: { id: string; name: string; abbr: string; seed: number; model: number; pub: number };
  rows: CashRow[];
}

export type CashOptionId = "A" | "B" | "Bsimple" | "C" | "current" | "freePair";

export interface CashOption {
  id: CashOptionId;
  label: string;
  /** Labels of the brackets entered in this pool. */
  entries: string[];
  /** Buy-in for this many entries. */
  cost: number;
  /** What the extra entries add to the base pot. */
  potOffset: number;
  /** Dollars won before the buy-in, as pot * X + Y (pot = the base pot, one entry from Jack). */
  pay: LinearStat;
  /** Paired difference in dollars won vs option A, same sims (subtract the cost gap for net). */
  vsA: LinearStat | null;
  pSole1: number;
  pShare1: number;
  pSecond: number;
}

export interface CashScenario {
  id: string;
  label: string;
  /** Opponent entries (everyone but Jack). */
  nOpp: number;
  /** Pot with Jack in for one entry (an estimate; the page lets him change it). */
  pot: number;
  /** Best single bracket (option A). */
  best: CashBracket;
  /** Best bracket to pair with the JLCS bracket (option B's other entry). */
  partner: CashBracket;
  current: CashBracket;
  jlcs: CashBracket;
  freePair: [CashBracket, CashBracket];
  /** Hill-climb moves past the best candidate, for the single and the partner. */
  climb: { single: number; partner: number };
  options: CashOption[];
}

export interface CashPoolInput {
  /** Runner-up prize. */
  second: number;
  /** Buy-in by entry count: fee[0] for one entry, fee[1] for two. */
  fee: number[];
  scenarios: { id: string; label: string; nOpp: number; pot: number }[];
  /** Jack's current bracket and the JLCS bracket, as { slot: team id }. */
  current: Record<string, string>;
  jlcs: Record<string, string>;
  currentLabel: string;
  jlcsLabel: string;
  /** Sims for the search, and fresh sims for the reported numbers. */
  Tsearch?: number;
  Treport?: number;
  seed?: number;
  /** Top singles paired with every candidate in the free-pair search. */
  pairTop?: number;
}

export interface CashPoolResult {
  scenarios: CashScenario[];
  sims: { search: number; report: number };
  /** Distinct brackets searched (engine's candidates, current, JLCS, climbs). */
  searched: number;
}

function view(p: PreparedBracket, picks: Picks, label: string, current: Picks | null): CashBracket {
  const final = p.G - 1;
  const ch = p.teams[picks[final]];
  return {
    label,
    picks: picksToRecord(p, picks),
    champion: { id: ch.id, name: ch.name, abbr: ch.abbr, seed: ch.seed, model: p.gameWin[final * p.n + picks[final]], pub: p.pubGame[final * p.n + picks[final]] },
    rows: pickRows(p, picks).map((r) => ({
      slot: r.slot,
      round: r.round,
      roundName: p.config.rounds[r.round] ?? `Round ${r.round + 1}`,
      teamId: p.teams[r.team].id,
      teamAbbr: p.teams[r.team].abbr,
      oppId: p.teams[r.opp].id,
      oppAbbr: p.teams[r.opp].abbr,
      model: r.model,
      h2h: r.h2h,
      pub: r.pub,
      pubKnown: r.pubKnown,
      changed: current ? current[r.game] !== picks[r.game] : false,
    })),
  };
}

const keyOf = (x: ArrayLike<number>) => Array.from(x).join(",");

/**
 * The whole cash-pool read: search the candidates (plus hill climbs) on one
 * set of sims, then score the options on a fresh set so the reported dollars
 * aren't flattered by the search.
 */
export function analyzeCashPool(p: PreparedBracket, scoring: ScoringConfig, pool: Picks[], input: CashPoolInput): CashPoolResult {
  const Ts = input.Tsearch ?? 40_000;
  const Tr = input.Treport ?? 150_000;
  const seed = input.seed ?? 11;
  const pairTop = input.pairTop ?? 12;
  const { second, fee } = input;
  const extra = fee[1] - fee[0];
  const cur = picksFromRecord(p, input.current).picks;
  const jl = picksFromRecord(p, input.jlcs).picks;
  let searched = 0;

  const scenarios = input.scenarios.map((sc, si): CashScenario => {
    const fs = simulateCashField(p, scoring, { T: Ts, nOpp: sc.nOpp, seed: seed + 100 * si });
    const pot2 = sc.pot + extra;
    const seen = new Map<string, { x: Picks; s: Float32Array }>();
    const add = (x: Picks) => {
      const k = keyOf(x);
      if (!seen.has(k)) seen.set(k, { x, s: cashScores(p, fs, x) });
      return seen.get(k)!;
    };
    for (const x of [...pool, cur, jl]) add(x);

    // Best single, then a climb from it.
    const rankSingles = () => [...seen.values()].map((o) => ({ ...o, ev: meanDollars(fs, [o.s], second, sc.pot) })).sort((a, b) => b.ev - a.ev);
    let singles = rankSingles();
    const climbS = hillClimb(p, fs, singles[0].x, second, sc.pot);
    add(climbS.picks);
    singles = rankSingles();
    const best = singles[0];

    // Best partner for the JLCS bracket, then a climb with the JLCS bracket fixed.
    const jlS = add(jl).s;
    const jlKey = keyOf(jl);
    const partnerOf = () => {
      let top: { x: Picks; s: Float32Array } | null = null;
      let ev = -Infinity;
      for (const o of seen.values()) {
        if (keyOf(o.x) === jlKey) continue;
        const v = meanDollars(fs, [o.s, jlS], second, pot2);
        if (v > ev) {
          ev = v;
          top = o;
        }
      }
      return top!;
    };
    const climbP = hillClimb(p, fs, partnerOf().x, second, sc.pot, { partner: jlS, potOffset: extra });
    add(climbP.picks);
    const partner = partnerOf();

    // Best free pair: the top singles against everything searched.
    const all = [...seen.values()];
    let pair: [Picks, Picks] = [best.x, singles[1].x];
    let pEv = -Infinity;
    for (const a of singles.slice(0, pairTop))
      for (const b of all) {
        if (keyOf(a.x) === keyOf(b.x)) continue;
        const v = meanDollars(fs, [a.s, b.s], second, pot2);
        if (v > pEv) {
          pEv = v;
          pair = [a.x, b.x];
        }
      }
    searched = Math.max(searched, seen.size);

    // Report on fresh sims.
    const fr = simulateCashField(p, scoring, { T: Tr, nOpp: sc.nOpp, seed: seed + 100 * si + 50 });
    const S = (x: Picks) => cashScores(p, fr, x);
    const sBest = S(best.x);
    const sJl = S(jl);
    const sims: Record<CashOptionId, EntrySims> = {
      A: entrySims(fr, [sBest], second),
      B: entrySims(fr, [S(partner.x), sJl], second, extra),
      Bsimple: entrySims(fr, [sBest, sJl], second, extra),
      C: entrySims(fr, [sJl], second),
      current: entrySims(fr, [S(cur)], second),
      freePair: entrySims(fr, [S(pair[0]), S(pair[1])], second, extra),
    };
    const curV = view(p, cur, input.currentLabel, null);
    const bestV = view(p, best.x, "Best single bracket", cur);
    const partV = view(p, partner.x, "Partner for the JLCS bracket", cur);
    const jlV = view(p, jl, input.jlcsLabel, cur);
    const pairV: [CashBracket, CashBracket] = [view(p, pair[0], "Free pair, bracket 1", cur), view(p, pair[1], "Free pair, bracket 2", cur)];
    const opt = (id: CashOptionId, label: string, entries: string[], n: 1 | 2): CashOption => {
      const e = sims[id];
      return { id, label, entries, cost: fee[n - 1], potOffset: n === 2 ? extra : 0, pay: linearStat(e.X, e.Y), vsA: id === "A" ? null : diffStat(e, sims.A), pSole1: e.pSole1, pShare1: e.pShare1, pSecond: e.pSecond };
    };
    return {
      id: sc.id,
      label: sc.label,
      nOpp: sc.nOpp,
      pot: sc.pot,
      best: bestV,
      partner: partV,
      current: curV,
      jlcs: jlV,
      freePair: pairV,
      climb: { single: climbS.steps, partner: climbP.steps },
      options: [
        opt("A", "1 entry: best single bracket", [bestV.label], 1),
        opt("B", "2 entries: JLCS bracket + its best partner", [partV.label, jlV.label], 2),
        opt("Bsimple", "2 entries: best single + JLCS bracket", [bestV.label, jlV.label], 2),
        opt("C", "1 entry: the JLCS bracket", [jlV.label], 1),
        opt("current", "1 entry: your current Georgia bracket", [curV.label], 1),
        opt("freePair", "Best free pair (reference only)", [pairV[0].label, pairV[1].label], 2),
      ],
    };
  });
  return { scenarios, sims: { search: Ts, report: Tr }, searched };
}

/** Expected dollars won, net of the buy-in, and the SE, for an option at a base pot. */
export function optionNet(o: CashOption, pot: number): { ev: number; net: number; se: number } {
  const s = statAt(o.pay, pot);
  return { ev: s.mean, net: s.mean - o.cost, se: s.se };
}

/** Net dollars vs option A (cost gap included) and its paired SE, at a base pot. */
export function netVsA(o: CashOption, a: CashOption, pot: number): { mean: number; se: number } | null {
  if (!o.vsA) return null;
  const s = statAt(o.vsA, pot);
  return { mean: s.mean - (o.cost - a.cost), se: s.se };
}
