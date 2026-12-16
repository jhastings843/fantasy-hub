// Contest engine entry point. Pure: safe in the browser, a web worker, and tests.

export * from "./types";
export * from "./scoring";
export * from "./jlcs";
export * from "./cfp";
export { optimizeContest, rescoreContest } from "./optimize";
export type { BracketChoice, ChoiceRow, ContestResult, OptimizeOptions, TeamOdds } from "./optimize";
export { BEST4_BAR, pointTiers, placeCdf } from "./objective";
export type { JlcsMetrics, Objective, RivalInSims } from "./objective";
export { FIXTURE_CFP_2026 } from "./fixture-cfp";
export { analyzeCashPool, netVsA, optionNet, splitPayouts } from "./cash";
export type { CashBracket, CashOption, CashOptionId, CashPoolResult, CashScenario, LinearStat } from "./cash";
export { JLCS_PAGE_RUN, runTailgate, TAILGATE_ASSUMPTIONS, TAILGATE_POOL } from "./tailgate";
export type { TailgateFile } from "./tailgate";
