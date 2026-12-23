import { beforeEach, describe, expect, it, vi } from "vitest";

const r = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("./client", () => ({ redis: r }));

import { cached } from "./cached";

beforeEach(() => {
  r.get.mockReset();
  r.set.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("cached", () => {
  it("fetches live when Redis refuses reads and writes", async () => {
    r.get.mockRejectedValue(new Error("max requests limit exceeded"));
    r.set.mockRejectedValue(new Error("max requests limit exceeded"));
    await expect(cached("k", 60, async () => [1, 2])).resolves.toEqual([1, 2]);
  });

  it("shares one live fetch between callers during an outage", async () => {
    r.get.mockRejectedValue(new Error("down"));
    r.set.mockRejectedValue(new Error("down"));
    const fetcher = vi.fn(async () => 7);
    await Promise.all([cached("k", 60, fetcher), cached("k", 60, fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("still serves a hit without fetching", async () => {
    r.get.mockResolvedValue(5);
    const fetcher = vi.fn(async () => 7);
    expect(await cached("k", 60, fetcher)).toBe(5);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("still throws when the source itself is down", async () => {
    r.get.mockRejectedValue(new Error("down"));
    await expect(cached("k", 60, async () => { throw new Error("sleeper 503"); })).rejects.toThrow("sleeper 503");
  });
});
