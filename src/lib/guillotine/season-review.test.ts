import { describe, expect, it } from "vitest";
import { auctionsFrom, type LearnTransaction, type SavedCard, type WeekPoints } from "./learn";
import {
  addedInWeek,
  buildSeasonReview,
  cardRoute,
  checkBidRules,
  hindsightRoute,
  lastMoney,
  timeline,
  weekClock,
  type ReviewInput,
  type Route,
} from "./season-review";
import { SHADOWS } from "./learn";

const bid = (rosterId: number, playerId: string, amount: number, won: boolean): LearnTransaction => ({
  type: "waiver",
  status: won ? "complete" : "failed",
  roster_ids: [rosterId],
  adds: { [playerId]: rosterId },
  settings: { waiver_bid: amount },
  metadata: won ? null : { notes: "This player was claimed by another owner." },
});

// Everyone is a WR; we (1) start two. Roster 2 and 3 are rivals.
const pos = () => "WR";
const name = (id: string) => id.toUpperCase();

/** Week w: our two starters a, b score sa, sb; bench c; rival scores. */
function week(w: number, ours: Record<string, number>, starters: string[], rivals: Record<number, { pts: number; players?: Record<string, number> }>): WeekPoints {
  const rosters: WeekPoints["rosters"] = {
    1: { players: ours, starters, points: starters.reduce((s, id) => s + (ours[id] ?? 0), 0) },
  };
  for (const [id, r] of Object.entries(rivals)) rosters[Number(id)] = { players: r.players ?? {}, starters: [], points: r.pts };
  return { week: w, rosters };
}

describe("addedInWeek", () => {
  const w = week(3, { a: 10, b: 4, c: 2 }, ["a", "b"], { 2: { pts: 50, players: { x: 12, y: 3 } } });

  it("measures a pickup against our best lineup without him", () => {
    // Best two of {10,4,2} = 14; with x (12) best two = 22.
    expect(addedInWeek(w, 1, [{ from: 3, playerId: "x" }], new Set(), pos)).toBe(8);
    // y (3) does not crack the lineup.
    expect(addedInWeek(w, 1, [{ from: 3, playerId: "y" }], new Set(), pos)).toBe(0);
  });

  it("only counts a pickup from the first week he plays", () => {
    expect(addedInWeek(w, 1, [{ from: 4, playerId: "x" }], new Set(), pos)).toBe(0);
  });

  it("measures a real buy from the roster without him, and only while we had him", () => {
    // a was our buy: without him best two of {4,2} = 6, with him 14.
    expect(addedInWeek(w, 1, [{ from: 2, playerId: "a", real: true }], new Set(["a"]), pos)).toBe(8);
    expect(addedInWeek(w, 1, [{ from: 2, playerId: "z", real: true }], new Set(["z"]), pos)).toBe(0);
  });
});

function input(overrides: Partial<ReviewInput> = {}): ReviewInput {
  const weeks = [
    week(1, { a: 10, b: 5, c: 1 }, ["a", "b"], { 2: { pts: 20, players: { x: 2 } }, 3: { pts: 30 } }),
    week(2, { a: 10, b: 5, c: 1 }, ["a", "b"], { 2: { pts: 14, players: { x: 9 } }, 3: { pts: 30 } }),
    week(3, { a: 10, b: 5, c: 1 }, ["a", "b"], { 3: { pts: 18, players: { x: 9 } } }),
  ];
  return {
    myRosterId: 1,
    teams: 3,
    budget: 100,
    weeks,
    // Roster 2 chopped after week 2; we are chopped after week 3 (15 vs 18).
    chopped: { 2: 2, 3: 1 },
    auctions: auctionsFrom({ 1: [bid(3, "x", 20, true), bid(1, "x", 10, false)] }, 100),
    cards: [],
    calls: [],
    positionOf: pos,
    nameOf: name,
    // In these fixtures a claim in leg L plays from week L + 1, and a card is for its own week.
    playsFrom: (a) => a.leg + 1,
    runWeekOf: (c) => c.week,
    ...overrides,
  };
}

describe("timeline", () => {
  it("scores each week against the lowest other team still alive", () => {
    const tl = timeline(input(), 3);
    expect(tl.map((t) => [t.week, t.points, t.lowestOther, t.margin, t.alive, t.chopped])).toEqual([
      [1, 15, 20, -5, 3, false],
      [2, 15, 14, 1, 3, false],
      // Roster 2 is gone by week 3.
      [3, 15, 18, -3, 2, true],
    ]);
  });
});

describe("routes", () => {
  it("hindsight buys the player one dollar over the best rival bid and replays his weeks", () => {
    const i = input();
    const tl = timeline(i, 3);
    const h = hindsightRoute(i, tl, 3);
    // x cost 21 (rival bid 20). Week 2: 9 replaces b (5) = +4; week 3 same = +4.
    expect(h.buys).toEqual([{ week: 2, playerId: "x", name: "X", cost: 21 }]);
    expect(h.added).toBe(8);
    // Week 3: 15 + 4 = 19 > 18, so the hindsight route survives.
    expect(h.weeks.find((w) => w.week === 3)).toMatchObject({ points: 19, survives: true });
  });

  it("replays the card under a rule: a bid at or under the best rival bid loses", () => {
    const card: SavedCard = {
      week: 2,
      savedAt: "",
      posture: "red",
      faab: 100,
      chains: [{ drop: "c", targets: [{ playerId: "x", name: "X", tier: "multiweek", bid: 20, walkAway: 40, displaces: "c" }] }],
    };
    const i = input({ cards: [card] });
    const tl = timeline(i, 3);
    const live = cardRoute(i, tl, SHADOWS.find((s) => s.id === "live")!)!;
    expect(live.buys).toEqual([]);
    expect(live.choppedWeek).toBe(3);
    const walk = cardRoute(i, tl, SHADOWS.find((s) => s.id === "walk")!)!;
    expect(walk.buys).toEqual([{ week: 2, playerId: "x", name: "X", cost: 40 }]);
    expect(walk.choppedWeek).toBeNull();
  });

  it("finds the money left at the chop and whether one buy covers the gap", () => {
    const i = input({
      auctions: auctionsFrom({ 2: [bid(3, "x", 5, true)] }, 100),
    });
    const tl = timeline(i, 3);
    const m = lastMoney(i, tl)!;
    expect(m).toMatchObject({ faab: 100, short: 3, wouldHaveSaved: true });
    expect(m.best).toMatchObject({ playerId: "x", cost: 6, added: 4 });
  });
});

describe("weekClock", () => {
  // 2026: Sleeper's season start is Wednesday Sep 9.
  const clock = weekClock("2026-09-09");
  it("dates a Wednesday-night claim to the week that opens Thursday", () => {
    // Gibbs: processed 2026-11-05 07:34 UTC, first played week 9.
    expect(clock.weekAfter(Date.parse("2026-11-05T07:34:44Z"))).toBe(9);
    // London: processed 2026-11-26 08:04 UTC (Thanksgiving week), first played week 12.
    expect(clock.weekAfter(Date.parse("2026-11-26T08:04:07Z"))).toBe(12);
  });
  it("dates a card saved Monday night to that week's run", () => {
    expect(clock.weekAfter(Date.parse("2026-12-02T04:45:04Z"))).toBe(13);
  });
});

describe("checkBidRules", () => {
  const route = (id: string, added: number[]): Route => ({
    id,
    label: id,
    spent: 0,
    buys: [],
    weeks: added.map((a, k) => ({ week: k + 1, added: a, realAdded: 0, points: 0, lowestOther: 0, survives: true })),
    added: added.reduce((s, a) => s + a, 0),
    realAdded: 0,
    choppedWeek: null,
  });

  it("applies a rule only when it beats the card in both halves by enough", () => {
    const { applied, checks } = checkBidRules([route("live", [5, 5, 5, 5]), route("firm", [12, 10, 9, 9]), route("lean", [30, 0, 0, 0])]);
    expect(applied?.value).toBe("firm");
    // lean wins on total but loses the second half.
    expect(checks.find((c) => c.id === "lean")?.passes).toBe(false);
  });

  it("applies nothing when the gain is under the floor", () => {
    expect(checkBidRules([route("live", [5, 5]), route("firm", [6, 6])]).applied).toBeNull();
  });
});

describe("buildSeasonReview", () => {
  it("puts the finish, the buys and the notes together", () => {
    const r = buildSeasonReview(input());
    expect(r.choppedWeek).toBe(3);
    // 3 teams, one chopped before us: we finished 2nd.
    expect(r.place).toBe(2);
    expect(r.notes.some((n) => n.includes("perfect hindsight"))).toBe(true);
  });
});
