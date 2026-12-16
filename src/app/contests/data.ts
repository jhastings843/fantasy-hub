// The one place /contests gets its CFP data: Lane 1's loader, which bundles
// data/contests/cfp-2026.json (refreshed by scripts/contests-cfp.mts).
// To fall back to placeholder data, return FIXTURE_CFP_2026 from
// "@/lib/contests" instead; the page shows a "Fixture data" notice whenever
// data.fixture is true.

import { JLCS_CFP_2026, type ContestConfig, type ContestData } from "@/lib/contests";
import { loadCfp2026 } from "@/lib/contests/data";

/** JLCS Event #1: ESPN CFP Bracket Challenge (bracket shape, default scoring, tiebreaker). */
export const CFP_CONFIG: ContestConfig = JLCS_CFP_2026;

export async function getCfpData(): Promise<ContestData> {
  return loadCfp2026();
}
