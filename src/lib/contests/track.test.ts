import { describe, expect, it } from "vitest";
import { CFP_2026_DATA } from "./data";
import { JLCS_CFP_2026 } from "./cfp";
import { buildTrack, cashPot, type Snapshot, type SnapshotPool } from "./track";

const B1 = { "R1-8v9": "252", "R1-5v12": "251", "R1-7v10": "2390", "R1-6v11": "2633", "QF-1": "61", "QF-4": "251", "QF-2": "2390", "QF-3": "87", "SF-1": "251", "SF-2": "87", F: "87" };
const B2 = { ...B1, "QF-4": "154", "SF-1": "61", "SF-2": "2390", F: "61" };
const CHALK = { ...B2, "R1-8v9": "84", "QF-4": "251", "SF-2": "254", "QF-2": "254" };
const e = (id: string, picks: Record<string, string>, memberId = id) => ({ id, name: id, owner: id, memberId, picks, tiebreak: null, complete: true });

function snap(): Snapshot {
  const others = Array.from({ length: 8 }, (_, i) => e(`o${i}`, i % 2 ? CHALK : B2));
  const tail: SnapshotPool = { id: "tailgate", name: "T", groupId: "t", size: 10, fee: [25, 40], second: 50, entries: [e("j1", B1, "jack"), e("j2", B2, "jack"), ...others] };
  const jl: SnapshotPool = { id: "jlcs", name: "J", groupId: "j", size: 10, entries: [e("j1", B1, "jack"), e("jing", CHALK), ...others, e("empty", {})] };
  return { snapshotAt: "2026-12-19T01:05:00Z", jackEntryIds: ["j1", "j2"], jinglesEntryId: "jing", pools: [jl, tail] };
}

describe("buildTrack", () => {
  it("pot counts $40 for two brackets", () => {
    expect(cashPot(snap().pools[1])).toBe(40 + 8 * 25);
  });

  it("before any result: zero points, chances add up", () => {
    const t = buildTrack({ config: JLCS_CFP_2026, data: CFP_2026_DATA, snapshot: snap(), results: {}, resultsAt: "x", T: 4000 });
    const jl = t.pools[0];
    expect(jl.entries.every((x) => x.points === 0)).toBe(true);
    expect(jl.entries.reduce((a, x) => a + x.pFirst, 0)).toBeGreaterThanOrEqual(0.999);
    expect(jl.jack.pTop10).toBe(1); // 10 real entries
    expect(jl.pickShares["R1-8v9"]["84"]).toBeCloseTo(5 / 10, 6);
    const tg = t.pools[1];
    expect(tg.jack.cashEv).toBeGreaterThan(0);
    expect(tg.jack.cashEv).toBeLessThanOrEqual(cashPot(snap().pools[1]));
    expect(tg.rooting[0].slot).toBe("R1-8v9");
  });

  it("a final result scores entries and knocks the loser out", () => {
    const results = { "R1-8v9": { status: "final" as const, teams: ["252", "84"] as [string, string], score: [27, 24] as [number, number], winner: "84", date: null } };
    const t = buildTrack({ config: JLCS_CFP_2026, data: CFP_2026_DATA, snapshot: snap(), results, resultsAt: "x", T: 4000 });
    const jl = t.pools[0];
    const jing = jl.entries.find((x) => x.isJingles)!;
    const jack = jl.entries.find((x) => x.mine)!;
    expect(jing.points).toBe(75);
    expect(jack.points).toBe(0);
    expect(jing.rank).toBe(1);
    // Jack picked BYU to win R1 only; ND champion alive, max loses 75.
    expect(jack.maxPoints).toBe(75 + 75 + 75 + 75 + 75 + 75 + 75 + 75 + 150 + 150 + 300 - 75);
    expect(jack.championAlive).toBe(true);
    expect(t.games.find((g) => g.slot === "R1-8v9")!.score).toEqual([27, 24]);
    // IU now plays UGA in QF-1: both teams known.
    expect(t.games.find((g) => g.slot === "QF-1")!.teams).toEqual(["61", "84"]);
  });
});
