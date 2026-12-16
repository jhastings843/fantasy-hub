import { describe, expect, it } from "vitest";
import { placeChances } from "@/lib/models/cbb/bracket";
import { buildCandidates, gameTeams, mostLikely, picksFromRecord, picksToRecord, prepareBracket, simulateBracket } from "./bracket";
import { CFP_2026_BRACKET } from "./cfp";
import { FIXTURE_CFP_2026 } from "./fixture-cfp";
import { placeCdf } from "./objective";

const p = prepareBracket(CFP_2026_BRACKET, FIXTURE_CFP_2026);
const idOf = (abbr: string) => p.teams.findIndex((t) => t.abbr === abbr);

describe("CFP bracket layout and odds", () => {
  it("12 teams, 11 games, 4 rounds", () => {
    expect([p.n, p.G, p.R]).toEqual([12, 11, 4]);
  });

  it("advancement sums to 1 per game and to the game count per round", () => {
    for (let g = 0; g < p.G; g++) {
      let s = 0;
      for (let i = 0; i < p.n; i++) s += p.gameWin[g * p.n + i];
      expect(s).toBeCloseTo(1, 10);
    }
    const games = [4, 4, 2, 1];
    p.adv.forEach((r, k) => expect(r.reduce((a, b) => a + b, 0)).toBeCloseTo(games[k], 10));
    p.pub.forEach((r, k) => expect(r.reduce((a, b) => a + b, 0)).toBeCloseTo(games[k], 10));
    // Seeds 1-4 have byes: no first-round game.
    for (let s = 0; s < 4; s++) expect(p.adv[0][s]).toBe(0);
    // Every team's chance only shrinks round to round.
    for (let i = 0; i < p.n; i++) for (let r = 2; r < p.R; r++) expect(p.adv[r][i]).toBeLessThanOrEqual(p.adv[r - 1][i] + 1e-12);
  });

  it("uses matchup overrides and the home edge", () => {
    expect(p.win[idOf("TTU") * p.n + idOf("MISS")]).toBeCloseTo(0.52, 10);
    expect(p.win[idOf("ND") * p.n + idOf("BSU")]).toBeCloseTo(0.86, 10);
    // Miami (18) hosts Indiana (15): 3 points plus 2.5 at home over sigma 17.5.
    expect(p.win[idOf("MIA") * p.n + idOf("IND")]).toBeGreaterThan(0.6);
  });

  it("fits the posted public shares and flags the rest", () => {
    const champ = FIXTURE_CFP_2026.public.champion;
    for (const [id, s] of Object.entries(champ)) {
      const i = p.teams.findIndex((t) => t.id === id);
      expect(p.pub[3][i]).toBeCloseTo(s, 3);
      expect(p.pubKnown[3][i]).toBe(true);
    }
    expect(p.pub[0][idOf("TTU")]).toBeCloseTo(0.48, 3);
    expect(p.pubKnown[0][idOf("TTU")]).toBe(true);
    expect(p.pubKnown[3][idOf("OSU")]).toBe(false);
    expect(p.pubEstimated).toBe(true);
  });

  it("simulated title odds match the exact odds", () => {
    const sims = simulateBracket(p, { T: 20000, K: 50, seed: 7 });
    const champs = new Array(p.n).fill(0);
    for (let t = 0; t < sims.T; t++) champs[sims.outcomes[t * p.G + p.G - 1]]++;
    for (let i = 0; i < p.n; i++) expect(Math.abs(champs[i] / sims.T - p.adv[3][i])).toBeLessThan(0.012);
  });

  it("public brackets are valid and drawn conditional on their champion", () => {
    const sims = simulateBracket(p, { T: 10, K: 4000, seed: 3 });
    for (let k = 0; k < sims.K; k++)
      for (let g = 0; g < p.G; g++) expect(gameTeams(p, g, sims.opponents, k * p.G)).toContain(sims.opponents[k * p.G + g]);
    // Weighted over groups, the public's first-round share for Texas Tech comes back near the posted 0.48.
    let tt = 0;
    for (const grp of sims.groups) {
      let c = 0;
      for (let k = grp.start; k < grp.end; k++) if (sims.opponents[k * p.G] === idOf("TTU")) c++;
      tt += grp.weight * (c / (grp.end - grp.start));
    }
    expect(Math.abs(tt - 0.48)).toBeLessThan(0.05);
  });

  it("candidates are valid brackets and the most likely one is chalk-ish", () => {
    const cands = buildCandidates(p);
    expect(cands.length).toBeGreaterThan(30);
    for (const c of cands) for (let g = 0; g < p.G; g++) expect(gameTeams(p, g, c.picks)).toContain(c.picks[g]);
    const ml = mostLikely(p);
    expect(ml.picks[p.G - 1]).toBe(idOf("UGA"));
    const back = picksFromRecord(p, picksToRecord(p, ml.picks));
    expect(back.filled).toBe(0);
    expect(Array.from(back.picks)).toEqual(Array.from(ml.picks));
  });
});

describe("place distribution with ties", () => {
  it("matches cbb's exact placeChances", () => {
    for (const [qb, qt, m] of [
      [0.05, 0.1, 50],
      [0.002, 0.03, 299],
      [0.2, 0.0, 40],
      [0.01, 0.2, 120],
    ]) {
      const places = 12;
      const pk = placeChances(qb, qt, m, places);
      const cuts = [1, 3, 5, 10, 12];
      const cdf = placeCdf(qb, qt, m, cuts);
      cuts.forEach((c, i) => expect(cdf[i]).toBeCloseTo(pk.slice(0, c).reduce((a, b) => a + b, 0), 6));
    }
  });
});
