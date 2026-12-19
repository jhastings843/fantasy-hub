import { describe, expect, it } from "vitest";
import { applyRefinements, nextSlate } from "./refine-core";

const ATTD = "nfl-attd-ours";
const ref = { cuts: [{ kind: "minEdge" as const, v: 0.05 }, { kind: "maxPrice" as const, v: 2000 }], from: "2026-12-06T05:00:00Z" };
const bet = (kickoff: string, price: number, p: number, section = ATTD, game = "WAS at TEN") => ({ section, kickoff, game, price, chance: { p, price } });

describe("applyRefinements", () => {
  it("cuts a section's bets from its start date on, and leaves other sections alone", () => {
    const xs = [
      bet("2026-12-06T18:00:00Z", 600, 0.23), // 23% vs 14.3%: kept
      bet("2026-12-06T18:00:00Z", 4500, 0.1), // longer than +2000: cut
      bet("2026-12-06T18:00:00Z", 300, 0.27), // 2 points over break-even: cut
      bet("2026-12-04T01:15:00Z", 2000, 0.06), // before the refinement started: untouched
      bet("2026-12-06T23:00:00Z", 4500, 0.1, "nba-firstbasket-ours"),
    ];
    const out = applyRefinements(new Map([[ATTD, ref]]), xs);
    expect(out.map((b) => b.price)).toEqual([600, 2000, 4500]);
    expect(out[2].section).toBe("nba-firstbasket-ours");
  });
  it("an ended refinement stops cutting from its end", () => {
    const ended = { ...ref, to: "2026-12-13T05:00:00Z" };
    expect(applyRefinements(new Map([[ATTD, ended]]), [bet("2026-12-14T18:00:00Z", 4500, 0.1)])).toHaveLength(1);
  });
  it("one per game keeps the biggest edge in each game", () => {
    const pg = { cuts: [{ kind: "perGame" as const, by: "edge" as const }], from: "2026-12-06T05:00:00Z" };
    const out = applyRefinements(new Map([[ATTD, pg]]), [bet("2026-12-06T18:00:00Z", 600, 0.2), bet("2026-12-06T18:00:00Z", 600, 0.3), bet("2026-12-06T18:00:00Z", 600, 0.2, ATTD, "CAR at MIN")]);
    expect(out.map((b) => [b.game, b.chance.p])).toEqual([["WAS at TEN", 0.3], ["CAR at MIN", 0.2]]);
  });
  it("never applies a top-N-a-slate cut to live bets", () => {
    const ps = { cuts: [{ kind: "perSlate" as const, n: 1, by: "p" as const }], from: "2026-12-06T05:00:00Z" };
    expect(applyRefinements(new Map([[ATTD, ps]]), [bet("2026-12-06T18:00:00Z", 600, 0.2), bet("2026-12-06T18:00:00Z", 600, 0.3, ATTD, "B")])).toHaveLength(2);
  });
});

describe("nextSlate", () => {
  it("is the next midnight Eastern, in and out of daylight time", () => {
    expect(nextSlate(new Date("2026-12-06T16:00:00Z"))).toBe("2026-12-07T05:00:00.000Z");
    expect(nextSlate(new Date("2026-12-07T03:00:00Z"))).toBe("2026-12-07T05:00:00.000Z"); // 10 PM Dec 6 Eastern
    expect(nextSlate(new Date("2026-10-15T16:00:00Z"))).toBe("2026-10-16T04:00:00.000Z");
  });
});

import { bakedCuts, decide, keepIt, restart, seasonFor, switchBack, type RecordLike } from "./refine-core";
import type { SharpenResult, Stats } from "./sharpen";

const st = (bets: number, units: number, perSlate = 4, maxSlate = 10): Stats => ({ bets, wins: 10, units, roi: 0, t: 0, half1: { bets: bets / 2, units: units / 2 }, half2: { bets: bets / 2, units: units / 2 }, perSlate, maxSlate });
const result = (o: Partial<SharpenResult> = {}): SharpenResult => ({
  pool: 316,
  mid: "2026-11-16",
  current: { cuts: [], label: "every bet the slice keeps", bets: 316, stats: st(316, 35.7, 17.6, 69) },
  full: st(316, 35.7, 17.6, 69),
  cuts: [],
  ...o,
});
const best = { cuts: [{ kind: "minEdge" as const, v: 0.05 }, { kind: "maxPrice" as const, v: 2000 }], label: "edge 5+ points and +2000 or shorter", live: true, pass: true, stats: st(65, 40.3, 3.6, 13) };
const rec = (): RecordLike => ({ section: "nfl-attd-ours", history: [], declined: [] });
const now = new Date("2026-12-06T16:00:00Z");
const base = { name: "NFL Anytime TD", slice: "attd:value", live: true, staked: true, now };

describe("decide (Jack, 2026-12-06: bet the sharper version at once, tap to keep or switch back)", () => {
  it("starts a trial from the next slate and pushes with the numbers", () => {
    const d = decide({ ...base, rec: rec(), result: result({ best }) });
    expect(d.rec.active).toMatchObject({ status: "trial", from: "2026-12-07T05:00:00.000Z", slice: "attd:value", label: best.label });
    expect(d.alert?.title).toBe("Sharper bets: NFL Anytime TD");
    expect(d.alert?.message).toContain("3.6 a slate (most 13) instead of 17.6 a slate (most 69), +40.3u vs +35.7u");
  });
  it("report only when the slice isn't live or the section stakes nothing", () => {
    expect(decide({ ...base, live: false, rec: rec(), result: result({ best }) }).rec.active).toBeUndefined();
    expect(decide({ ...base, staked: false, rec: rec(), result: result({ best }) }).did).toMatch(/stakes no bets/);
  });
  it("changes a section's cut at most once a week", () => {
    const first = decide({ ...base, rec: rec(), result: result({ best }) }).rec;
    const better = { ...best, cuts: [{ kind: "maxPrice" as const, v: 1500 }], label: "+1500 or shorter" };
    expect(decide({ ...base, now: new Date("2026-12-09T16:00:00Z"), rec: first, result: result({ best: better }) }).did).toMatch(/under 7 days/);
    // (kept cuts count too: see the keep test)
    const later = decide({ ...base, now: new Date("2026-12-14T16:00:00Z"), rec: first, result: result({ best: better }) });
    expect(later.rec.active?.label).toBe("+1500 or shorter");
    expect(later.rec.history.at(-1)?.to).toBe("2026-12-15T05:00:00.000Z");
  });
  it("ends a cut that stopped beating the full slice, after its first week", () => {
    const first = decide({ ...base, rec: rec(), result: result({ best }) }).rec;
    const d = decide({ ...base, now: new Date("2026-12-14T16:00:00Z"), rec: first, result: result({ keep: false }) });
    expect(d.rec.active).toBeUndefined();
    expect(d.alert?.title).toBe("Back to the full slice: NFL Anytime TD");
  });
  it("ends the cut when a different slice goes live", () => {
    const first = decide({ ...base, rec: rec(), result: result({ best }) }).rec;
    expect(decide({ ...base, slice: "attd:edge5", rec: first, result: result() }).rec.active).toBeUndefined();
  });
  it("keep, switch back (not retried for 30 days), restart", () => {
    const first = decide({ ...base, rec: rec(), result: result({ best }) }).rec;
    const id = first.active!.id;
    // Kept: the trial leaves the record and becomes the slice's cut, added to any it already had.
    const kept = keepIt(first, id, now, { cuts: [{ kind: "perGame", by: "edge" }], label: "one per game (biggest edge)", from: "2026-11-30T05:00:00.000Z", keptAt: "2026-11-30T12:00:00.000Z" })!;
    expect(kept.rec.active).toBeUndefined();
    expect(kept.rec.history.at(-1)?.status).toBe("kept");
    expect(kept.cut.cuts).toHaveLength(3);
    expect(kept.cut.label).toBe("one per game (biggest edge) and edge 5+ points and +2000 or shorter");
    expect(kept.cut.from).toBe("2026-11-30T05:00:00.000Z");
    // A cut kept 3 days ago counts toward the weekly limit.
    expect(decide({ ...base, now: new Date("2026-12-09T16:00:00Z"), bakedAt: "2026-12-06T16:00:00Z", rec: kept.rec, result: result({ best }) }).did).toMatch(/under 7 days/);
    const back = switchBack(first, id, new Date("2026-12-06T20:00:00Z"));
    expect(back.active).toBeUndefined();
    // It never started (from tomorrow), so it ends where it would have begun.
    expect(back.history.at(-1)?.to).toBe("2026-12-07T05:00:00.000Z");
    expect(decide({ ...base, now: new Date("2026-12-20T16:00:00Z"), rec: back, result: result({ best }) }).did).toMatch(/switched back from/);
    expect(restart(back, now).active).toMatchObject({ status: "trial", label: best.label });
  });
});

describe("bakedCuts and seasonFor", () => {
  it("reads the live slice's kept cut for staking", () => {
    const m = bakedCuts([
      { section: "nfl-attd-ours", entries: { "attd:value": { status: "active", sharpen: { cuts: [{ kind: "maxPrice", v: 2000 }], label: "", from: "2026-12-06T05:00:00Z", keptAt: "" } }, "attd:edge5": { status: "collecting" } } },
      { section: "nba-props-ours", entries: { x: { status: "collecting", sharpen: { cuts: [{ kind: "maxPrice", v: 100 }], label: "", from: "", keptAt: "" } } } },
    ]);
    expect([...m.keys()]).toEqual(["nfl-attd-ours"]);
  });
  it("seasons", () => {
    expect(seasonFor("nfl-attd-ours", new Date("2026-12-06T12:00:00Z"))).toBe(2026);
    expect(seasonFor("nba-firstbasket-ours", new Date("2027-02-01T12:00:00Z"))).toBe(2026);
    expect(seasonFor("cbb-model-ours", new Date("2027-03-01T12:00:00Z"))).toBe(2026);
  });
});

it("freezes the latest trial t and distinct season menu count on Keep", () => {
  const other = { ...best, cuts: [{ kind: "maxPrice" as const, v: 500 }], pass: false };
  const first = decide({ ...base, rec: rec(), result: result({ best, cuts: [best, other] }) }).rec;
  const current = { ...result().current, cuts: best.cuts, stats: { ...best.stats, t: 1.23 } };
  const next = decide({ ...base, rec: first, result: result({ current, cuts: [best] }) }).rec;
  const kept = keepIt(next, next.active!.id, now)!;
  const snapshot = { season: 2026, trials: 2, t: 1.23 };
  expect(kept.cut.luck).toEqual(snapshot);
  expect(kept.rec.history.at(-1)?.luck).toEqual(snapshot);
  expect(first.active?.luck?.t).toBe(best.stats.t);
  const later = decide({ ...base, now: new Date("2027-10-01"), rec: kept.rec, result: result({ best, cuts: [best] }) });
  expect(later.rec.cutTrialsBySeason).toEqual({ 2026: 2, 2027: 1 });
  expect(later.rec.active?.luck?.trials).toBe(1);
});

it("does not invent a count for a legacy trial or reuse a previous season's t", () => {
  const legacy = decide({ ...base, rec: rec(), result: result({ best }) }).rec;
  expect(keepIt(legacy, legacy.active!.id, now)?.cut.luck).toBeUndefined();
  const current = decide({ ...base, rec: rec(), result: result({ best, cuts: [best] }) }).rec;
  expect(keepIt(current, current.active!.id, new Date("2027-10-01"))?.cut.luck).toBeUndefined();
});
