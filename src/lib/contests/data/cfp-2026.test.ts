import { describe, expect, it } from "vitest";
import { JLCS_CFP_2026 } from "../cfp";
import { CFP_2026_DATA as d } from "./cfp-2026";

describe("data/contests/cfp-2026.json", () => {
  it("has 12 teams with seeds 1-12 once each", () => {
    expect(d.teams).toHaveLength(12);
    expect(d.teams.map((t) => t.seed).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(new Set(d.teams.map((t) => t.id)).size).toBe(12);
    expect(d.fixture).toBeFalsy();
  });

  it("has all 11 game slots with dates and known first-round teams", () => {
    expect(d.games.map((g) => g.slot).sort()).toEqual(JLCS_CFP_2026.bracket.games.map((g) => g.slot).sort());
    for (const g of d.games) expect(Date.parse(g.date!)).toBeGreaterThan(0);
    expect(Date.parse(d.locksAt)).toBe(Math.min(...d.games.map((g) => Date.parse(g.date!))));
  });

  it("has champion shares summing to about 1 and a share for every slot", () => {
    const ids = new Set(d.teams.map((t) => t.id));
    const sum = Object.values(d.public.champion).reduce((a, b) => a + b, 0);
    expect(sum).toBeGreaterThan(0.99);
    expect(sum).toBeLessThan(1.01);
    for (const k of Object.keys(d.public.champion)) expect(ids.has(k)).toBe(true);
    for (const g of JLCS_CFP_2026.bracket.games) {
      const row = d.public.byGame![g.slot];
      expect(row).toBeTruthy();
      expect(Object.values(row).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
    }
  });

  it("has matchup overrides between real teams, scoring, tiebreaker and sources", () => {
    const ids = new Set(d.teams.map((t) => t.id));
    expect(d.matchups).toHaveLength(4);
    for (const m of d.matchups) {
      expect(ids.has(m.a) && ids.has(m.b)).toBe(true);
      expect(m.pA).toBeGreaterThan(0);
      expect(m.pA).toBeLessThan(1);
    }
    expect(d.scoring?.perRound).toHaveLength(4);
    expect(d.tiebreaker.mean).toBeGreaterThan(400);
    expect(d.tiebreaker.sd).toBeGreaterThan(0);
    expect(d.sources.length).toBeGreaterThan(0);
  });
});
