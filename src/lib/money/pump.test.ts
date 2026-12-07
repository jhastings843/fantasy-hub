import { describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.mock("@/lib/redis/client", () => ({ redis: {} }));
import { isPumpSummary } from "./pump";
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
