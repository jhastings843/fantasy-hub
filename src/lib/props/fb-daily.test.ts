import { describe, expect, it } from "vitest";
import { etHourMs, fbLockMs, fbPick, fbRef, withPriceNow } from "./fb-daily";
import type { StakedBet } from "./staked-core";

const bet = (id: string, p: number, kickoff: string, price = 500): StakedBet => ({
  id: `prop|NBA|A at B|${id} first basket`,
  src: `nba-firstbasket-ours|401|${id}`,
  section: "nba-firstbasket-ours",
  sectionName: "NBA First Basket",
  sport: "NBA",
  game: "A at B",
  pick: `${id} first basket`,
  market: "First Basket",
  price,
  priceText: `+${price} DraftKings`,
  kickoff,
  slice: "fb:tiptop",
  stake: 0.25,
  chance: { p, price },
  href: "/props?m=fb",
});

describe("lock time", () => {
  it("is 5 PM Eastern in winter and summer", () => {
    expect(new Date(etHourMs("2026-12-02", 17)).toISOString()).toBe("2026-12-02T22:00:00.000Z");
    expect(new Date(etHourMs("2026-04-10", 17)).toISOString()).toBe("2026-04-10T21:00:00.000Z");
  });
  it("comes an hour before an early first tip", () => {
    expect(new Date(fbLockMs("2026-12-02", "2026-12-03T00:00:00Z")).toISOString()).toBe("2026-12-02T22:00:00.000Z");
    expect(new Date(fbLockMs("2026-12-06", "2026-12-06T18:00:00Z")).toISOString()).toBe("2026-12-06T17:00:00.000Z");
    expect(new Date(fbLockMs("2026-12-06")).toISOString()).toBe("2026-12-06T22:00:00.000Z");
  });
});

describe("fbPick", () => {
  const at = new Date("2026-12-03T22:00:00Z");
  it("keeps the two highest chances among games not started", () => {
    const picks = fbPick([bet("a", 0.15, "2026-12-04T00:00:00Z"), bet("b", 0.22, "2026-12-04T03:00:00Z"), bet("c", 0.19, "2026-12-04T00:30:00Z"), bet("d", 0.3, "2026-12-03T21:00:00Z")], at);
    expect(picks.map((b) => b.pick)).toEqual(["b first basket", "c first basket"]);
  });
  it("breaks a tie by earliest tip and is empty with nothing to pick", () => {
    expect(fbPick([bet("late", 0.2, "2026-12-04T03:00:00Z"), bet("early", 0.2, "2026-12-04T00:00:00Z")], at, 1)[0].pick).toBe("early first basket");
    expect(fbPick([], at)).toEqual([]);
  });
});

describe("a locked bet keeps its sent price", () => {
  it("notes DraftKings' move and leaves the price alone", () => {
    const [b] = withPriceNow([bet("a", 0.2, "2026-12-04T00:00:00Z", 519)], (ref) => (ref === "401|a" ? 479 : null));
    expect(b.price).toBe(519);
    expect(b.priceText).toBe("+519 DraftKings · now +479");
  });
  it("is unchanged when the price hasn't moved or is gone", () => {
    const b = bet("a", 0.2, "2026-12-04T00:00:00Z", 519);
    expect(withPriceNow([b], () => 519)[0]).toBe(b);
    expect(withPriceNow([b], () => undefined)[0]).toBe(b);
    expect(fbRef(b)).toBe("401|a");
  });
});
