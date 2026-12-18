// The 2026-27 College Football Playoff bracket and the JLCS Event #1 contest
// config. 12 teams: seeds 5-12 play first-round games on the higher seed's
// campus (8v9, 5v12, 7v10, 6v11); seeds 1-4 have byes and meet those winners
// in the quarterfinals (1 v 8/9, 4 v 5/12, 2 v 7/10, 3 v 6/11). Semifinals:
// the 1 and 4 quarters, the 2 and 3 quarters. 11 games.

import { CFP_TIEBREAKER, DEFAULT_DOUBLING_SCORING } from "./scoring";
import type { BracketConfig, ContestConfig } from "./types";

export const CFP_2026_BRACKET: BracketConfig = {
  id: "cfp-2026-27",
  label: "College Football Playoff 2026-27",
  rounds: ["First round", "Quarterfinals", "Semifinals", "National title"],
  games: [
    { slot: "R1-8v9", round: 0, sides: [{ seed: 8 }, { seed: 9 }], sideZeroHome: true },
    { slot: "R1-5v12", round: 0, sides: [{ seed: 5 }, { seed: 12 }], sideZeroHome: true },
    { slot: "R1-7v10", round: 0, sides: [{ seed: 7 }, { seed: 10 }], sideZeroHome: true },
    { slot: "R1-6v11", round: 0, sides: [{ seed: 6 }, { seed: 11 }], sideZeroHome: true },
    { slot: "QF-1", round: 1, sides: [{ seed: 1 }, { winnerOf: "R1-8v9" }] },
    { slot: "QF-4", round: 1, sides: [{ seed: 4 }, { winnerOf: "R1-5v12" }] },
    { slot: "QF-2", round: 1, sides: [{ seed: 2 }, { winnerOf: "R1-7v10" }] },
    { slot: "QF-3", round: 1, sides: [{ seed: 3 }, { winnerOf: "R1-6v11" }] },
    { slot: "SF-1", round: 2, sides: [{ winnerOf: "QF-1" }, { winnerOf: "QF-4" }] },
    { slot: "SF-2", round: 2, sides: [{ winnerOf: "QF-2" }, { winnerOf: "QF-3" }] },
    { slot: "F", round: 3, sides: [{ winnerOf: "SF-1" }, { winnerOf: "SF-2" }] },
  ],
};

/** JLCS Event #1: ESPN CFP Bracket Challenge, private group "JLCS Event #1". */
export const JLCS_CFP_2026: ContestConfig = {
  id: "jlcs-1-cfp-2026",
  name: "JLCS Event #1: CFP Bracket Challenge",
  bracket: CFP_2026_BRACKET,
  scoring: DEFAULT_DOUBLING_SCORING,
  tiebreaker: CFP_TIEBREAKER,
  jlcs: { event: 1, major: false },
  // ESPN group count, Dec 18 6 PM ET: 104 entries (98 finished). Was a 300 guess.
  defaultFieldSize: 104,
};
