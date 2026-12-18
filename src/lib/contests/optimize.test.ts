import { describe, expect, it } from "vitest";
import { gameTeams } from "./bracket";
import { JLCS_CFP_2026 } from "./cfp";
import { FIXTURE_CFP_2026 } from "./fixture-cfp";
import { optimizeContest, rescoreContest } from "./optimize";
import type { ContestData } from "./types";

describe("optimizeContest on the fixture", () => {
  const t0 = performance.now();
  const r = optimizeContest(JLCS_CFP_2026, FIXTURE_CFP_2026);
  const ms = performance.now() - t0;

  it("runs in a few seconds", () => {
    expect(ms).toBeLessThan(5000);
  });

  it("returns valid brackets for all 11 games", () => {
    const p = r.state.prepared;
    for (const c of [r.recommended, r.alternates.safe, r.alternates.balanced, r.alternates.maxWin]) {
      expect(Object.keys(c.picks)).toHaveLength(11);
      expect(c.rows).toHaveLength(11);
      const cand = r.state.cands[c.index];
      for (let g = 0; g < p.G; g++) expect(gameTeams(p, g, cand.picks)).toContain(cand.picks[g]);
      expect(c.champion.id).toBe(c.picks.F);
      const m = c.metrics;
      expect(m.pFirst).toBeLessThanOrEqual(m.pTop10 + 1e-12);
      // top 10 places fit inside the top 10% only when the field is 100+ (was 98 on Dec 18).
      if (r.fieldSize >= 100) expect(m.pTop10).toBeLessThanOrEqual(m.pTop10pct + 1e-12);
      expect(m.pTop10pct).toBeLessThanOrEqual(m.pTop25pct + 1e-12);
      expect(m.dist.reduce((a, d) => a + d.p, 0)).toBeCloseTo(1, 6);
      expect(m.expPoints).toBeGreaterThan(5);
    }
    expect(r.alternates.maxWin.metrics.pFirst).toBeGreaterThanOrEqual(r.recommended.metrics.pFirst);
  });

  it("labels every estimate", () => {
    expect(r.fieldSize).toBe(JLCS_CFP_2026.defaultFieldSize);
    expect(r.fieldSizeEstimated).toBe(true);
    expect(r.estimates.join(" ")).toMatch(/FIXTURE/);
    expect(r.estimates.join(" ")).toMatch(new RegExp(`Field size ${JLCS_CFP_2026.defaultFieldSize} is an estimate`));
    expect(r.estimates.join(" ")).toMatch(/Scoring is unverified/);
    expect(r.estimates.join(" ")).toMatch(/random public entry/);
    expect(r.tiebreaker.guess).toBe(572);
  });

  it("rescores a new field size without new sims", () => {
    const big = rescoreContest(r, 2000);
    expect(big.fieldSize).toBe(2000);
    expect(big.fieldSizeEstimated).toBe(false);
    expect(big.recommended.metrics.pFirst).toBeLessThan(r.recommended.metrics.pFirst + 1e-9);
  });

  it("scores Jingles' entry when given", () => {
    const withJ: ContestData = {
      ...FIXTURE_CFP_2026,
      jinglesPicks: { picks: { ...r.alternates.safe.picks }, tiebreak: 560, official: false, source: "FIXTURE picks email" },
    };
    const rj = optimizeContest(JLCS_CFP_2026, withJ, { T: 1000, K: 200 });
    expect(rj.rival?.filled).toBe(0);
    expect(rj.recommended.metrics.rivalEstimated).toBe(false);
    expect(rj.estimates.join(" ")).toMatch(/predicted from FIXTURE picks email/);
    // The same bracket as his ties him every sim; the tiebreak decides.
    const same = rj.candidates.find((c) => JSON.stringify(c.picks) === JSON.stringify(withJ.jinglesPicks!.picks))!;
    expect(same.metrics.pBeatRival).toBeCloseTo(rj.tiebreaker.pWinTie!, 6);
  });
});

describe("contrarian champion against an over-picked favorite", () => {
  // Toy field: UGA and OSU nearly even on our ratings, but 60% of the public takes UGA and 3% OSU.
  const toy: ContestData = {
    ...FIXTURE_CFP_2026,
    teams: FIXTURE_CFP_2026.teams.map((t) => (t.abbr === "UGA" ? { ...t, rating: 23 } : t.abbr === "OSU" ? { ...t, rating: 22.5 } : t)),
    matchups: [],
    public: { source: "estimate", fetchedAt: null, champion: { "fx-uga": 0.6, "fx-osu": 0.03 } },
  };
  const r = optimizeContest(JLCS_CFP_2026, toy, { fieldSize: 300, T: 3000, K: 400 });
  const best = (id: string) => r.candidates.filter((c) => c.championId === id).sort((a, b) => b.metrics.expPoints - a.metrics.expPoints)[0];

  it("ranks the contrarian champion above the favorite by expected JLCS points in a 300 field", () => {
    const uga = best("fx-uga");
    const osu = best("fx-osu");
    const odds = (id: string) => r.odds.find((o) => o.id === id)!;
    // The favorite really is the better title bet on our numbers...
    expect(odds("fx-uga").model[3]).toBeGreaterThan(odds("fx-osu").model[3]);
    // ...but the contrarian bracket is worth more JLCS points, and wins more often.
    expect(osu.metrics.expPoints).toBeGreaterThan(uga.metrics.expPoints);
    expect(osu.metrics.pFirst).toBeGreaterThan(uga.metrics.pFirst);
    expect(r.recommended.champion.id).not.toBe("fx-uga");
  });
});
