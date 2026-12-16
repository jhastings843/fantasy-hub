import { describe, expect, it } from "vitest";
import { buildCandidates, gameTeams, mostLikely, mulberry32, picksToRecord, prepareBracket } from "./bracket";
import { analyzeCashPool, entrySims, flipPick, jackShares, linearStat, meanDollars, netVsA, optionNet, sharesFast, splitPayouts, statAt, type CashField, type OppTop } from "./cash";
import { CFP_2026_BRACKET } from "./cfp";
import { FIXTURE_CFP_2026 } from "./fixture-cfp";
import { TAILGATE_POOL } from "./tailgate";
import { DEFAULT_DOUBLING_SCORING } from "./scoring";

/** Opponents' top two distinct scores and counts, as the field stores them. */
function oppTop(opp: number[]): OppTop {
  const v = [...new Set(opp)].sort((a, b) => b - a);
  const cnt = (x: number) => opp.filter((s) => s === x).length;
  return { o1: v[0] ?? 0, c1: v.length ? cnt(v[0]) : 0, o2: v[1] ?? 0, c2: v.length > 1 ? cnt(v[1]) : 0 };
}

/** A field of T sims built by hand from per-sim opponent scores. */
function handField(opps: number[][]): CashField {
  const T = opps.length;
  const f: CashField = { T, nOpp: opps[0].length, outcomes: new Uint8Array(0), o1: new Float32Array(T), c1: new Uint8Array(T), o2: new Float32Array(T), c2: new Uint8Array(T), pts: new Float64Array(0) };
  opps.forEach((o, t) => {
    const x = oppTop(o);
    f.o1[t] = x.o1;
    f.c1[t] = x.c1;
    f.o2[t] = x.o2;
    f.c2[t] = x.c2;
  });
  return f;
}

describe("splitPayouts: exact tie splits", () => {
  // Hand-built 3-entry pool: pot $75, runner-up $50.
  it("two tied for 1st split the pot less the $50; the runner-up gets $50", () => {
    expect(splitPayouts([300, 300, 150], 75, 50)).toEqual([12.5, 12.5, 50]);
  });
  it("two tied for 2nd split the $50", () => {
    expect(splitPayouts([300, 150, 150], 75, 50)).toEqual([25, 25, 25]);
  });
  it("clean 1st, 2nd, 3rd", () => {
    expect(splitPayouts([450, 300, 150], 75, 50)).toEqual([25, 50, 0]);
  });
  it("everyone tied: no runner-up, the whole pot is split", () => {
    expect(splitPayouts([150, 150, 150], 75, 50)).toEqual([25, 25, 25]);
  });
  it("always pays out exactly the pot", () => {
    const rand = mulberry32(5);
    for (let i = 0; i < 500; i++) {
      const n = 2 + Math.floor(rand() * 10);
      const s = Array.from({ length: n }, () => 75 * Math.floor(rand() * 6));
      expect(splitPayouts(s, 240, 50).reduce((a, b) => a + b, 0)).toBeCloseTo(240, 9);
    }
  });
});

describe("jackShares and sharesFast match the full payout", () => {
  it("on random pools with 1 or 2 of Jack's entries", () => {
    const rand = mulberry32(9);
    const out = new Float64Array(3);
    for (let i = 0; i < 3000; i++) {
      const nOpp = 1 + Math.floor(rand() * 10);
      const two = rand() < 0.5;
      const pick = () => 75 * Math.floor(rand() * 5);
      const opp = Array.from({ length: nOpp }, pick);
      const xs = two ? [pick(), pick()] : [pick()];
      const pot = 100 + Math.floor(rand() * 200);
      const full = splitPayouts([...xs, ...opp], pot, 50);
      const want = full.slice(0, xs.length).reduce((a, b) => a + b, 0);
      const { a, b, s } = jackShares(xs, oppTop(opp));
      expect(a * (pot - 50) + b * pot + s * 50).toBeCloseTo(want, 9);
      const o = oppTop(opp);
      sharesFast(xs[0], xs[1] ?? 0, two, o.o1, o.c1, o.o2, o.c2, out);
      expect([out[0], out[1], out[2]]).toEqual([a, b, s]);
    }
  });
});

describe("expected dollars", () => {
  it("all-identical brackets: EV is pot / N, net pot / N minus the buy-in", () => {
    // 10 entries, every one with the same bracket, so every sim is a 10-way tie.
    const scores = [0, 75, 300, 450, 900, 150];
    const f = handField(scores.map((s) => Array(9).fill(s)));
    const mine = Float32Array.from(scores);
    const e = entrySims(f, [mine], 50);
    const s = statAt(linearStat(e.X, e.Y), 240);
    expect(s.mean).toBeCloseTo(240 / 10, 9);
    expect(s.mean - 25).toBeCloseTo(-1, 9);
    expect(s.se).toBeCloseTo(0, 9);
    // Two identical entries from Jack in 11, pot grows by $15: he gets 2/11 of $255.
    const e2 = entrySims(f, [mine, mine], 50, 15);
    expect(statAt(linearStat(e2.X, e2.Y), 240).mean).toBeCloseTo((2 * 255) / 11, 9);
  });

  it("is linear in the pot: the linear stat agrees with a direct mean at any pot", () => {
    const rand = mulberry32(3);
    const T = 400;
    const opps = Array.from({ length: T }, () => Array.from({ length: 9 }, () => 75 * Math.floor(rand() * 6)));
    const f = handField(opps);
    const mine = Float32Array.from({ length: T }, () => 75 * Math.floor(rand() * 6));
    const e = entrySims(f, [mine], 50);
    const ls = linearStat(e.X, e.Y);
    for (const pot of [150, 240, 400]) expect(statAt(ls, pot).mean).toBeCloseTo(meanDollars(f, [mine], 50, pot), 9);
    // And both agree with the full payout rule, sim by sim.
    let direct = 0;
    opps.forEach((o, t) => (direct += splitPayouts([mine[t], ...o], 240, 50)[0]));
    expect(statAt(ls, 240).mean).toBeCloseTo(direct / T, 9);
  });
});

describe("flipPick", () => {
  it("always returns a valid bracket", () => {
    const p = prepareBracket(CFP_2026_BRACKET, FIXTURE_CFP_2026);
    const start = mostLikely(p).picks;
    for (let g = 0; g < p.G; g++) {
      const x = flipPick(p, start, g);
      expect(x[g]).not.toBe(start[g]);
      for (let h = 0; h < p.G; h++) expect(gameTeams(p, h, x)).toContain(x[h]);
    }
  });
});

describe("analyzeCashPool on the fixture", () => {
  const p = prepareBracket(CFP_2026_BRACKET, FIXTURE_CFP_2026);
  const cands = buildCandidates(p);
  const ml = mostLikely(p).picks;
  const jl = cands.find((c) => c.champion !== ml[p.G - 1])!.picks;
  const r = analyzeCashPool(p, DEFAULT_DOUBLING_SCORING, cands.map((c) => c.picks), {
    second: TAILGATE_POOL.second,
    fee: [...TAILGATE_POOL.fee],
    scenarios: [{ id: "x", label: "10 brackets", nOpp: 9, pot: 240 }],
    current: picksToRecord(p, ml),
    jlcs: picksToRecord(p, jl),
    currentLabel: "current",
    jlcsLabel: "jlcs",
    Tsearch: 4000,
    Treport: 6000,
  });
  const sc = r.scenarios[0];
  const A = sc.options.find((o) => o.id === "A")!;

  it("returns every option with sane chances and costs", () => {
    expect(sc.options.map((o) => o.id)).toEqual(["A", "B", "Bsimple", "C", "current", "freePair"]);
    for (const o of sc.options) {
      expect(o.pSole1 + o.pShare1).toBeLessThanOrEqual(1);
      expect(o.cost).toBe(o.entries.length === 2 ? 40 : 25);
      const n = optionNet(o, 240);
      expect(n.ev).toBeGreaterThanOrEqual(0);
      expect(n.ev).toBeLessThanOrEqual(255);
    }
    expect(netVsA(A, A, 240)).toBeNull();
    expect(Object.keys(sc.best.picks)).toHaveLength(11);
    expect(sc.jlcs.picks).toEqual(picksToRecord(p, jl));
  });

  it("the best single beats the current bracket on the search, and B uses the JLCS bracket", () => {
    const cur = sc.options.find((o) => o.id === "current")!;
    const d = netVsA(cur, A, 240)!;
    expect(d.mean).toBeLessThan(4 * d.se + 1e-9);
    expect(sc.options.find((o) => o.id === "B")!.entries).toContain("jlcs");
  });
});
