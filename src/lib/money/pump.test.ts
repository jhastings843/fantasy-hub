import { describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.mock("@/lib/redis/client", () => ({ redis: {} }));
import { isPumpSummary, pumpNeedsYou } from "./pump";
import { good } from "./pump.fixture";


describe("isPumpSummary", () => {
  it("accepts a good payload, and a null lastPostAt", () => {
    expect(isPumpSummary(good)).toBe(true);
    expect(isPumpSummary({ ...good, grok: { ...good.grok, connected: false, lastPostAt: null } })).toBe(true);
  });
  it("rejects wrong version, mode, or non-https url", () => {
    expect(isPumpSummary({ ...good, v: 2 })).toBe(false);
    expect(isPumpSummary({ ...good, mode: "live" })).toBe(false);
    expect(isPumpSummary({ ...good, url: "http://x.com" })).toBe(false);
  });
  it("rejects missing or mistyped fields", () => {
    expect(isPumpSummary(null)).toBe(false);
    expect(isPumpSummary([])).toBe(false);
    expect(isPumpSummary({ ...good, script: { ...good.script, equity: "1" } })).toBe(false);
    expect(isPumpSummary({ ...good, script: { ...good.script, equity: NaN } })).toBe(false);
    expect(isPumpSummary({ ...good, grok: { ...good.grok, connected: 1 } })).toBe(false);
    expect(isPumpSummary({ ...good, grok: undefined })).toBe(false);
    const noKill: Record<string, unknown> = { ...good.script };
    delete noKill.killSwitch;
    expect(isPumpSummary({ ...good, script: noKill })).toBe(false);
  });
});

describe("pumpNeedsYou", () => {
  const base = (over: Record<string, unknown> = {}) =>
    ({ ...good, at: 1_000_000_000_000, script: { ...good.script, ...over } }) as unknown as Parameters<typeof pumpNeedsYou>[0];
  it("is empty without data or without items", () => {
    expect(pumpNeedsYou(null, 1_000_000_000_000)).toEqual([]);
    expect(pumpNeedsYou(base(), 1_000_000_000_000)).toEqual([]);
  });
  it("lists the desk's own needs-you items with the dashboard link, capped and cleaned", () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `x${i}`, text: `  Problem <b>${i}</b>  `, since: 1 }));
    const out = pumpNeedsYou(base({ needsYou: items }), 1_000_000_000_000);
    expect(out).toHaveLength(5);
    expect(out[0]).toEqual({ text: "Problem b0/b", href: good.url });
  });
  it("flags a desk that went quiet for 2+ hours instead", () => {
    const out = pumpNeedsYou(base({ needsYou: [{ id: "a", text: "x", since: 1 }] }), 1_000_000_000_000 + 3 * 3_600_000);
    expect(out).toEqual([{ text: "Pump Desk has not reported for 3h. Check the Railway service (pump-desk).", href: good.url }]);
  });
});
