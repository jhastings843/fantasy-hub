// Sharpen: is there a better version of a slice? (Jack, 2026-12-06: "before a
// bet goes live, is there a better version of this? I don't care if it's
// anytime touchdown or points for NBA or spreads for NFL".) Anytime TD went
// live betting ~36 a Sunday; edge 5+ and +2000 or shorter made more money on a
// quarter of the bets, and nothing in the app had looked.
//
// Pure. Takes every graded bet a slice keeps (its pool) and a fixed menu of
// narrower cuts (price caps and floors, edge and chance floors, one per game,
// top N a slate, and price cap x edge floor pairs), and says which cut, if any,
// beats what is bet now. lib/learning/sharpen-run.ts does the Redis, the trial
// switch and the push; lib/learning/refine.ts applies a stored cut to live bets.
//
// The bar (Jack, 2026-12-06): a cut passes when both halves of the season made
// money, it kept 20+ bets and 5+ winners, and it made more units than what is
// bet now, or at least 75% of the units on half the bets or fewer. "More" means
// by a margin (1u or 5%) on at least 10% fewer bets, so dropping one losing bet
// never counts as a better version, and a cut never bets more than what is bet
// now (first run, Dec 6: First Basket "+500 or longer" dropped 1 bet of 80 for
// +2.8u; Anytime TD "edge 2+, +2500 or shorter" beat the edge 5+ rule on 169
// bets against 65, which is the opposite of what Jack asked for).
//
// Risk, stated: ~50 cuts on one season's bets means one can pass by luck. The
// both-halves rule is the guard, every cut in place is re-judged against the
// full slice each week (`keep`), and Jack keeps or switches back each one.

import { implied } from "@/lib/props/parse";

/** One-sample t of xs against 0, capped (engine.ts tOf; copied so the engine can import this file). */
function tOf(xs: number[]): number {
  if (!xs.length) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((t, x) => t + (x - mean) ** 2, 0) / (xs.length - 1)) : 0;
  const raw = sd > 0 ? mean / (sd / Math.sqrt(xs.length)) : mean > 0 ? 99 : mean < 0 ? -99 : 0;
  return Math.round(Math.max(-99, Math.min(99, raw)) * 100) / 100;
}

export interface SharpenBet {
  game: string;
  /** Kickoff, ISO. The slate is its Eastern date. */
  at: string;
  /** Net units at the saved price, 1u risked. */
  net: number;
  /** Our chance on the side. */
  p?: number;
  /** American price. */
  price?: number;
  /** The section's own edge when it has no chance (CBB: points of spread). */
  edge?: number;
}

export type Cut =
  | { kind: "maxPrice"; v: number }
  | { kind: "minPrice"; v: number }
  /** `native`: the section's own edge (points), else our chance minus the price's break-even. */
  | { kind: "minEdge"; v: number; native?: boolean }
  | { kind: "minChance"; v: number }
  | { kind: "perGame"; by: "edge" | "p" }
  /** Top n a slate. Judged, never applied live: it needs a daily lock (First Basket has its own). */
  | { kind: "perSlate"; n: number; by: "edge" | "p" };

export interface Half {
  bets: number;
  units: number;
}

export interface Stats {
  bets: number;
  wins: number;
  units: number;
  /** Units per 100 bets. */
  roi: number;
  t: number;
  half1: Half;
  half2: Half;
  /** Bets per slate on average (over every slate in the pool) and the most on one. */
  perSlate: number;
  maxSlate: number;
}

export interface CutResult {
  cuts: Cut[];
  label: string;
  /** Can be applied to live bets (not a top-N-a-slate cut). */
  live: boolean;
  stats: Stats;
  pass: boolean;
}

export interface SharpenResult {
  /** Set when the pool is too small to judge; nothing else is filled. */
  skipped?: string;
  pool: number;
  /** First slate of the second half. */
  mid: string;
  current: { cuts: Cut[]; label: string; bets: number; stats: Stats };
  /** The slice with no cut (its own fixed rule still applied). */
  full: Stats;
  cuts: CutResult[];
  best?: CutResult;
  /** Only with a cut in place: does it still pass against the full slice? */
  keep?: boolean;
}

export const MIN_POOL = 40;
export const MIN_BETS = 20;
export const MIN_WINS = 5;
export const LEAN_SHARE = 0.75;
export const LEAN_BETS = 0.5;

const EPS = 1e-9;
const r2 = (x: number) => Math.round(x * 100) / 100;
const etDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const am = (p: number) => (p > 0 ? `+${p}` : `${p}`);

/** The bet's edge: its own when the section gives one, else our chance over the price's break-even. */
export function edgeOf(b: Pick<SharpenBet, "p" | "price" | "edge">): number | undefined {
  if (b.edge !== undefined) return b.edge;
  return b.p !== undefined && b.price !== undefined ? b.p - implied(b.price) : undefined;
}

/** Per-bet cuts only; a bet missing the field a cut needs is kept (never dropped for lack of data). */
export function keepsBet(cuts: Cut[], b: Partial<SharpenBet>): boolean {
  return cuts.every((c) => {
    switch (c.kind) {
      case "maxPrice":
        return b.price === undefined || b.price <= c.v;
      case "minPrice":
        return b.price === undefined || b.price >= c.v;
      case "minEdge": {
        const e = edgeOf(b);
        return e === undefined || e >= c.v - EPS;
      }
      case "minChance":
        return b.p === undefined || b.p >= c.v - EPS;
      default:
        return true;
    }
  });
}

const rank = (by: "edge" | "p") => (b: SharpenBet) => (by === "p" ? (b.p ?? -Infinity) : (edgeOf(b) ?? -Infinity));

/** Per-bet cuts first, then one per game, then top N a slate (input order kept). */
export function applyCuts<T extends SharpenBet>(cuts: Cut[], bets: T[]): T[] {
  let out = bets.filter((b) => keepsBet(cuts, b));
  for (const c of cuts)
    if (c.kind === "perGame") {
      const r = rank(c.by);
      const best = new Map<string, T>();
      for (const b of out) if (!best.has(b.game) || r(b) > r(best.get(b.game)!)) best.set(b.game, b);
      const keep = new Set(best.values());
      out = out.filter((b) => keep.has(b));
    }
  for (const c of cuts)
    if (c.kind === "perSlate") {
      const r = rank(c.by);
      const by = new Map<string, T[]>();
      for (const b of out) by.set(etDay(b.at), [...(by.get(etDay(b.at)) ?? []), b]);
      const keep = new Set([...by.values()].flatMap((xs) => [...xs].sort((a, b) => r(b) - r(a) || a.at.localeCompare(b.at)).slice(0, c.n)));
      out = out.filter((b) => keep.has(b));
    }
  return out;
}

function cutLabel(c: Cut): string {
  switch (c.kind) {
    case "maxPrice":
      return `${am(c.v)} or shorter`;
    case "minPrice":
      return `${am(c.v)} or longer`;
    case "minEdge":
      return c.native ? `edge ${r2(c.v)}+` : `edge ${Math.round(c.v * 100)}+ points`;
    case "minChance":
      return `our chance ${Math.round(c.v * 100)}%+`;
    case "perGame":
      return c.by === "p" ? "one per game (our likeliest)" : "one per game (biggest edge)";
    case "perSlate":
      return `top ${c.n} a slate by ${c.by === "p" ? "our chance" : "edge"}`;
  }
}

export const describeCuts = (cuts: Cut[]) => (cuts.length ? cuts.map(cutLabel).join(" and ") : "every bet the slice keeps");

const keyOf = (c: Cut) => JSON.stringify(c, Object.keys(c).sort());
export const sameCuts = (a: Cut[], b: Cut[]) => a.length === b.length && [...a].map(keyOf).sort().join() === [...b].map(keyOf).sort().join();

export function statsOf(bets: SharpenBet[], mid: string, slates: number): Stats {
  const half = (xs: SharpenBet[]): Half => ({ bets: xs.length, units: r2(xs.reduce((a, b) => a + b.net, 0)) });
  const perDay = new Map<string, number>();
  for (const b of bets) perDay.set(etDay(b.at), (perDay.get(etDay(b.at)) ?? 0) + 1);
  const units = r2(bets.reduce((a, b) => a + b.net, 0));
  return {
    bets: bets.length,
    wins: bets.filter((b) => b.net > 0).length,
    units,
    roi: bets.length ? r2((100 * units) / bets.length) : 0,
    t: tOf(bets.map((b) => b.net)),
    half1: half(bets.filter((b) => etDay(b.at) < mid)),
    half2: half(bets.filter((b) => etDay(b.at) >= mid)),
    perSlate: slates ? r2(bets.length / slates) : 0,
    maxSlate: Math.max(0, ...perDay.values()),
  };
}

/** A better version must drop at least this share of the bets. */
export const MIN_DROP = 0.1;

/** Does `x` beat `cur` by Jack's bar? */
export function passes(x: Stats, cur: Stats): boolean {
  if (x.bets < MIN_BETS || x.wins < MIN_WINS || x.half1.units <= 0 || x.half2.units <= 0) return false;
  if (x.bets > (1 - MIN_DROP) * cur.bets) return false;
  const more = x.units >= cur.units + Math.max(1, 0.05 * Math.abs(cur.units));
  const lean = cur.units > 0 && x.units >= LEAN_SHARE * cur.units && x.bets <= LEAN_BETS * cur.bets;
  return more || lean;
}

const CAPS = [5000, 3000, 2500, 2000, 1500, 1200, 1000, 800, 600, 400, 300, 200, 150, 100, -110, -150];
const FLOORS = [-300, -200, -150, -110, 100, 150, 200, 300, 500];
const EDGES = [0.02, 0.03, 0.05, 0.07, 0.1];
const PAIR_EDGES = [0.02, 0.05, 0.1];

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** The cuts worth judging on these bets: only ones whose inputs exist and that leave enough bets. Loosest first, so a tie goes to the cut that changes least. */
export function menu(pool: SharpenBet[]): Cut[][] {
  const out: Cut[][] = [];
  const prices = pool.flatMap((b) => (b.price !== undefined ? [b.price] : []));
  const ps = pool.flatMap((b) => (b.p !== undefined ? [b.p] : []));
  const native = pool.some((b) => b.edge !== undefined);
  const edges = pool.flatMap((b) => {
    const e = edgeOf(b);
    return e !== undefined ? [e] : [];
  });
  const enough = (cuts: Cut[]) => pool.filter((b) => keepsBet(cuts, b)).length >= MIN_BETS;
  const bites = (cuts: Cut[]) => pool.some((b) => !keepsBet(cuts, b));
  const add = (cuts: Cut[]) => {
    if (bites(cuts) && enough(cuts) && !out.some((x) => sameCuts(x, cuts))) out.push(cuts);
  };
  const caps: Cut[] = prices.length ? CAPS.map((v) => ({ kind: "maxPrice", v }) as Cut).filter((c) => bites([c]) && enough([c])) : [];
  caps.forEach((c) => add([c]));
  if (prices.length) FLOORS.forEach((v) => add([{ kind: "minPrice", v }]));
  const edgeLadder = native ? [...new Set([0.25, 0.5, 0.75].map((q) => r2(quantile(edges, q))))] : EDGES;
  const edgeCut = (v: number): Cut => (native ? { kind: "minEdge", v, native: true } : { kind: "minEdge", v });
  if (edges.length) edgeLadder.forEach((v) => add([edgeCut(v)]));
  if (ps.length) [...new Set([0.25, 0.5, 0.75].map((q) => r2(quantile(ps, q))))].forEach((v) => add([{ kind: "minChance", v }]));
  if (edges.length && caps.length)
    for (const c of caps) for (const v of native ? edgeLadder : PAIR_EDGES) add([edgeCut(v), c]);
  // Set cuts: only on the rule's field, and one per game only where a game has more than one bet.
  const games = new Map<string, number>();
  for (const b of pool) games.set(b.game, (games.get(b.game) ?? 0) + 1);
  const multi = [...games.values()].some((n) => n > 1);
  for (const by of ["edge", "p"] as const) {
    const has = by === "p" ? ps.length > 0 : edges.length > 0;
    if (!has) continue;
    if (multi) out.push([{ kind: "perGame", by }]);
    for (const n of [1, 2, 3, 5]) out.push([{ kind: "perSlate", n, by }]);
  }
  return out;
}

/**
 * Judge every cut on the menu against what is bet now.
 *   pool:    every graded bet the live slice keeps (no carried-over bets)
 *   current: the cut in place now ([] for none)
 *   base:    the section's own fixed rule, applied on top of every cut (First Basket: one per game, top 2 a day)
 */
export function sharpen(pool: SharpenBet[], opts: { current: Cut[]; base?: Cut[] }): SharpenResult {
  const base = opts.base ?? [];
  const days = [...new Set(pool.map((b) => etDay(b.at)))].sort();
  const mid = days[Math.floor(days.length / 2)] ?? "";
  const run = (cuts: Cut[]) => applyCuts([...cuts, ...base], pool);
  const st = (cuts: Cut[]) => statsOf(run(cuts), mid, days.length);
  const currentBets = run(opts.current);
  const current = { cuts: opts.current, label: describeCuts(opts.current), bets: currentBets.length, stats: statsOf(currentBets, mid, days.length) };
  if (pool.length < MIN_POOL) {
    return { skipped: `only ${pool.length} bets graded; needs ${MIN_POOL} to judge a cut`, pool: pool.length, mid, current, full: current.stats, cuts: [] };
  }
  const full = st([]);
  const inPlace = opts.current.length > 0;
  const cuts: CutResult[] = menu(pool).map((c) => {
    const s = st(c);
    const live = !c.some((x) => x.kind === "perSlate");
    const changes = !sameCuts(c, opts.current) && !(s.bets === current.stats.bets && s.units === current.stats.units);
    return { cuts: c, label: describeCuts(c), live, stats: s, pass: live && changes && passes(s, current.stats) };
  });
  // Most units; then fewest bets; then the menu's order (loosest, simplest first).
  const best = cuts
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.pass)
    .sort((a, b) => b.c.stats.units - a.c.stats.units || a.c.stats.bets - b.c.stats.bets || a.i - b.i)[0]?.c;
  return {
    pool: pool.length,
    mid,
    current,
    full,
    cuts,
    ...(best ? { best } : {}),
    ...(inPlace ? { keep: passes(current.stats, full) } : {}),
  };
}
