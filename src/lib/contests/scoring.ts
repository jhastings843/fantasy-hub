// Bracket scoring tables and the tiebreaker guess. Pure.

import type { ScoringConfig, TiebreakerConfig, TiebreakerInputs } from "./types";

/**
 * Engine default for a 4-round bracket: points double each round, the way
 * ESPN's bracket games usually score. NOT read off ESPN's CFP rules page:
 * Lane 1 fills ContestData.scoring with the real table, and the page must say
 * "unverified" while this one is in use.
 */
export const DEFAULT_DOUBLING_SCORING: ScoringConfig = {
  id: "default-doubling",
  label: "Unverified default: 10, 20, 40, 80 (doubles each round)",
  perRound: [10, 20, 40, 80],
  verified: false,
  source: "engine default (not read from the contest rules)",
};

/** ESPN CFP Bracket Challenge tiebreaker, per the JLCS post: total points in all 11 games. */
export const CFP_TIEBREAKER: TiebreakerConfig = {
  rule: "closest",
  label: "Total points scored in all 11 games",
};

/** The scoring in use: the contest's own table when Lane 1 found it, else the config default. */
export function scoringInUse(data: { scoring: ScoringConfig | null }, fallback: ScoringConfig): ScoringConfig {
  return data.scoring ?? fallback;
}

/** Points for a correct pick in a round, with the winner's seed when the pool adds it. */
export function pickPoints(scoring: ScoringConfig, round: number, winnerSeed: number): number {
  const base = scoring.perRound[round] ?? scoring.perRound[scoring.perRound.length - 1] ?? 0;
  return base + (scoring.seedBonus ? winnerSeed : 0);
}

/* ---------------------------------------------------------------- tiebreaker */

/**
 * Per-game spread of total points around the market total in college
 * football, used when Lane 1 has no SD of its own. Estimate (roughly what
 * FBS totals miss by), not measured here.
 */
export const DEFAULT_GAME_TOTAL_SD = 14;

/** Sum of the games' expected totals, and the SD of the sum (games treated as independent). */
export function tiebreakFromGames(totals: number[], perGameSd = DEFAULT_GAME_TOTAL_SD): { mean: number; sd: number } {
  const mean = totals.reduce((a, b) => a + b, 0);
  return { mean, sd: Math.sqrt(totals.length) * perGameSd };
}

/** Normal CDF via erf (Abramowitz-Stegun 7.1.26), local so this file has no imports beyond types. */
function ncdf(z: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Our share of a tie given the real total: everyone tied guessed, the closest (or closest without going over) wins. */
function tieShare(mine: number, rivals: number[], total: number, rule: TiebreakerConfig["rule"]): number {
  const dist = (g: number) => (rule === "closest-under" ? (g > total ? Infinity : total - g) : Math.abs(g - total));
  const d = dist(mine);
  let tied = 1;
  for (const r of rivals) {
    const e = dist(r);
    if (e < d) return 0;
    if (e === d) tied++;
  }
  return d === Infinity ? 0 : 1 / tied;
}

export interface TiebreakGuess {
  /** The number to enter. */
  guess: number;
  mean: number;
  sd: number;
  /** Chance this guess beats every listed rival guess on a tie (null with no rivals listed). */
  pWinTie: number | null;
  note: string;
}

/**
 * The tiebreaker number to enter (same idea as optimizeStandings' tiebreak in
 * src/lib/picks/pool.ts). The real total is drawn from a normal around `mean`.
 * With rival guesses known (Jingles' entry, say), every whole number within
 * 2.5 SD of the mean is tried and the one that most often lands closest wins,
 * ties to the guess nearest the mean. With none known, the mean itself is the
 * best "closest" guess; for "closest without going over", half an SD under.
 *
 *   bestTiebreakGuess({ mean: 560, sd: 46 }, CFP_TIEBREAKER)               -> { guess: 560, pWinTie: null }
 *   bestTiebreakGuess({ mean: 560, sd: 46 }, CFP_TIEBREAKER, [560])        -> { guess: 560, pWinTie: 0.5 } (559 or 561 win one side, just under 0.5)
 *   bestTiebreakGuess({ mean: 560, sd: 46 }, CFP_TIEBREAKER, [540, 580])   -> { guess: 539 or 581, pWinTie: about 0.33 }
 */
export function bestTiebreakGuess(
  inputs: Pick<TiebreakerInputs, "mean" | "sd">,
  config: TiebreakerConfig,
  rivals: number[] = [],
): TiebreakGuess {
  const { mean, sd } = inputs;
  const center = Math.round(mean);
  if (!rivals.length) {
    const guess = config.rule === "closest-under" ? Math.round(mean - 0.5 * sd) : center;
    return {
      guess,
      mean,
      sd,
      pWinTie: null,
      note: config.rule === "closest-under" ? "No rival guesses known: half an SD under the expected total." : "No rival guesses known: the expected total.",
    };
  }
  // Integrate over whole-number totals within 5 SD, weighted by the normal.
  const lo = Math.floor(mean - 5 * sd);
  const hi = Math.ceil(mean + 5 * sd);
  const w: number[] = [];
  for (let x = lo; x <= hi; x++) w.push(ncdf((x + 0.5 - mean) / sd) - ncdf((x - 0.5 - mean) / sd));
  const value = (g: number) => {
    let v = 0;
    for (let x = lo, i = 0; x <= hi; x++, i++) v += w[i] * tieShare(g, rivals, x, config.rule);
    return v;
  };
  const span = Math.max(1, Math.round(2.5 * sd));
  let best = center;
  let bestV = -1;
  for (let g = center - span; g <= center + span; g++) {
    const v = value(g);
    if (v > bestV + 1e-9 || (Math.abs(v - bestV) <= 1e-9 && Math.abs(g - mean) < Math.abs(best - mean))) {
      bestV = v;
      best = g;
    }
  }
  return { guess: best, mean, sd, pWinTie: bestV, note: `Best guess against ${rivals.length} known rival guess${rivals.length === 1 ? "" : "es"}.` };
}
