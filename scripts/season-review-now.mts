// Run the guillotine season review job now, the same job the daily
// faab-email cron runs (builds once, saves lessons, sends one email).
//   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/season-review-now.mts [--force]
import { runSeasonReviewIfDue } from "../src/lib/guillotine/season-review-build";
const r = await runSeasonReviewIfDue({ force: process.argv.includes("--force") });
const { saved: _saved, ...summary } = r;
console.log(JSON.stringify(summary));
