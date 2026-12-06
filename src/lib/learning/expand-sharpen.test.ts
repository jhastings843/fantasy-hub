import { describe, expect, it } from "vitest";
import { expand, type SectionState } from "./engine";

describe("a kept sharpen cut is part of the slice (Jack, 2026-12-06: 'that becomes the norm')", () => {
  const bets = [
    { game: "a", week: 1, at: "2026-11-02T18:00:00Z", net: 5, key: "a|1", p: 0.2, price: 500 },
    { game: "b", week: 1, at: "2026-11-02T18:00:00Z", net: -1, key: "b|1", p: 0.06, price: 4000 },
  ];
  const state = (sharpen?: object): SectionState =>
    ({ v: 1, section: "nfl-attd-ours", entries: { "attd:value": { id: "attd:value", label: "Value", status: "active", registeredAt: "2026-10-01T00:00:00Z", registeredWeek: 1, ...(sharpen ? { sharpen } : {}) } } }) as SectionState;
  it("cuts the slice's bets everywhere expand is used (reviews, views, the next check)", () => {
    const cut = { cuts: [{ kind: "maxPrice", v: 2000 }], label: "+2000 or shorter", from: "2026-12-06T05:00:00Z", keptAt: "2026-12-06T17:00:00Z" };
    expect(expand(state(cut), [{ id: "attd:value", label: "Value", bets }])[0].bets.map((b) => b.game)).toEqual(["a"]);
    expect(expand(state(), [{ id: "attd:value", label: "Value", bets }])[0].bets).toHaveLength(2);
  });
});
