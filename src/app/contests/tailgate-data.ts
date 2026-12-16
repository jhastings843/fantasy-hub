// The saved cash-pool run for Jack's $25 tailgate pool, written by
// scripts/contests-tailgate.mts. Bundled like the CFP data (no fetch).

import type { TailgateFile } from "@/lib/contests/tailgate";
import raw from "../../../data/contests/tailgate-2026.json";

export const TAILGATE_RUN_FILE = raw as unknown as TailgateFile;
