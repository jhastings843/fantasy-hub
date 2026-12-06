import { describe, expect, it } from "vitest";
import { applyCuts, describeCuts, keepsBet, menu, passes, sameCuts, sharpen, statsOf, type Cut, type SharpenBet } from "./sharpen";

// A slate a day from Oct 1 (18:00Z, Eastern afternoon), so halves split cleanly.
const day = (i: number) => new Date(Date.UTC(2026, 9, 1 + i, 18)).toISOString();
const bet = (i: number, game: string, net: number, price: number, p: number): SharpenBet => ({ game, at: day(i), net, price, p });

describe("cuts", () => {
  const b = { game: "g", at: day(0), net: -1, price: 2500, p: 0.1 };
  it("per-bet cuts keep what clears them and keep a bet missing the field", () => {
    expect(keepsBet([{ kind: "maxPrice", v: 2000 }], b)).toBe(false);
    expect(keepsBet([{ kind: "maxPrice", v: 3000 }], b)).toBe(true);
    // 10% against +2500's 3.8% break-even: 6.2 points
    expect(keepsBet([{ kind: "minEdge", v: 0.05 }], b)).toBe(true);
    expect(keepsBet([{ kind: "minEdge", v: 0.07 }], b)).toBe(false);
    expect(keepsBet([{ kind: "minChance", v: 0.2 }], { game: "g", at: day(0), net: 1 })).toBe(true);
  });
  it("one per game keeps the biggest edge; top N a slate keeps the N best by the rule", () => {
    const xs = [bet(0, "a", -1, 300, 0.3), bet(0, "a", 3, 300, 0.4), bet(0, "b", -1, 300, 0.35), bet(1, "c", -1, 300, 0.5)];
    expect(applyCuts([{ kind: "perGame", by: "edge" }], xs).map((x) => x.p)).toEqual([0.4, 0.35, 0.5]);
    expect(applyCuts([{ kind: "perSlate", n: 1, by: "p" }], xs).map((x) => x.p)).toEqual([0.4, 0.5]);
  });
  it("reads in plain words", () => {
    expect(describeCuts([{ kind: "minEdge", v: 0.05 }, { kind: "maxPrice", v: 2000 }])).toBe("edge 5+ points and +2000 or shorter");
    expect(describeCuts([])).toBe("every bet the slice keeps");
    expect(sameCuts([{ kind: "maxPrice", v: 2000 }, { kind: "minEdge", v: 0.05 }], [{ kind: "minEdge", v: 0.05 }, { kind: "maxPrice", v: 2000 }])).toBe(true);
  });
});

describe("stats", () => {
  it("splits halves at the median slate and counts slates", () => {
    const xs = [bet(0, "a", 2, 200, 0.4), bet(1, "b", -1, 200, 0.4), bet(2, "c", -1, 200, 0.4), bet(3, "d", 4, 200, 0.4)];
    const s = statsOf(xs, day(2).slice(0, 10), 4);
    expect(s).toMatchObject({ bets: 4, wins: 2, units: 4, half1: { bets: 2, units: 1 }, half2: { bets: 2, units: 3 }, perSlate: 1, maxSlate: 1 });
  });
});

describe("passes (Jack, 2026-12-06: more units, or 75%+ of the units on half the bets; both halves positive; 20+ bets, 5+ wins)", () => {
  const cur = { bets: 316, wins: 38, units: 35.7, roi: 11.3, t: 0.5, half1: { bets: 219, units: 41.1 }, half2: { bets: 97, units: -5.4 }, perSlate: 17.6, maxSlate: 69 };
  const s = (bets: number, wins: number, units: number, h1: number, h2: number) => ({ bets, wins, units, roi: 0, t: 0, half1: { bets: 0, units: h1 }, half2: { bets: 0, units: h2 }, perSlate: 0, maxSlate: 0 });
  it("Anytime TD: edge 5+ and +2000 or shorter passes on more units", () => expect(passes(s(65, 14, 40.3, 32.1, 8.2), cur)).toBe(true));
  it("Anytime TD: edge 5+ alone passes on 76% of the units with a quarter of the bets", () => expect(passes(s(78, 14, 27.3, 23.1, 4.2), cur)).toBe(true));
  it("top 5 a slate fails: its second half lost", () => expect(passes(s(77, 7, -7.2, 26.6, -33.8), cur)).toBe(false));
  it("too few bets or wins never pass", () => {
    expect(passes(s(13, 4, 15.6, 16.6, 0.1), cur)).toBe(false);
    expect(passes(s(40, 4, 50, 25, 25), cur)).toBe(false);
  });
  it("must win by a margin on at least 10% fewer bets, not by dropping one loser", () => {
    const live = s(65, 14, 40.3, 32.1, 8.2);
    expect(passes(s(64, 14, 40.6, 32.2, 8.4), live)).toBe(false);
    expect(passes(s(55, 14, 43, 33, 10), live)).toBe(true);
    // First Basket, Dec 6: "+500 or longer" dropped 1 of 80 bets for +2.8u.
    expect(passes(s(79, 20, 57.3, 28.9, 28.4), s(80, 20, 54.5, 27, 27.5))).toBe(false);
  });
  it("never bets more than what is bet now (Anytime TD, Dec 6: 169 bets against the 65 of edge 5+ and +2000)", () => {
    expect(passes(s(169, 30, 65.3, 47.4, 17.9), s(65, 14, 40.3, 32.1, 8.2))).toBe(false);
  });
});

describe("sharpen", () => {
  // 40 slates. Shorter prices (+300) break even; long shots (+2500) only lose; most of the profit sits at +800 to +1500.
  const pool: SharpenBet[] = [];
  for (let i = 0; i < 40; i++) {
    pool.push(bet(i, `g${i}a`, i % 4 === 0 ? 3 : -1, 300, 0.3));
    pool.push(bet(i, `g${i}b`, i % 5 === 0 ? 10 : -1, 1000, 0.15));
    pool.push(bet(i, `g${i}c`, -1, 2500, 0.06));
  }
  it("finds the price cap that drops the losing long shots, and keeps it only if both halves hold", () => {
    const r = sharpen(pool, { current: [] });
    expect(r.current.bets).toBe(120);
    expect(r.best?.cuts).toEqual([{ kind: "maxPrice", v: 2000 }]);
    expect(r.best!.stats.units).toBeGreaterThan(r.current.stats.units);
    expect(r.best!.stats.half1.units).toBeGreaterThan(0);
    expect(r.best!.stats.half2.units).toBeGreaterThan(0);
  });
  it("never picks a cut that can't be applied live (top N a slate needs a daily lock)", () => {
    const r = sharpen(pool, { current: [] });
    expect(r.cuts.every((c) => c.live || c.cuts.some((x) => x.kind === "perSlate"))).toBe(true);
    expect(r.best?.cuts.some((x) => x.kind === "perSlate")).toBe(false);
  });
  it("leaves things alone when nothing beats the current version", () => {
    const flat = pool.map((x, i) => ({ ...x, net: i % 2 ? -1 : 1 }));
    expect(sharpen(flat, { current: [] }).best).toBeUndefined();
  });
  it("judges the cut in place against the full slice (the weekly re-check)", () => {
    const r = sharpen(pool, { current: [{ kind: "maxPrice", v: 2000 }] });
    expect(r.keep).toBe(true);
    const bad = sharpen(pool, { current: [{ kind: "maxPrice", v: 600 }] });
    expect(bad.keep).toBe(false);
  });
  it("adds a section's own fixed rule on top of every cut (First Basket: one per game, top 2 a day)", () => {
    const base: Cut[] = [{ kind: "perGame", by: "p" }, { kind: "perSlate", n: 2, by: "p" }];
    const r = sharpen(pool, { current: [], base });
    expect(r.current.bets).toBe(80);
  });
  it("needs a pool big enough to judge", () => expect(sharpen(pool.slice(0, 30), { current: [] }).skipped).toMatch(/30 bets/));
  it("menu only offers cuts the bets can be judged on", () => {
    const noPrice = pool.map(({ game, at, net }) => ({ game, at, net }));
    expect(menu(noPrice).every((c) => c.every((x) => x.kind === "perGame" || x.kind === "perSlate"))).toBe(true);
  });
});
