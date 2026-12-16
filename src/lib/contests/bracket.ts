// General single-elimination bracket with byes (Jack, 2026-12-16). Pure: no
// server imports, runs in a browser worker and in tests. Generalizes the
// March Madness optimizer in src/lib/models/cbb/bracket.ts from a fixed
// 64-team tree to any bracket listed game by game (BracketConfig), so the
// 12-team CFP with four byes works the same way.
//
// 1. Exact odds. P(team wins game g) by dynamic programming over the games:
//    a team's chance to come out of each side times its chance to beat
//    whoever comes out of the other side. Head-to-head chances come from the
//    ratings (phi of the margin over sigma, home edge where a side hosts)
//    unless a matchup override gives the market's number.
// 2. The public. Base estimate as in cbb: the model chance sharpened by
//    PUBLIC_GAMMA, blended with a seed prior. Then fit to whatever shares are
//    posted: a per-team tilt (log odds) so the public's champion shares match
//    ESPN's, then per-round tilts so any posted per-game shares match. Shares
//    nobody posted stay estimates and are flagged.
// 3. Pool. Simulate T tournaments and K public brackets in champion groups
//    (sampled conditional on the champion), and keep for each candidate and
//    sim the share of opponents above it and tied with it (q arrays).

import { mulberry32, MIN_GROUP_SHARE, MIN_GROUP_SIZE, MIN_UPSET_CHANCE, PUBLIC_GAMMA, PUBLIC_SEED_EXP, PUBLIC_SEED_WEIGHT, TAIL_N } from "@/lib/models/cbb/bracket";
import { phi } from "@/lib/models/cbb/model";
import { pickPoints } from "./scoring";
import type { BracketConfig, ContestData, ContestTeam, ScoringConfig } from "./types";

export { mulberry32 };

/* ---------------------------------------------------------------- prepared */

export interface PreparedBracket {
  config: BracketConfig;
  /** Teams by seed (index 0 = 1 seed). Every array below indexes teams this way. */
  teams: ContestTeam[];
  n: number;
  /** Games, in config order. */
  G: number;
  /** Rounds. */
  R: number;
  slots: string[];
  roundOf: Int8Array;
  /** feed[2g + s]: the feeder game index for side s, or -(team + 1) for a seeded team. */
  feed: Int16Array;
  /** Teams that can come out of each side of each game: sideTeams[g][s]. */
  sideTeams: number[][][];
  /** side[g * n + i]: 0 or 1 if team i can reach game g on that side, else -1. */
  side: Int8Array;
  /** The game team i plays in round r, or -1 (a bye, or a round it can't be in): gameOf[i * R + r]. */
  gameOf: Int16Array;
  /** Our head-to-head chances, n x n, for the pairs that can meet (others 0.5). */
  win: Float64Array;
  /** P(team i wins game g): gameWin[g * n + i]. */
  gameWin: Float64Array;
  /** P(team i wins its round-r game): adv[r][i] (0 on a bye). */
  adv: number[][];
  /** The public's head-to-head chance in round r: pubWin[r * n * n + i * n + j]. */
  pubWin: Float64Array;
  /** Public share picking team i to win game g. */
  pubGame: Float64Array;
  /** Public share picking team i to win its round-r game. */
  pub: number[][];
  /** True where pub[r][i] matches a posted share; false where it is our estimate. */
  pubKnown: boolean[][];
  /** True when any share a team could get is an estimate. */
  pubEstimated: boolean;
  /** Plain notes on anything skipped or estimated. */
  warnings: string[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const logit = (p: number) => Math.log(clamp(p, 1e-9, 1 - 1e-9) / (1 - clamp(p, 1e-9, 1 - 1e-9)));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Validate the config and lay out sides, teams per side, and rounds. */
function layout(config: BracketConfig, teams: ContestTeam[]) {
  const n = teams.length;
  const G = config.games.length;
  const R = config.rounds.length;
  const bySeed = new Map(teams.map((t, i) => [t.seed, i]));
  const index = new Map<string, number>();
  const feed = new Int16Array(2 * G);
  const sideTeams: number[][][] = [];
  const roundOf = new Int8Array(G);
  config.games.forEach((g, gi) => {
    if (index.has(g.slot)) throw new Error(`Duplicate game slot ${g.slot}`);
    if (g.round < 0 || g.round >= R) throw new Error(`Game ${g.slot} has round ${g.round}, bracket has ${R} rounds`);
    roundOf[gi] = g.round;
    const st: number[][] = [];
    g.sides.forEach((s, si) => {
      if ("seed" in s) {
        const t = bySeed.get(s.seed);
        if (t === undefined) throw new Error(`No team with seed ${s.seed} for game ${g.slot}`);
        feed[2 * gi + si] = -(t + 1);
        st.push([t]);
      } else {
        const f = index.get(s.winnerOf);
        if (f === undefined) throw new Error(`Game ${g.slot} is fed by ${s.winnerOf}, which must be listed before it`);
        feed[2 * gi + si] = f;
        st.push([...sideTeams[f][0], ...sideTeams[f][1]]);
      }
    });
    sideTeams.push(st);
    index.set(g.slot, gi);
  });
  const side = new Int8Array(G * n).fill(-1);
  const gameOf = new Int16Array(n * R).fill(-1);
  for (let g = 0; g < G; g++)
    for (let s = 0; s < 2; s++)
      for (const i of sideTeams[g][s]) {
        side[g * n + i] = s;
        gameOf[i * R + roundOf[g]] = g;
      }
  const last = G - 1;
  if (sideTeams[last][0].length + sideTeams[last][1].length !== n) throw new Error("The last game must be the title game every team feeds into");
  return { n, G, R, feed, sideTeams, side, gameOf, roundOf, index, slots: config.games.map((g) => g.slot) };
}

/** P(i wins g) for every game, given a head-to-head rule for game g. */
function gameDP(L: { n: number; G: number; feed: Int16Array; sideTeams: number[][][] }, P: (g: number, i: number, j: number) => number, out?: Float64Array): Float64Array {
  const { n, G, feed, sideTeams } = L;
  const gw = out ?? new Float64Array(G * n);
  gw.fill(0);
  const reach = (g: number, s: number, i: number) => {
    const f = feed[2 * g + s];
    return f < 0 ? 1 : gw[f * n + i];
  };
  for (let g = 0; g < G; g++) {
    const [A, B] = sideTeams[g];
    for (const i of A) {
      const ri = reach(g, 0, i);
      if (!ri) continue;
      let s = 0;
      for (const j of B) s += reach(g, 1, j) * P(g, i, j);
      gw[g * n + i] = ri * s;
    }
    for (const j of B) {
      const rj = reach(g, 1, j);
      if (!rj) continue;
      let s = 0;
      for (const i of A) s += reach(g, 0, i) * P(g, j, i);
      gw[g * n + j] = rj * s;
    }
  }
  return gw;
}

function perRound(L: { n: number; G: number; R: number; roundOf: Int8Array }, gw: Float64Array): number[][] {
  const out = Array.from({ length: L.R }, () => new Array<number>(L.n).fill(0));
  for (let g = 0; g < L.G; g++) for (let i = 0; i < L.n; i++) out[L.roundOf[g]][i] += gw[g * L.n + i];
  return out;
}

/** Iterations for fitting public tilts to posted shares. */
const FIT_ITERS = 300;

export function prepareBracket(config: BracketConfig, data: Pick<ContestData, "teams" | "sigma" | "homeEdge" | "matchups" | "public">): PreparedBracket {
  const warnings: string[] = [];
  const teams = [...data.teams].sort((a, b) => a.seed - b.seed);
  const L = layout(config, teams);
  const { n, G, R, side, sideTeams, roundOf } = L;
  const idx = new Map(teams.map((t, i) => [t.id, i]));

  // Our head-to-head chances, set per game so a hosting side gets its edge.
  const win = new Float64Array(n * n).fill(0.5);
  const override = new Map<string, number>();
  for (const m of data.matchups ?? []) {
    const a = idx.get(m.a);
    const b = idx.get(m.b);
    if (a === undefined || b === undefined) {
      warnings.push(`Matchup ${m.a} vs ${m.b} skipped: team not in the field`);
      continue;
    }
    override.set(`${a},${b}`, clamp(m.pA, 0.001, 0.999));
  }
  for (let g = 0; g < G; g++) {
    const host = config.games[g].sideZeroHome ? 0 : -1;
    for (const i of sideTeams[g][0])
      for (const j of sideTeams[g][1]) {
        let p = override.get(`${i},${j}`);
        if (p === undefined) {
          const o = override.get(`${j},${i}`);
          if (o !== undefined) p = 1 - o;
        }
        if (p === undefined) p = phi((teams[i].rating - teams[j].rating + (host === 0 ? data.homeEdge : 0)) / data.sigma);
        win[i * n + j] = p;
        win[j * n + i] = 1 - p;
      }
  }
  const gameWin = gameDP(L, (_g, i, j) => win[i * n + j]);
  const adv = perRound(L, gameWin);

  // The public: base estimate (cbb's formula), then tilts fit to posted shares.
  const base = new Float64Array(n * n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const p = win[i * n + j];
      const a = Math.pow(p, PUBLIC_GAMMA);
      const b = Math.pow(1 - p, PUBLIC_GAMMA);
      const sharp = a + b > 0 ? a / (a + b) : 0.5;
      const si = Math.pow(teams[i].seed, PUBLIC_SEED_EXP);
      const sj = Math.pow(teams[j].seed, PUBLIC_SEED_EXP);
      base[i * n + j] = logit((1 - PUBLIC_SEED_WEIGHT) * sharp + PUBLIC_SEED_WEIGHT * (sj / (si + sj)));
    }

  // Posted targets per game: tgt[g * n + i], NaN where unknown.
  const tgt = new Float64Array(G * n).fill(NaN);
  const final = G - 1;
  for (const [slot, m] of Object.entries(data.public?.byGame ?? {})) {
    const g = L.index.get(slot);
    if (g === undefined) {
      warnings.push(`Public shares for unknown game ${slot} skipped`);
      continue;
    }
    for (const [tid, v] of Object.entries(m)) {
      const i = idx.get(tid);
      if (i === undefined || side[g * n + i] < 0 || !Number.isFinite(v)) continue;
      tgt[g * n + i] = clamp(v, 1e-5, 1);
    }
  }
  for (const [tid, s] of Object.entries(data.public?.champion ?? {})) {
    const i = idx.get(tid);
    if (i === undefined) {
      warnings.push(`Champion share for ${tid} skipped: team not in the field`);
      continue;
    }
    if (Number.isFinite(s)) tgt[final * n + i] = clamp(s, 1e-5, 1);
  }

  const tau = new Float64Array(R * n);
  const pubP = (g: number, i: number, j: number) => sigmoid(base[i * n + j] + tau[roundOf[g] * n + i] - tau[roundOf[g] * n + j]);
  const gw = new Float64Array(G * n);

  /** Targets for one game: known teams, plus the unknown group's remainder. */
  const gameTargets = (g: number) => {
    const teamsIn = [...sideTeams[g][0], ...sideTeams[g][1]];
    const known = teamsIn.filter((i) => !Number.isNaN(tgt[g * n + i]));
    const unknown = teamsIn.filter((i) => Number.isNaN(tgt[g * n + i]));
    let sumK = known.reduce((a, i) => a + tgt[g * n + i], 0);
    const scale = unknown.length ? (sumK > 0.999 ? 0.999 / sumK : 1) : sumK > 0 ? 1 / sumK : 1;
    sumK *= scale;
    return { known, unknown, scale, restTarget: Math.max(1e-4, 1 - sumK) };
  };

  // Stage 1: one tilt per team across all rounds, fit to the champion shares.
  const champT = gameTargets(final);
  if (champT.known.length) {
    for (let it = 0; it < FIT_ITERS; it++) {
      gameDP(L, pubP, gw);
      let worst = 0;
      for (const i of champT.known) {
        const d = Math.log((tgt[final * n + i] * champT.scale) / Math.max(1e-12, gw[final * n + i]));
        worst = Math.max(worst, Math.abs(d));
        for (let r = 0; r < R; r++) tau[r * n + i] = clamp(tau[r * n + i] + 0.6 * d, -20, 20);
      }
      if (champT.unknown.length) {
        const cur = champT.unknown.reduce((a, i) => a + gw[final * n + i], 0);
        const d = Math.log(champT.restTarget / Math.max(1e-12, cur));
        worst = Math.max(worst, Math.abs(d));
        for (const i of champT.unknown) for (let r = 0; r < R; r++) tau[r * n + i] = clamp(tau[r * n + i] + 0.6 * d, -20, 20);
      }
      if (worst < 1e-5) break;
    }
  }

  // Stage 2: round by round, per-round tilts fit to any posted per-game shares.
  for (let r = 0; r < R; r++) {
    for (let g = 0; g < G; g++) {
      if (roundOf[g] !== r) continue;
      const T = gameTargets(g);
      if (!T.known.length) continue;
      for (let it = 0; it < FIT_ITERS; it++) {
        gameDP(L, pubP, gw);
        let worst = 0;
        for (const i of T.known) {
          const d = Math.log((tgt[g * n + i] * T.scale) / Math.max(1e-12, gw[g * n + i]));
          worst = Math.max(worst, Math.abs(d));
          tau[r * n + i] = clamp(tau[r * n + i] + 0.6 * d, -20, 20);
        }
        if (T.unknown.length) {
          const cur = T.unknown.reduce((a, i) => a + gw[g * n + i], 0);
          const d = Math.log(T.restTarget / Math.max(1e-12, cur));
          worst = Math.max(worst, Math.abs(d));
          for (const i of T.unknown) tau[r * n + i] = clamp(tau[r * n + i] + 0.6 * d, -20, 20);
        }
        if (worst < 1e-5) break;
      }
    }
  }

  const pubWin = new Float64Array(R * n * n).fill(0.5);
  for (let g = 0; g < G; g++) {
    const r = roundOf[g];
    for (const i of sideTeams[g][0])
      for (const j of sideTeams[g][1]) {
        const p = pubP(g, i, j);
        pubWin[r * n * n + i * n + j] = p;
        pubWin[r * n * n + j * n + i] = 1 - p;
      }
  }
  const pubGame = gameDP(L, (g, i, j) => pubWin[roundOf[g] * n * n + i * n + j]);
  const pub = perRound(L, pubGame);
  const pubKnown = Array.from({ length: R }, () => new Array<boolean>(n).fill(false));
  let pubEstimated = false;
  for (let g = 0; g < G; g++)
    for (let i = 0; i < n; i++) {
      if (side[g * n + i] < 0) continue;
      if (!Number.isNaN(tgt[g * n + i])) pubKnown[roundOf[g]][i] = true;
      else pubEstimated = true;
    }

  return {
    config,
    teams,
    n,
    G,
    R,
    slots: L.slots,
    roundOf,
    feed: L.feed,
    sideTeams,
    side,
    gameOf: L.gameOf,
    win,
    gameWin,
    adv,
    pubWin,
    pubGame,
    pub,
    pubKnown,
    pubEstimated,
    warnings,
  };
}

/* ---------------------------------------------------------------- brackets */

/** A filled bracket: for each game (config order), the team index picked to win it. */
export type Picks = Uint8Array;

/** The two teams meeting in game g, given the picks (or outcomes) so far. */
export function gameTeams(p: Pick<PreparedBracket, "feed">, g: number, picks: ArrayLike<number>, at = 0): [number, number] {
  const f0 = p.feed[2 * g];
  const f1 = p.feed[2 * g + 1];
  return [f0 < 0 ? -f0 - 1 : picks[at + f0], f1 < 0 ? -f1 - 1 : picks[at + f1]];
}

/** Picks as { slot: team id }. */
export function picksToRecord(p: PreparedBracket, picks: Picks): Record<string, string> {
  return Object.fromEntries(p.slots.map((s, g) => [s, p.teams[picks[g]].id]));
}

/**
 * Picks from { slot: team id }. A missing or impossible pick is filled with
 * the model favorite of the two teams the earlier picks put in that game, and
 * counted in `filled`.
 */
export function picksFromRecord(p: PreparedBracket, rec: Record<string, string>): { picks: Picks; filled: number } {
  const idx = new Map(p.teams.map((t, i) => [t.id, i]));
  const picks = new Uint8Array(p.G);
  let filled = 0;
  for (let g = 0; g < p.G; g++) {
    const [a, b] = gameTeams(p, g, picks);
    const want = idx.get(rec[p.slots[g]]);
    if (want === a || want === b) picks[g] = want;
    else {
      picks[g] = p.win[a * p.n + b] >= 0.5 ? a : b;
      filled++;
    }
  }
  return { picks, filled };
}

/** Chance a bracket is perfect. */
export function bracketProb(p: PreparedBracket, picks: Picks): number {
  let lp = 0;
  for (let g = 0; g < p.G; g++) {
    const [a, b] = gameTeams(p, g, picks);
    const w = picks[g];
    lp += Math.log(p.win[w * p.n + (w === a ? b : a)]);
  }
  return Math.exp(lp);
}

/* ---------------------------------------------------------------- simulation */

export interface OppGroup {
  /** The group's champion, or -1 for the rest group. */
  champion: number;
  /** Public share on this champion (weights sum to 1). */
  weight: number;
  start: number;
  end: number;
}

export interface BracketSims {
  T: number;
  K: number;
  /** T simulated tournaments, G winners each. */
  outcomes: Uint8Array;
  /** K public brackets, G picks each, stored group by group. */
  opponents: Uint8Array;
  groups: OppGroup[];
}

/** Opponent group sizes: about K in all, by the square root of each group's public champion share, at least MIN_GROUP_SIZE. */
export function opponentGroups(p: PreparedBracket, K: number): { champion: number; weight: number; size: number }[] {
  const final = p.G - 1;
  const share = (i: number) => p.pubGame[final * p.n + i];
  const all = [...Array(p.n).keys()];
  const g: { champion: number; share: number }[] = all.filter((i) => share(i) >= MIN_GROUP_SHARE).map((i) => ({ champion: i, share: share(i) }));
  const tot = all.reduce((a, i) => a + share(i), 0) || 1;
  const rest = tot - g.reduce((a, x) => a + x.share, 0);
  if (rest > 1e-9) g.push({ champion: -1, share: rest });
  const root = g.reduce((a, x) => a + Math.sqrt(x.share), 0);
  return g.map((x) => ({ champion: x.champion, weight: x.share / tot, size: Math.max(MIN_GROUP_SIZE, Math.round((K * Math.sqrt(x.share)) / root)) }));
}

/**
 * One public bracket conditional on `champ` winning the title. fill(g, w)
 * makes w the winner of game g: w came out of its own side (filled the same
 * way), and its opponent is drawn from the other side by the public's chance
 * to get there times the public's chance w beats them (sampleGiven in cbb,
 * on a general tree).
 */
export function sampleGiven(out: Uint8Array, at: number, rand: () => number, p: PreparedBracket, champ: number) {
  const { n, feed, side, sideTeams, pubGame, pubWin, roundOf } = p;
  const fill = (g: number, w: number) => {
    out[at + g] = w;
    const s = side[g * n + w];
    const mine = feed[2 * g + s];
    const other = feed[2 * g + (1 - s)];
    if (mine >= 0) fill(mine, w);
    if (other < 0) return;
    const cands = sideTeams[g][1 - s];
    const off = roundOf[g] * n * n + w * n;
    let tot = 0;
    for (const j of cands) tot += pubGame[other * n + j] * pubWin[off + j];
    let u = rand() * tot;
    let pick = cands[cands.length - 1];
    for (const j of cands) {
      u -= pubGame[other * n + j] * pubWin[off + j];
      if (u <= 0) {
        pick = j;
        break;
      }
    }
    fill(other, pick);
  };
  fill(p.G - 1, champ);
}

export function simulateBracket(p: PreparedBracket, { T = 3000, K = 400, seed = 2027 }: { T?: number; K?: number; seed?: number } = {}): BracketSims {
  const rand = mulberry32(seed);
  const { G, n, win } = p;
  const outcomes = new Uint8Array(T * G);
  for (let t = 0; t < T; t++) {
    const at = t * G;
    for (let g = 0; g < G; g++) {
      const [a, b] = gameTeams(p, g, outcomes, at);
      outcomes[at + g] = rand() < win[a * n + b] ? a : b;
    }
  }
  const final = G - 1;
  const plan = opponentGroups(p, K);
  const total = plan.reduce((a, x) => a + x.size, 0);
  const opponents = new Uint8Array(total * G);
  const rare = [...Array(n).keys()].filter((i) => p.pubGame[final * n + i] < MIN_GROUP_SHARE);
  const rareTot = rare.reduce((a, i) => a + p.pubGame[final * n + i], 0);
  const drawRare = () => {
    let u = rand() * rareTot;
    for (const i of rare) if ((u -= p.pubGame[final * n + i]) <= 0) return i;
    return rare[rare.length - 1];
  };
  const groups: OppGroup[] = [];
  let at = 0;
  for (const g of plan) {
    const start = at;
    for (let k = 0; k < g.size; k++, at++) sampleGiven(opponents, at * G, rand, p, g.champion >= 0 ? g.champion : drawRare());
    groups.push({ champion: g.champion, weight: g.weight, start, end: at });
  }
  return { T, K: total, outcomes, opponents, groups };
}

/* ---------------------------------------------------------------- scoring */

/** Points for a correct pick in game g when team i wins it: pts[g * n + i]. */
export function pointTable(p: PreparedBracket, scoring: ScoringConfig): Float64Array {
  const pts = new Float64Array(p.G * p.n);
  for (let g = 0; g < p.G; g++) for (let i = 0; i < p.n; i++) pts[g * p.n + i] = pickPoints(scoring, p.roundOf[g], p.teams[i].seed);
  return pts;
}

function scoreAt(G: number, n: number, b: ArrayLike<number>, bAt: number, o: Uint8Array, oAt: number, pts: Float64Array): number {
  let s = 0;
  for (let g = 0; g < G; g++) {
    const w = o[oAt + g];
    if (b[bAt + g] === w) s += pts[g * n + w];
  }
  return s;
}

export function scoreBracket(p: PreparedBracket, picks: Picks, outcome: Uint8Array, scoring: ScoringConfig): number {
  return scoreAt(p.G, p.n, picks, 0, outcome, 0, pointTable(p, scoring));
}

/* ---------------------------------------------------------------- candidates */

export interface Candidate {
  picks: Picks;
  /** How it was built, in a few words ("UGA champion, leverage 0.5"). */
  label: string;
  champion: number;
  /** 0 = model favorites around the forced picks; higher trades win chance for leverage. */
  aggro: number;
  kind: "champion" | "final" | "most-likely" | "chalk" | "custom";
}

/** Leverage levels tried for every champion. */
export const AGGRO_LEVELS = [0, 0.5, 1] as const;
/** Champions tried with each possible title-game opponent. */
export const FINAL_VARIANT_CHAMPIONS = 6;
/** A title-game opponent must reach the final at least this often (model). */
export const MIN_FINALIST_CHANCE = 0.03;

/**
 * Fill a bracket around forced picks: each forced team wins every game
 * through round forced.get(team). Every other game goes to the model favorite
 * unless the underdog's value is better: log(win chance) + aggro *
 * log(model share / public share) for winning that round, with the underdog
 * at least MIN_UPSET_CHANCE to win the game (cbb's fillBracket on a general tree).
 */
export function fillBracket(p: PreparedBracket, forced: Map<number, number>, aggro: number): Picks {
  const { n, G, win, adv, pub, roundOf } = p;
  const picks = new Uint8Array(G);
  const val = (x: number, y: number, r: number) => Math.log(Math.max(1e-9, win[x * n + y])) + aggro * Math.log(Math.max(1e-6, adv[r][x]) / Math.max(1e-6, pub[r][x]));
  for (let g = 0; g < G; g++) {
    const r = roundOf[g];
    const [a, b] = gameTeams(p, g, picks);
    const fa = (forced.get(a) ?? -1) >= r;
    const fb = (forced.get(b) ?? -1) >= r;
    if (fa || fb) {
      picks[g] = fa ? a : b;
      continue;
    }
    const fav = win[a * n + b] >= 0.5 ? a : b;
    const dog = fav === a ? b : a;
    const credible = win[dog * n + fav] >= MIN_UPSET_CHANCE;
    picks[g] = aggro > 0 && credible && val(dog, fav, r) > val(fav, dog, r) ? dog : fav;
  }
  return picks;
}

/** The single most likely bracket, by DP over the games (max joint chance). */
export function mostLikely(p: PreparedBracket): { picks: Picks; prob: number } {
  const { n, G, feed, sideTeams, win } = p;
  const best = new Float64Array(G * n).fill(-Infinity);
  const arg = new Int16Array(G * n).fill(-1);
  const sub = (g: number, s: number, i: number) => {
    const f = feed[2 * g + s];
    return f < 0 ? 0 : best[f * n + i];
  };
  for (let g = 0; g < G; g++)
    for (let s = 0; s < 2; s++)
      for (const i of sideTeams[g][s]) {
        let m = -Infinity;
        let am = -1;
        for (const j of sideTeams[g][1 - s]) {
          const v = sub(g, 1 - s, j) + Math.log(Math.max(1e-300, win[i * n + j]));
          if (v > m) {
            m = v;
            am = j;
          }
        }
        best[g * n + i] = sub(g, s, i) + m;
        arg[g * n + i] = am;
      }
  const final = G - 1;
  let top = 0;
  for (let i = 1; i < n; i++) if (best[final * n + i] > best[final * n + top]) top = i;
  const picks = new Uint8Array(G);
  const assign = (g: number, w: number) => {
    picks[g] = w;
    const s = p.side[g * n + w];
    const opp = arg[g * n + w];
    const fw = feed[2 * g + s];
    const fo = feed[2 * g + 1 - s];
    if (fw >= 0) assign(fw, w);
    if (fo >= 0) assign(fo, opp);
  };
  assign(final, top);
  return { picks, prob: Math.exp(best[final * n + top]) };
}

/** Pure chalk: the better seed every game. */
export function chalk(p: PreparedBracket): Picks {
  const picks = new Uint8Array(p.G);
  for (let g = 0; g < p.G; g++) {
    const [a, b] = gameTeams(p, g, picks);
    picks[g] = p.teams[a].seed <= p.teams[b].seed ? a : b;
  }
  return picks;
}

/**
 * Champion-first candidates: every team as champion at each leverage level,
 * the top title teams with each credible title-game opponent, the most likely
 * bracket, and chalk. Duplicates dropped (first label kept).
 */
export function buildCandidates(p: PreparedBracket): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate) => {
    const key = c.picks.join(",");
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };
  const R = p.R;
  const final = p.G - 1;
  const byTitle = [...Array(p.n).keys()].sort((a, b) => p.adv[R - 1][b] - p.adv[R - 1][a]);
  const ab = (i: number) => p.teams[i].abbr;
  for (const c of byTitle)
    for (const a of AGGRO_LEVELS) add({ picks: fillBracket(p, new Map([[c, R - 1]]), a), label: `${ab(c)} champion${a ? `, leverage ${a}` : ""}`, champion: c, aggro: a, kind: "champion" });
  for (const c of byTitle.slice(0, FINAL_VARIANT_CHAMPIONS)) {
    const os = 1 - p.side[final * p.n + c];
    const f = p.feed[2 * final + os];
    if (f < 0) continue; // the other side is a single seeded team: nothing to vary
    for (const o of p.sideTeams[final][os]) {
      if (p.gameWin[f * p.n + o] < MIN_FINALIST_CHANCE) continue;
      add({
        picks: fillBracket(
          p,
          new Map([
            [c, R - 1],
            [o, p.roundOf[f]],
          ]),
          0.5,
        ),
        label: `${ab(c)} over ${ab(o)} in the final`,
        champion: c,
        aggro: 0.5,
        kind: "final",
      });
    }
  }
  const ml = mostLikely(p);
  add({ picks: ml.picks, label: "Most likely bracket", champion: ml.picks[final], aggro: 0, kind: "most-likely" });
  const ch = chalk(p);
  add({ picks: ch, label: "Chalk by seed", champion: ch[final], aggro: 0, kind: "chalk" });
  return out;
}

/* ---------------------------------------------------------------- pool table */

export interface BracketPoolTable {
  C: number;
  T: number;
  /** q[c * T + t]: share of public opponents strictly above candidate c in sim t; q[C * T + c * T + t]: share tied. */
  q: Float32Array;
  /** Candidate c's bracket points in sim t. */
  score: Float32Array;
  /** Mean public-opponent score per sim (for display). */
  fieldMean: Float32Array;
}

function upperBound(a: Float64Array, lo: number, hi: number, x: number): number {
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] <= x) lo = m + 1;
    else hi = m;
  }
  return lo;
}
function lowerBound(a: Float64Array, lo: number, hi: number, x: number): number {
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/**
 * Score every candidate and every public opponent in every sim once, and keep
 * each candidate's above and tied shares per sim (cbb's poolTable on a
 * general tree, same small-group normal tail).
 */
export function bracketPoolTable(p: PreparedBracket, sims: BracketSims, cands: Pick<Candidate, "picks">[], scoring: ScoringConfig): BracketPoolTable {
  const { T, K, outcomes, opponents, groups } = sims;
  const { G, n } = p;
  const C = cands.length;
  const NG = groups.length;
  const pts = pointTable(p, scoring);
  const q = new Float32Array(2 * C * T);
  const score = new Float32Array(C * T);
  const fieldMean = new Float32Array(T);
  const opp = new Float64Array(K);
  const mu = new Float64Array(NG);
  const sd = new Float64Array(NG);
  const flat = new Uint8Array(C * G);
  cands.forEach((c, i) => flat.set(c.picks, i * G));
  for (let t = 0; t < T; t++) {
    const oAt = t * G;
    const max = scoreAt(G, n, outcomes, oAt, outcomes, oAt, pts);
    let fm = 0;
    for (let gi = 0; gi < NG; gi++) {
      const { start, end, weight } = groups[gi];
      let sum = 0;
      let sum2 = 0;
      for (let k = start; k < end; k++) {
        const v = scoreAt(G, n, opponents, k * G, outcomes, oAt, pts);
        opp[k] = v;
        sum += v;
        sum2 += v * v;
      }
      opp.subarray(start, end).sort();
      const m = end - start;
      mu[gi] = sum / m;
      sd[gi] = Math.sqrt(Math.max(1e-9, sum2 / m - mu[gi] * mu[gi])) + 1e-6;
      fm += weight * mu[gi];
    }
    fieldMean[t] = fm;
    for (let c = 0; c < C; c++) {
      const x = scoreAt(G, n, flat, c * G, outcomes, oAt, pts);
      let qb = 0;
      let qt = 0;
      for (let gi = 0; gi < NG; gi++) {
        const { start, end, weight } = groups[gi];
        const m = end - start;
        const ub = upperBound(opp, start, end, x);
        const lb = lowerBound(opp, start, end, x);
        const above = end - ub;
        const ties = ub - lb;
        let bg = above / m;
        if (above < TAIL_N) {
          const zMax = phi((max - mu[gi]) / sd[gi]);
          const tail = x >= max ? 0 : Math.max(0, zMax - phi((x - mu[gi]) / sd[gi])) / Math.max(1e-12, zMax);
          const qN = Math.min(tail, (above + 1) / m);
          const w = above / TAIL_N;
          bg = w * bg + (1 - w) * qN;
        }
        qb += weight * bg;
        qt += weight * (ties / m);
      }
      q[c * T + t] = qb;
      q[C * T + c * T + t] = Math.min(qt, 1 - qb);
      score[c * T + t] = x;
    }
  }
  return { C, T, q, score, fieldMean };
}

/** Score any bracket in every sim (a rival's entry). */
export function scoreInSims(p: PreparedBracket, sims: BracketSims, picks: Picks, scoring: ScoringConfig): Float32Array {
  const pts = pointTable(p, scoring);
  const out = new Float32Array(sims.T);
  for (let t = 0; t < sims.T; t++) out[t] = scoreAt(p.G, p.n, picks, 0, sims.outcomes, t * p.G, pts);
  return out;
}

/* ---------------------------------------------------------------- reading a bracket */

export interface PickRow {
  game: number;
  slot: string;
  round: number;
  team: number;
  opp: number;
  /** Our head-to-head chance in that matchup. */
  h2h: number;
  /** Our chance the team wins this game (unconditional). */
  model: number;
  /** Public share picking it to win this game. */
  pub: number;
  /** True when the public share is posted, false when estimated. */
  pubKnown: boolean;
  /** model - pub. */
  lev: number;
  /** True when this pick is not the model favorite of the two teams. */
  upset: boolean;
}

export function pickRows(p: PreparedBracket, picks: Picks): PickRow[] {
  const rows: PickRow[] = [];
  for (let g = 0; g < p.G; g++) {
    const r = p.roundOf[g];
    const [a, b] = gameTeams(p, g, picks);
    const team = picks[g];
    const opp = team === a ? b : a;
    const model = p.gameWin[g * p.n + team];
    const pub = p.pubGame[g * p.n + team];
    rows.push({ game: g, slot: p.slots[g], round: r, team, opp, h2h: p.win[team * p.n + opp], model, pub, pubKnown: p.pubKnown[r][team], lev: model - pub, upset: p.win[team * p.n + opp] < 0.5 });
  }
  return rows;
}
