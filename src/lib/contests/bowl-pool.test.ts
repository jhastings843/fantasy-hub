import { describe, expect, it } from "vitest";
import { BOWL_POOL, scoreBowlPool, yesterdayEt, type GameResult, type PoolData } from "./bowl-pool";

const r = (eventId: string, date: string, a: [string, string, number], b: [string, string, number], state: GameResult["state"] = "post"): GameResult => ({
  eventId,
  date,
  state,
  winnerId: state === "post" ? (a[2] > b[2] ? a[0] : b[0]) : undefined,
  teams: [a, b].map(([id, name, score]) => ({ id, name, score })),
});

const pool: PoolData = {
  season: 2026,
  top5: [{ team: "Texas", teamId: "251" }],
  games: [
    { col: "H", bowl: "Myrtle Beach", espnEventId: "1", round: "bowl", pick: "App State", pickTeamId: "2026" },
    { col: "F", bowl: "Boca Raton", espnEventId: "2", round: "bowl", pick: "FAU", pickTeamId: "2226" },
    { col: "AO", bowl: "CFP R1", espnEventId: "3", round: "cfp-r1", pick: "Texas", pickTeamId: "251" },
    { col: "AM", bowl: "CFP R1 at Indiana", espnEventId: "4", round: "cfp-r1", pick: "Indiana", pickTeamId: "84" },
    { col: "AU", bowl: "Orange (CFP semi)", espnEventId: "5", round: "cfp-sf", pick: "Indiana", pickTeamId: "84" },
    { col: "J", bowl: "Cure", espnEventId: "6", round: "bowl", pick: "Toledo", pickTeamId: "2649" },
  ],
};

const results = [
  // Dec 21 ET: App State won (ours), FAU lost.
  r("1", "2026-12-21T16:00Z", ["2026", "App State", 45], ["2393", "MTSU", 10]),
  r("2", "2026-12-21T20:00Z", ["2226", "FAU", 17], ["41", "UConn", 42]),
  // 8:30 PM ET on Dec 21 is 01:30 UTC on Dec 22: still counts as Dec 21.
  r("3", "2026-12-22T01:30Z", ["251", "Texas", 44], ["68", "Boise St", 18]),
  // Earlier: Indiana lost R1, so the Indiana semifinal pick is dead.
  r("4", "2026-12-19T01:00Z", ["252", "BYU", 31], ["84", "Indiana", 21]),
  r("5", "2027-01-15T00:30Z", ["", "TBD", 0], ["", "TBD", 0], "pre"),
  r("6", "2026-12-22T22:00Z", ["2649", "Toledo", 0], ["290", "GA Southern", 0], "pre"),
];

describe("scoreBowlPool", () => {
  const rep = scoreBowlPool(results, { day: "2026-12-21", pool });

  it("grades yesterday by Eastern kickoff date", () => {
    expect(rep.yesterday.map((g) => g.status)).toEqual(["won", "lost", "won"]);
    expect(rep.message).toContain("Yesterday: 2 for 3.");
    expect(rep.message).toContain("Winners: App State 45-10 (Myrtle Beach), Texas 44-18 (CFP R1)");
    expect(rep.message).toContain("Losers: FAU 17-42 (Boca Raton)");
    expect(rep.send).toBe(true);
  });

  it("totals the season, playoff and top 5 picks, and caps the best finish", () => {
    expect(rep.totals.overall).toEqual({ wins: 2, graded: 4, of: 6 });
    expect(rep.totals.playoff).toEqual({ wins: 1, graded: 2, of: 3 });
    expect(rep.totals.top5).toEqual({ wins: 1, graded: 1, of: 1 });
    // 2 won + Toledo still to play; the Indiana semifinal pick is already dead.
    expect(rep.totals.maxPossible).toBe(3);
    expect(rep.message).toContain("Total so far: 2 of 4 (playoff 1 of 2, top 5 picks 1 of 1). Best possible finish: 3 of 6.");
  });

  it("lists today's games with our pick", () => {
    expect(rep.message).toContain("Today: Toledo vs GA Southern, 5 pm (Cure)");
  });

  it("stays quiet on a day with no games", () => {
    const off = scoreBowlPool(results, { day: "2026-12-25", pool });
    expect(off.send).toBe(false);
    expect(off.message).toContain("No games yesterday.");
  });

  it("yesterday is the Eastern date, not UTC", () => {
    // 2 AM UTC on Dec 23 is 9 PM on Dec 22 in New York: yesterday is Dec 21.
    expect(yesterdayEt(new Date("2026-12-23T02:00:00Z"))).toBe("2026-12-21");
  });
});

describe("the real pool file", () => {
  it("has all 47 games, each with an ESPN event and pick", () => {
    expect(BOWL_POOL.games).toHaveLength(47);
    expect(new Set(BOWL_POOL.games.map((g) => g.espnEventId)).size).toBe(47);
    expect(BOWL_POOL.games.every((g) => g.pickTeamId && g.pick)).toBe(true);
    expect(BOWL_POOL.games.filter((g) => g.round !== "bowl")).toHaveLength(11);
    expect(BOWL_POOL.top5.map((t) => t.team)).toEqual(["South Carolina", "Georgia", "Texas", "Alabama", "N Dakota St"]);
  });
});
