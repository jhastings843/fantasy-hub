import { beforeEach, expect, it, vi } from "vitest";

// Every sender is stubbed: these tests prove which ones runPulse calls.
const h = vi.hoisted(() => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), exists: vi.fn() },
  midweek: vi.fn(async () => Response.json({ sent: true, subject: "Lineups" })),
}));
vi.mock("@/lib/redis/client", () => ({ redis: h.redis }));
vi.mock("@/lib/midweek/run", () => ({ runMidweekEmail: h.midweek }));
vi.mock("./tempo", () => ({
  tempoFor: () => ({ tier: "idle", window: "test", et: { day: 3, hour: 9, minute: 0, month: 12 }, dueSends: ["midweek"], dueJobs: [] }),
}));
vi.mock("@/lib/sleeper/client", async (orig) => ({
  ...(await orig<object>()),
  getNflState: async () => ({ week: 16, display_week: 16, season: "2026" }),
}));
vi.mock("@/lib/money/activity", () => ({ addLine: async () => {} }));
vi.mock("@/lib/notify/problems", () => ({ watchProblems: async () => {} }));
vi.mock("@/lib/models/nba/news-store", () => ({ runNbaNews: async () => "" }));
vi.mock("@/lib/models/cbb/sam-watch", () => ({ runSamCbbWatch: async () => "" }));
vi.mock("@/lib/models/cbb/david-store", () => ({ davidCbbIfDue: async () => "" }));
vi.mock("@/lib/models/cbb/sam-store", () => ({ samCbbIfDue: async () => "" }));
vi.mock("@/lib/models/cbb/store", () => ({ runCbb: async () => "" }));
vi.mock("@/lib/picks/nba-track-store", () => ({ recheckSam: async () => "" }));
vi.mock("@/lib/picks/splits-alert", () => ({ runSplitsAlerts: async () => "" }));
vi.mock("@/lib/picks/pool-watch", () => ({ runPoolWatch: async () => "" }));
vi.mock("@/lib/notify/staked", () => ({ runStakedPushes: async () => "" }));

import { runPulse } from "./run";

beforeEach(() => {
  h.midweek.mockClear();
  h.redis.get.mockReset().mockResolvedValue(null);
  h.redis.set.mockReset().mockResolvedValue("OK");
});

it("sends a due email when the send log is working", async () => {
  const receipt = await runPulse();
  expect(h.midweek).toHaveBeenCalledTimes(1);
  expect(receipt.sends[0].status).toBe("sent");
});

it("holds due emails when Redis is down, so nothing repeats every 15 minutes", async () => {
  h.redis.get.mockRejectedValue(new Error("over budget"));
  h.redis.set.mockRejectedValue(new Error("over budget"));
  const receipt = await runPulse();
  expect(h.midweek).not.toHaveBeenCalled();
  expect(receipt.sends[0]).toMatchObject({ id: "midweek", status: "failed" });
});

it("holds them too when reads work but the log can't be written", async () => {
  h.redis.set.mockRejectedValue(new Error("read only"));
  await runPulse();
  expect(h.midweek).not.toHaveBeenCalled();
});
