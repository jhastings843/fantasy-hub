import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRedis } from "../../../../../test/fake-redis";

const store = { r: fakeRedis() };
vi.mock("@/lib/redis/client", () => ({ redis: new Proxy({}, { get: (_t, p) => (store.r as Record<string, unknown>)[p as string] }) }));

import { POST } from "./route";
import { getDayDesk } from "@/lib/money/daydesk";
import { dayDeskGood as good } from "@/lib/money/daydesk.fixture";

const call = (body: unknown, auth?: string) =>
  POST(new Request("http://x/api/money/daydesk", { method: "POST", headers: auth ? { authorization: auth } : {}, body: typeof body === "string" ? body : JSON.stringify(body) }));

describe("POST /api/money/daydesk", () => {
  beforeEach(() => {
    store.r = fakeRedis();
    process.env.DAYDESK_INGEST_SECRET = "s3cret";
  });
  it("401 when the secret is not configured", async () => {
    delete process.env.DAYDESK_INGEST_SECRET;
    expect((await call(good, "Bearer ")).status).toBe(401);
  });
  it("401 without or with a wrong secret, including the Pump Desk one", async () => {
    process.env.PUMP_INGEST_SECRET = "pump";
    expect((await call(good)).status).toBe(401);
    expect((await call(good, "Bearer pump")).status).toBe(401);
  });
  it("400 on a bad body or a live-mode body, 413 over 32 KB", async () => {
    expect((await call({ v: 1 }, "Bearer s3cret")).status).toBe(400);
    expect((await call("not json", "Bearer s3cret")).status).toBe(400);
    expect((await call({ ...good, mode: "live" }, "Bearer s3cret")).status).toBe(400);
    expect((await call({ ...good, url: "http://evil" }, "Bearer s3cret")).status).toBe(400);
    expect((await call({ ...good, pad: "x".repeat(33 * 1024) }, "Bearer s3cret")).status).toBe(413);
  });
  it("200 and stores a good body", async () => {
    const res = await call(good, "Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await getDayDesk()).toEqual(good);
  });
});
