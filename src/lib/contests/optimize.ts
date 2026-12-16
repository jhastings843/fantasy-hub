// One call for the /contests page (or its web worker): odds, field sims,
// candidates, JLCS metrics, the recommended bracket with alternates, and the
// tiebreaker. Pure.
//
//   const r = optimizeContest(JLCS_CFP_2026, data, { fieldSize: 300 });
//   r.recommended.picks           -> { "R1-8v9": "fx-ttu", ..., F: "fx-nd" }
//   r.recommended.metrics.expPoints, .pFirst, .pTop10, .pTop10pct, .pBeatRival
//   r.alternates.safe / .balanced / .maxWin
//   r.tiebreaker.guess            -> 572
//   rescoreContest(r, 500)        -> same sims, new field size, instant

import {
  bracketPoolTable,
  bracketProb,
  buildCandidates,
  chalk,
  pickRows,
  picksFromRecord,
  picksToRecord,
  prepareBracket,
  scoreInSims,
  simulateBracket,
  type BracketPoolTable,
  type Candidate,
  type PickRow,
  type PreparedBracket,
} from "./bracket";
import { BEST4_BAR, jlcsMetrics, rankCandidates, type JlcsMetrics, type Objective, type RivalInSims } from "./objective";
import { bestTiebreakGuess, scoringInUse, type TiebreakGuess } from "./scoring";
import type { ContestConfig, ContestData, ScoringConfig } from "./types";

export interface OptimizeOptions {
  /** Entries in the pool, us included. Omit to use the config default (an estimate). */
  fieldSize?: number;
  /** Simulated tournaments. */
  T?: number;
  /** Public opponent brackets drawn (spread over champion groups). */
  K?: number;
  seed?: number;
  /**
   * What "best" means. "expected" (default): expected JLCS points this event.
   * "best4": expected points above the best-4 bar (only scores that would make
   * Jack's best 4 count), which leans to brackets that win more.
   */
  objective?: Objective;
  /** Best-4 bar for expAbove (default BEST4_BAR = 45, an estimate). */
  bar?: number;
}

export interface ChoiceRow extends PickRow {
  teamId: string;
  teamAbbr: string;
  oppId: string;
  oppAbbr: string;
  roundName: string;
  /** True when this pick differs from chalk by seed in the same game. */
  offChalk: boolean;
}

export interface BracketChoice {
  index: number;
  label: string;
  kind: Candidate["kind"];
  champion: { id: string; name: string; abbr: string; seed: number; model: number; pub: number; pubKnown: boolean };
  /** { slot: team id } for every game. */
  picks: Record<string, string>;
  metrics: JlcsMetrics;
  rows: ChoiceRow[];
  /** Chance every pick is right. */
  perfect: number;
}

export interface TeamOdds {
  id: string;
  abbr: string;
  name: string;
  seed: number;
  /** Our chance to win its game in each round (0 on a bye round). */
  model: number[];
  /** Public share picking it in each round. */
  pub: number[];
  /** Which pub values are posted (false = estimate). */
  pubKnown: boolean[];
}

export interface ContestResult {
  contestId: string;
  fixture: boolean;
  scoring: ScoringConfig;
  fieldSize: number;
  fieldSizeEstimated: boolean;
  major: boolean;
  objective: Objective;
  bar: number;
  recommended: BracketChoice;
  alternates: { safe: BracketChoice; balanced: BracketChoice; maxWin: BracketChoice };
  /** Every candidate tried, in build order, with its metrics. */
  candidates: { label: string; kind: Candidate["kind"]; championId: string; aggro: number; picks: Record<string, string>; metrics: JlcsMetrics }[];
  /** Candidate indices by expected JLCS points. */
  order: number[];
  tiebreaker: TiebreakGuess & { label: string };
  rival: { picks: Record<string, string>; official: boolean; source: string; filled: number; tiebreak: number | null } | null;
  odds: TeamOdds[];
  /** Plain-words list of every number that is an estimate. Show it on the page. */
  estimates: string[];
  warnings: string[];
  sims: { T: number; K: number };
  /** Kept so rescoreContest can change the field size without re-simulating. Structured-clone safe. */
  state: { prepared: PreparedBracket; table: BracketPoolTable; cands: Candidate[]; rival: RivalInSims | null; chalk: Uint8Array };
}

function choice(p: PreparedBracket, cands: Candidate[], metrics: JlcsMetrics[], chalkPicks: Uint8Array, c: number): BracketChoice {
  const cand = cands[c];
  const final = p.G - 1;
  const champ = cand.picks[final];
  const t = p.teams[champ];
  const rows: ChoiceRow[] = pickRows(p, cand.picks).map((r) => ({
    ...r,
    teamId: p.teams[r.team].id,
    teamAbbr: p.teams[r.team].abbr,
    oppId: p.teams[r.opp].id,
    oppAbbr: p.teams[r.opp].abbr,
    roundName: p.config.rounds[r.round] ?? `Round ${r.round + 1}`,
    offChalk: cand.picks[r.game] !== chalkPicks[r.game],
  }));
  return {
    index: c,
    label: cand.label,
    kind: cand.kind,
    champion: { id: t.id, name: t.name, abbr: t.abbr, seed: t.seed, model: p.gameWin[final * p.n + champ], pub: p.pubGame[final * p.n + champ], pubKnown: p.pubKnown[p.R - 1][champ] },
    picks: picksToRecord(p, cand.picks),
    metrics: metrics[c],
    rows,
    perfect: bracketProb(p, cand.picks),
  };
}

function assemble(base: Omit<ContestResult, "recommended" | "alternates" | "candidates" | "order">, fieldSize: number): Pick<ContestResult, "recommended" | "alternates" | "candidates" | "order"> {
  const { prepared: p, table, cands, rival, chalk: ch } = base.state;
  const o = { major: base.major, rival, bar: base.bar };
  const metrics = jlcsMetrics(table, fieldSize, o);
  const rank = rankCandidates(table, metrics, fieldSize, { ...o, objective: base.objective });
  const pick = (c: number) => choice(p, cands, metrics, ch, c);
  return {
    recommended: pick(rank.recommended),
    alternates: { safe: pick(rank.safe), balanced: pick(rank.balanced), maxWin: pick(rank.maxWin) },
    candidates: cands.map((c, i) => ({ label: c.label, kind: c.kind, championId: p.teams[c.champion].id, aggro: c.aggro, picks: picksToRecord(p, c.picks), metrics: metrics[i] })),
    order: rank.order,
  };
}

export function optimizeContest(config: ContestConfig, data: ContestData, opts: OptimizeOptions = {}): ContestResult {
  const fieldSize = Math.max(2, Math.round(opts.fieldSize ?? config.defaultFieldSize));
  const fieldSizeEstimated = opts.fieldSize === undefined;
  const scoring = scoringInUse(data, config.scoring);
  const major = config.jlcs?.major ?? false;
  const p = prepareBracket(config.bracket, data);
  const sims = simulateBracket(p, { T: opts.T ?? 3000, K: opts.K ?? 400, seed: opts.seed ?? 2027 });
  const cands = buildCandidates(p);
  const table = bracketPoolTable(p, sims, cands, scoring);
  const chalkPicks = chalk(p);

  // Jingles' entry, if known; a tie on bracket points goes to the tiebreaker.
  let rivalOut: ContestResult["rival"] = null;
  let rival: RivalInSims | null = null;
  const rivalTb = data.jinglesPicks?.tiebreak ?? null;
  const tb = bestTiebreakGuess(data.tiebreaker, config.tiebreaker, rivalTb !== null ? [rivalTb] : []);
  if (data.jinglesPicks) {
    const { picks, filled } = picksFromRecord(p, data.jinglesPicks.picks);
    if (filled < p.G) {
      rival = { score: scoreInSims(p, sims, picks, scoring), tieWin: tb.pWinTie ?? 0.5 };
      rivalOut = { picks: picksToRecord(p, picks), official: data.jinglesPicks.official, source: data.jinglesPicks.source, filled, tiebreak: rivalTb };
    }
  }

  const estimates: string[] = [];
  if (data.fixture) estimates.push("FIXTURE data: placeholder teams, ratings and shares, not the real field.");
  if (fieldSizeEstimated) estimates.push(`Field size ${fieldSize} is an estimate.`);
  if (!scoring.verified) estimates.push(`Scoring is unverified: ${scoring.label}.`);
  if (p.pubEstimated) {
    let est = 0;
    let all = 0;
    for (let g = 0; g < p.G; g++)
      for (let i = 0; i < p.n; i++)
        if (p.side[g * p.n + i] >= 0) {
          all++;
          if (!p.pubKnown[p.roundOf[g]][i]) est++;
        }
    estimates.push(`Public pick shares: ${est} of ${all} team-game shares are our estimate (fit to the posted champion shares where given).`);
  }
  if (!rival) estimates.push("Jingles' bracket unknown: Beat Jingles is figured against a random public entry.");
  else if (!rivalOut!.official) estimates.push(`Jingles' bracket is predicted from ${rivalOut!.source}, not his posted entry.`);
  if (rivalOut && rivalOut.filled > 0) estimates.push(`${rivalOut.filled} of Jingles' picks were missing and filled with our favorites.`);
  if (rivalTb === null && rival) estimates.push("Jingles' tiebreaker unknown: a tie with him on points counts as a coin flip.");

  const odds: TeamOdds[] = p.teams.map((t, i) => ({
    id: t.id,
    abbr: t.abbr,
    name: t.name,
    seed: t.seed,
    model: p.adv.map((r) => r[i]),
    pub: p.pub.map((r) => r[i]),
    pubKnown: p.pubKnown.map((r) => r[i]),
  }));

  const base = {
    contestId: config.id,
    fixture: !!data.fixture,
    scoring,
    fieldSize,
    fieldSizeEstimated,
    major,
    objective: opts.objective ?? "expected",
    bar: opts.bar ?? BEST4_BAR,
    tiebreaker: { ...tb, label: config.tiebreaker.label },
    rival: rivalOut,
    odds,
    estimates,
    warnings: p.warnings,
    sims: { T: sims.T, K: sims.K },
    state: { prepared: p, table, cands, rival, chalk: chalkPicks },
  };
  return { ...base, ...assemble(base, fieldSize) };
}

/** Same sims, a different field size (or objective): metrics and picks redone in well under a second. */
export function rescoreContest(r: ContestResult, fieldSize: number, change: { objective?: Objective; bar?: number } = {}): ContestResult {
  const N = Math.max(2, Math.round(fieldSize));
  const sameSize = N === r.fieldSize;
  const estimates = sameSize ? r.estimates : r.estimates.filter((e) => !e.startsWith("Field size"));
  const next = { ...r, fieldSize: N, fieldSizeEstimated: sameSize && r.fieldSizeEstimated, estimates, objective: change.objective ?? r.objective, bar: change.bar ?? r.bar };
  return { ...next, ...assemble(next, N) };
}
