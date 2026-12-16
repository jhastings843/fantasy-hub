import { describe, expect, it } from "vitest";
import { basePoints, bestFour, eventPoints, JLCS_EVENTS, pointSteps } from "./jlcs";
import { pointTiers } from "./objective";

describe("JLCS points", () => {
  it("matches the post's examples", () => {
    expect(eventPoints({ place: 1, fieldSize: 300, major: true })).toBe(125);
    expect(eventPoints({ place: 1, fieldSize: 300, major: true, beatJingles: true })).toBe(135);
    expect(eventPoints({ place: 7, fieldSize: 300, beatJingles: true })).toBe(65);
    expect(eventPoints({ place: 1, fieldSize: 300 })).toBe(100);
  });

  it("place table", () => {
    expect([1, 2, 3, 4, 5, 6, 10].map((k) => basePoints(k, 300))).toEqual([100, 85, 75, 65, 65, 55, 55]);
  });

  it("percentile beats place for big fields", () => {
    // 11th has no place score (5) but is top 10% of 300.
    expect(basePoints(11, 300)).toBe(45);
    expect(basePoints(30, 300)).toBe(45);
    expect(basePoints(31, 300)).toBe(30);
    expect(basePoints(75, 300)).toBe(30);
    expect(basePoints(150, 300)).toBe(15);
    expect(basePoints(151, 300)).toBe(5);
    // 1000 entries: 90th is still top 10%.
    expect(basePoints(90, 1000)).toBe(45);
  });

  it("place beats percentile for small fields", () => {
    expect(basePoints(6, 20)).toBe(55);
    expect(basePoints(11, 20)).toBe(5);
    expect(basePoints(10, 20)).toBe(55);
  });

  it("best 4", () => {
    expect(bestFour([80, 60, 105, 30, 95, 50, 110])).toEqual({ total: 390, counted: [110, 105, 95, 80] });
    expect(bestFour([80, 60, 105, 30, 95, 50, 110, 100])).toEqual({ total: 410, counted: [110, 105, 100, 95] });
    expect(bestFour([null, 45]).total).toBe(45);
  });

  it("steps rebuild the table", () => {
    for (const N of [5, 20, 40, 300, 1000]) {
      const steps = pointSteps(N);
      for (let k = 1; k <= N; k++) expect(steps.filter((s) => s.place >= k).reduce((a, s) => a + s.drop, 5)).toBe(basePoints(k, N));
    }
  });

  it("tiers for 300", () => {
    expect(pointTiers(300).map((t) => [t.label, t.points])).toEqual([
      ["1st", 100],
      ["2nd", 85],
      ["3rd", 75],
      ["4th to 5th", 65],
      ["6th to 10th", 55],
      ["11th to 30th (top 10%)", 45],
      ["31st to 75th (top 25%)", 30],
      ["76th to 150th (top 50%)", 15],
      ["Any other entry", 5],
    ]);
  });

  it("10 events, 3 Majors", () => {
    expect(JLCS_EVENTS).toHaveLength(10);
    expect(JLCS_EVENTS.filter((e) => e.major).map((e) => e.n)).toEqual([2, 5, 10]);
    expect(JLCS_EVENTS[9].lastChance).toBe(true);
  });
});
