import { describe, expect, it } from "vitest";
import type { ForecastSnapshot } from "./forecasts";
import { timingShadow } from "./timing-shadow";

const KICK = "2026-10-26T17:00:00Z";
const read = (at: string, line: number, sam: number, david: number, homePrice = -110, awayPrice = -110): ForecastSnapshot => ({
  at, week: 8, home: "H", away: "A",
  sam: { model: sam, market: line }, david: { model: david, market: line },
  ref: { line, homePrice, awayPrice, kickoff: KICK, source: "DraftKings", fetchedAt: at },
});

describe("timingShadow", () => {
  // Monday: DraftKings home -3, Sam home -7 (3+ off, likes home); David home -5.
  // Sunday: the line moved to home -6, Sam still -7; David now -5.5 (likes away).
  // Close home -6.5; final home by 5.
  const snaps = [
    read("2026-10-20T15:00:00Z", -3, -7, -5, -105),
    read("2026-10-26T13:00:00Z", -6, -7, -5.5),
    read("2026-10-26T18:00:00Z", -9, -10, -9), // after kickoff: ignored
  ];
  const closes = new Map([["8:A@H", { close: -6.5 }]]);
  const finals = new Map([["8:A@H", { home: 20, away: 15 }]]);
  const lanes = Object.fromEntries(timingShadow(snaps, closes, finals).lanes.map((l) => [l.id, l]));

  it("bets the first read at its line and price, and measures it against the close", () => {
    expect(lanes["sam-first"].clv).toBe(3.5); // home -3 vs close -6.5
    expect(lanes["sam-first"].record.w).toBe(1); // home by 5 covers -3
    expect(lanes["sam-first"].record.actual).toBeCloseTo(0.95, 2); // -105
    expect(lanes["sam-first"].hoursBefore).toBe(146);
    expect(lanes["sam-first-3"].n).toBe(1);
  });

  it("bets game day at the moved line, so the edge is gone", () => {
    expect(lanes["sam-gameday"].clv).toBe(0.5); // home -6 vs close -6.5
    expect(lanes["sam-gameday"].record.l).toBe(1); // home by 5 misses -6
  });

  it("counts agreement only when both models take the same side at that read", () => {
    expect(lanes["agree-first"].n).toBe(1);
    expect(lanes["agree-gameday"].n).toBe(0); // David flipped to the road side
  });

  it("skips games with no close on file", () => {
    const none = timingShadow(snaps, new Map(), finals);
    expect(none.lanes.every((l) => l.n === 0)).toBe(true);
    expect(none.weeks).toEqual([]);
  });
});
