// Track mode data for /contests: the post-lock entry snapshot (bundled,
// written by scripts/contests-snapshot.mts), hand-written lessons, and live
// ESPN results (cached 60 s), run through buildTrack. Returns null until the
// snapshot has picks, so the page shows the pre-lock optimizer only.

import { buildTrack, type ResultIn, type Snapshot } from "@/lib/contests/track";
import type { TrackFile, TrackLesson } from "@/lib/contests/track-types";
import { readPropositions, readResults } from "@/lib/contests/espn-cfp";
import { CFP_CONFIG, getCfpData } from "./data";
import snapRaw from "../../../data/contests/entries-cfp-2026.json";
import lessonsRaw from "../../../data/contests/lessons-cfp-2026.json";

const SNAPSHOT = snapRaw as unknown as Snapshot;
const LESSONS = lessonsRaw as unknown as TrackLesson[];

export function hasSnapshot(): boolean {
  return !!SNAPSHOT.snapshotAt && SNAPSHOT.pools.some((p) => p.entries.some((e) => Object.keys(e.picks).length > 0));
}

export async function getTrack(): Promise<{ track: TrackFile | null; error: string | null }> {
  if (!hasSnapshot()) return { track: null, error: null };
  try {
    const data = await getCfpData();
    const map = await readPropositions(3600);
    const raw = await readResults(map, 60);
    const results: Record<string, ResultIn> = {};
    for (const [slot, r] of Object.entries(raw)) results[slot] = { status: r.status, teams: r.teams, score: r.score, winner: r.winner, date: r.date };
    const track = buildTrack({ config: CFP_CONFIG, data, snapshot: SNAPSHOT, results, resultsAt: new Date().toISOString(), lessons: LESSONS, T: 20_000 });
    return { track, error: null };
  } catch (e) {
    return { track: null, error: (e as Error).message };
  }
}
