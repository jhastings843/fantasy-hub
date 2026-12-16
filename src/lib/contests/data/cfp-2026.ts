// Loader for the real JLCS Event #1 data. The JSON is written by
// scripts/contests-cfp.mts; importing it here bundles it, so a server component
// (or the browser) can use it with no fetch. Pure: no server-only imports.

import raw from "../../../../data/contests/cfp-2026.json";
import type { ContestData } from "../types";

export const CFP_2026_DATA = raw as unknown as ContestData;

/** Same data, as a function (matches how a page would call a future live loader). */
export function loadCfp2026(): ContestData {
  return CFP_2026_DATA;
}
