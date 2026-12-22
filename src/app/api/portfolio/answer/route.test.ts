import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The answer buttons use the page's own lock and only accept a well-formed answer.

const save = vi.fn(async (a: unknown) => void a);
vi.mock("@/lib/portfolio/store", () => ({ saveAnswer: (a: unknown) => save(a) }));
let cookie: string | undefined;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined) }) }));
vi.mock("@/lib/auth/session", () => ({ SESSION_COOKIE: "hh_session", validToken: async (_s: string, t: string | undefined) => t === "good" }));

import { POST } from "./route";

const good = { key: "a:0123456789ab", kind: "action", symbol: "VOO", text: "Did you cancel the old $609.11 VOO limit order?", answer: "done" };
const req = (body: unknown) => new Request("http://localhost/api/portfolio/answer", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

describe("POST /api/portfolio/answer", () => {
  const before = process.env.HH_SESSION_SECRET;
  beforeEach(() => {
    save.mockClear();
    process.env.HH_SESSION_SECRET = "s";
    cookie = "good";
  });
  afterEach(() => {
    if (before === undefined) delete process.env.HH_SESSION_SECRET;
    else process.env.HH_SESSION_SECRET = before;
  });

  it("401 without an unlocked cookie, and saves nothing", async () => {
    for (const c of [undefined, "bad"]) {
      cookie = c;
      expect((await POST(req(good))).status).toBe(401);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("400 on a malformed answer", async () => {
    for (const b of ["not json", { ...good, answer: "maybe" }, { ...good, key: "x" }, { ...good, kind: "other" }, { ...good, text: "" }, { ...good, text: "x".repeat(201) }, { ...good, symbol: "TOOLONGSYMBOL" }]) {
      expect((await POST(req(b))).status).toBe(400);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a good answer with a timestamp", async () => {
    const res = await POST(req(good));
    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ ...good, at: expect.any(String) }));
  });

  it("accepts a cash-plan step key", async () => {
    const res = await POST(req({ key: "cash:Tranche 2: VOO 2 sh limit $644.94", kind: "cash", text: "Did this buy go through?", answer: "remind" }));
    expect(res.status).toBe(200);
  });
});
