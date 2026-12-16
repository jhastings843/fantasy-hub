import { describe, expect, it } from "vitest";
import { bestTiebreakGuess, CFP_TIEBREAKER, DEFAULT_DOUBLING_SCORING, pickPoints, tiebreakFromGames } from "./scoring";

describe("scoring", () => {
  it("default table is flagged unverified", () => {
    expect(DEFAULT_DOUBLING_SCORING.verified).toBe(false);
    expect([0, 1, 2, 3].map((r) => pickPoints(DEFAULT_DOUBLING_SCORING, r, 5))).toEqual([10, 20, 40, 80]);
    expect(pickPoints({ ...DEFAULT_DOUBLING_SCORING, seedBonus: true }, 0, 12)).toBe(22);
  });

  it("tiebreak inputs from game totals", () => {
    const t = tiebreakFromGames([50, 52, 54, 48], 14);
    expect(t.mean).toBe(204);
    expect(t.sd).toBeCloseTo(28, 6);
  });

  it("tiebreak guess", () => {
    expect(bestTiebreakGuess({ mean: 560.4, sd: 46 }, CFP_TIEBREAKER).guess).toBe(560);
    const one = bestTiebreakGuess({ mean: 560, sd: 46 }, CFP_TIEBREAKER, [560]);
    // One rival at the mean: matching him splits every tie (0.5); 559 or 561 wins only one side (just under 0.5).
    expect(one.guess).toBe(560);
    expect(one.pWinTie).toBeCloseTo(0.5, 6);
    // Two rivals either side of the mean: sit just outside one of them and take its whole tail.
    const two = bestTiebreakGuess({ mean: 560, sd: 46 }, CFP_TIEBREAKER, [540, 580]);
    expect([539, 581]).toContain(two.guess);
    expect(two.pWinTie).toBeGreaterThan(0.3);
  });
});
