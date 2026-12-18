// Jack's friends' $25 CFP pool (Jack, 2026-12-16): ESPN CFP Bracket Challenge
// group "Still Never Lost a Tailgate", private, organized by Zach. Same game
// and scoring as JLCS Event #1 (75/75/150/300), so it reuses the CFP data and
// the engine's candidates; only the objective (dollars) differs (cash.ts).
// The group password is deliberately not stored anywhere.
//
// Rules, from the organizer's post (pasted by Jack Dec 16):
// - $25 for one entry, $40 for two. Edits until 8 PM ET Fri Dec 18 (first game).
// - 2nd place wins $50; 1st place wins the rest of the pot.
// - 2+ tied for 1st SPLIT the pot (less the $50 for the highest runner-up).
//   No total-points tiebreaker.
//
//   const r = runTailgate(CFP_2026_DATA);
//   r.scenarios[0].best.picks          -> the bracket to enter
//   optionNet(r.scenarios[0].options[0], 240) -> { ev, net, se }

import { chalk, fillBracket, mostLikely, picksToRecord, type Picks, type PreparedBracket } from "./bracket";
import { analyzeCashPool, type CashPoolResult } from "./cash";
import { JLCS_CFP_2026 } from "./cfp";
import { optimizeContest } from "./optimize";
import { scoringInUse } from "./scoring";
import type { ContestData } from "./types";

/** The run /contests makes for JLCS Event #1 by default (ContestsView uses these). */
export const JLCS_PAGE_RUN = { fieldSize: 104, objective: "best4", T: 3000, K: 400, seed: 2027 } as const;

export const TAILGATE_POOL = {
  id: "tailgate-cfp-2026",
  name: "Still Never Lost a Tailgate",
  host: "ESPN CFP Bracket Challenge, private group",
  organizer: "Zach",
  venmo: "@zachking",
  /** Buy-in by entry count. */
  fee: [25, 40],
  maxEntries: 2,
  second: 50,
  locksAt: "2026-12-19T01:00:00.000Z",
  /** ESPN group on Dec 18 6 PM ET: 19 brackets from 14 people (Jack's 2 included); 2 unfinished (Wyatt, Devin). */
  members: ["Thomas", "Drew (2)", "Paul (2)", "Jack Hastings (2)", "Ryan G (2)", "Jason", "Wyatt (unfinished)", "Madison", "Jeremiah", "Zach K (2)", "Zach D", "Jack Erbey", "Devin (unfinished)", "Nick"],
  // pot counts Jack at $25; his 2nd entry adds $15 on the page.
  scenarios: [
    { id: "all-in", label: "19 brackets (all pay)", nOpp: 17, pot: 410 },
    { id: "finished-only", label: "17 brackets (finished only)", nOpp: 15, pot: 360 },
  ],
  /** Jack's current bracket: only its champion is visible to us. */
  currentChampion: "61",
} as const;

/** Every assumption behind the tailgate numbers, in plain words. */
export const TAILGATE_ASSUMPTIONS = [
  "Pot is an estimate from the ESPN group on Dec 18: 9 people at $25 and 5 at $40 for two = $425 with all 19 brackets; $375 if Wyatt's and Devin's unfinished brackets drop out. Shown with you at $25; a second entry adds $15.",
  "Other entries are hidden until lock, so each is drawn from ESPN's national pick shares (about 890k brackets). Friends may lean more on Georgia than the nation; this is an estimate.",
  "Your current bracket: we can only see Georgia as champion, so we assume the rest is our most likely bracket with Georgia winning it.",
  "A tie for 2nd splits the $50 (the post doesn't say).",
  "IU/BYU (Dec 18): Jingles played IU, so friends may lean IU. Run with IU 49% to 55% to win and 65% to 85% of the pool on IU: BYU in both brackets paid best in 7 of 9 cases and split IU/BYU in none; IU only wins out if it is 55% to win and the pool is under 75% IU (scripts/contests-iu-byu.mts).",
  "If every entry ties, there is no runner-up and the whole pot is split.",
  "The JLCS bracket is the one the page recommends at its default settings (104 entries, the ESPN group count at 6 PM Dec 18, ranked by best-4 points).",
  "Win chances are the same as JLCS: first round 80% posted lines and 20% our model, later rounds title futures (betting market) for later rounds. Our own model is left out of later rounds since Dec 16: it cannot see Wake Forest losing its head coach.",
];

/** Jack's current bracket: Georgia champion, otherwise our most likely picks. */
export function currentBracket(p: PreparedBracket): Picks {
  const champ = p.teams.findIndex((t) => t.id === TAILGATE_POOL.currentChampion);
  const ml = mostLikely(p).picks;
  if (champ < 0) return chalk(p);
  if (ml[p.G - 1] === champ) return ml;
  return fillBracket(p, new Map([[champ, p.R - 1]]), 0);
}

export interface TailgateRun extends CashPoolResult {
  jlcsLabel: string;
  fee: readonly number[];
  second: number;
}

export function runTailgate(data: ContestData, opts: { Tsearch?: number; Treport?: number; seed?: number } = {}): TailgateRun {
  const config = JLCS_CFP_2026;
  const scoring = scoringInUse(data, config.scoring);
  const jl = optimizeContest(config, data, { ...JLCS_PAGE_RUN });
  const p = jl.state.prepared;
  const cur = currentBracket(p);
  const jlcsLabel = `JLCS bracket (${jl.recommended.champion.abbr} champion)`;
  const res = analyzeCashPool(p, scoring, jl.state.cands.map((c) => c.picks), {
    second: TAILGATE_POOL.second,
    fee: [...TAILGATE_POOL.fee],
    scenarios: TAILGATE_POOL.scenarios.map((s) => ({ ...s })),
    current: picksToRecord(p, cur),
    jlcs: jl.recommended.picks,
    currentLabel: "Your current bracket (UGA champion)",
    jlcsLabel,
    ...opts,
  });
  return { ...res, jlcsLabel, fee: TAILGATE_POOL.fee, second: TAILGATE_POOL.second };
}

/** What scripts/contests-tailgate.mts writes to data/contests/tailgate-2026.json and /contests reads. */
export interface TailgateFile extends TailgateRun {
  /** fetchedAt of the CFP data the run used: the page warns when it no longer matches. */
  dataFetchedAt: string;
  builtAt: string;
  seed: number;
}

/** Sims and seed for the saved run. Search on one set, report on a fresh one. */
export const TAILGATE_RUN = { Tsearch: 80_000, Treport: 300_000, seed: 11 } as const;
