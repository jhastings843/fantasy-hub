// Timing shadow, tracked only (board meeting, 2026-12-09): does betting Sam's
// side when we first see it beat betting it on game day? Sam's own picks beat
// the close on average, but the plays we send on game day show almost none of
// that, because the line has already moved his way. Each lane replays one
// rule on the pregame forecast archive, at the DraftKings line and price on
// file at that read, 1u flat, graded on ESPN finals and measured against the
// close. Pure: every input is passed in.

import { type Record, grade, key, tally } from "./engine";
import type { ForecastSnapshot } from "./forecasts";
import { decimal } from "./staking";

export type TimingLaneId = "sam-first" | "sam-first-3" | "sam-gameday" | "agree-first" | "agree-gameday";

export interface TimingLane {
  id: TimingLaneId;
  label: string;
  /** Record and units at the quoted price, graded games only. */
  record: Record & { actual: number };
  /** Average points better (+) or worse than the close, and its t-stat. */
  clv: number;
  clvT: number | null;
  /** Games with a close on file. */
  n: number;
  /** Median hours between the read and kickoff. */
  hoursBefore: number | null;
}

export interface TimingShadow {
  weeks: number[];
  lanes: TimingLane[];
}

/** Sam 3+ points away from the DraftKings line at the first read. */
export const BIG_GAP = 3;

const LANES: { id: TimingLaneId; label: string; when: "first" | "gameday"; agree: boolean; minGap: number }[] = [
  { id: "sam-first", label: "Sam's side, first read", when: "first", agree: false, minGap: 0 },
  { id: "sam-first-3", label: `Sam's side, first read, ${BIG_GAP}+ points off DraftKings`, when: "first", agree: false, minGap: BIG_GAP },
  { id: "sam-gameday", label: "Sam's side, game day", when: "gameday", agree: false, minGap: 0 },
  { id: "agree-first", label: "Sam and David agree, first read", when: "first", agree: true, minGap: 0 },
  { id: "agree-gameday", label: "Sam and David agree, game day", when: "gameday", agree: true, minGap: 0 },
];

const sideOf = (model: number, line: number): "home" | "away" | null => (model === line ? null : model < line ? "home" : "away");
const round2 = (x: number) => Math.round(x * 100) / 100;

function tStat(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const m = xs.reduce((a, x) => a + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
  return sd ? round2(m / (sd / Math.sqrt(xs.length))) : null;
}

export function timingShadow(
  snaps: ForecastSnapshot[],
  closes: Map<string, { close: number | null }>,
  finals: Map<string, { home: number; away: number }>,
): TimingShadow {
  // Each game's pregame reads that carry Sam's line and a quote, oldest first.
  const byGame = new Map<string, ForecastSnapshot[]>();
  for (const x of snaps) {
    if (!x.sam || !x.ref || x.ref.line === undefined || x.ref.line === null || !x.ref.kickoff || x.at >= x.ref.kickoff) continue;
    const k = key(x);
    byGame.set(k, [...(byGame.get(k) ?? []), x]);
  }
  const weeks = new Set<number>();
  const lanes = LANES.map((lane): TimingLane => {
    const results: ("W" | "L" | "P")[] = [];
    const clvs: number[] = [];
    const hours: number[] = [];
    let actual = 0;
    for (const [k, reads] of byGame) {
      const sorted = [...reads].sort((a, b) => a.at.localeCompare(b.at));
      const x = lane.when === "first" ? sorted[0] : sorted[sorted.length - 1];
      const line = x.ref!.line as number;
      const side = sideOf(x.sam!.model, line);
      if (!side || Math.abs(x.sam!.model - line) < lane.minGap) continue;
      if (lane.agree && (!x.david || sideOf(x.david.model, line) !== side)) continue;
      const close = closes.get(k)?.close;
      const final = finals.get(k);
      if (close === null || close === undefined) continue;
      weeks.add(x.week);
      clvs.push(side === "home" ? line - close : close - line);
      hours.push((Date.parse(x.ref!.kickoff!) - Date.parse(x.at)) / 3_600_000);
      if (final) {
        const r = grade(final, line, side);
        const price = (side === "home" ? x.ref!.homePrice : x.ref!.awayPrice) ?? -110;
        results.push(r);
        actual += r === "W" ? decimal(price) - 1 : r === "L" ? -1 : 0;
      }
    }
    hours.sort((a, b) => a - b);
    return {
      id: lane.id,
      label: lane.label,
      record: { ...tally(results), actual: round2(actual) },
      clv: clvs.length ? round2(clvs.reduce((a, v) => a + v, 0) / clvs.length) : 0,
      clvT: tStat(clvs),
      n: clvs.length,
      hoursBefore: hours.length ? Math.round(hours[Math.floor(hours.length / 2)]) : null,
    };
  });
  return { weeks: [...weeks].sort((a, b) => a - b), lanes };
}
