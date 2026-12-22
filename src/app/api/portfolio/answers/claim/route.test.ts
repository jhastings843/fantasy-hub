import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Mac's answer door fails closed: no secret, wrong header, nothing claimed.

const pending = [{ key: "a:0123456789ab", kind: "action", text: "Did you cancel it?", answer: "done", at: "2026-12-22T21:50:00.000Z" }];
const claim = vi.fn(async () => pending);
vi.mock("@/lib/portfolio/store", () => ({ claimAnswers: () => claim() }));

import { POST } from "./route";

const SECRET = "test-ingest-secret";
const req = (auth?: string) => new Request("http://localhost/api/portfolio/answers/claim", { method: "POST", headers: auth ? { authorization: auth } : {} });

describe("POST /api/portfolio/answers/claim", () => {
  const before = process.env.PORTFOLIO_INGEST_SECRET;
  beforeEach(() => {
    claim.mockClear();
    process.env.PORTFOLIO_INGEST_SECRET = SECRET;
  });
  afterEach(() => {
    if (before === undefined) delete process.env.PORTFOLIO_INGEST_SECRET;
    else process.env.PORTFOLIO_INGEST_SECRET = before;
  });

  it("401 without the right secret, and claims nothing", async () => {
    for (const auth of [undefined, "Bearer wrong", SECRET]) expect((await POST(req(auth))).status).toBe(401);
    delete process.env.PORTFOLIO_INGEST_SECRET;
    expect((await POST(req(`Bearer ${SECRET}`))).status).toBe(401);
    expect(claim).not.toHaveBeenCalled();
  });

  it("returns the pending answers", async () => {
    expect(await (await POST(req(`Bearer ${SECRET}`))).json()).toEqual({ ok: true, answers: pending });
  });
});
