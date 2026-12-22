import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { canSeePortfolio } from "@/lib/portfolio/lock";
import { saveAnswer } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";

// POST /api/portfolio/answer: the "Yes, done" / "Not yet, remind me" buttons on
// the advisor's questions and on cash-plan steps. Same lock as the page (signed
// hh_session cookie, fails closed). Stores the answer for Jack's Mac to claim.
const KEY = /^(a:[0-9a-f]{12}|cash:[^\n]{1,200})$/;

export async function POST(request: Request) {
  const open = await canSeePortfolio({
    secret: process.env.HH_SESSION_SECRET,
    token: (await cookies()).get(SESSION_COOKIE)?.value,
    nodeEnv: process.env.NODE_ENV,
  });
  if (!open) return Response.json({ ok: false, error: "This device isn't unlocked." }, { status: 401 });
  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  const { key, kind, symbol, text, answer } = b ?? {};
  if (
    typeof key !== "string" || !KEY.test(key) ||
    (kind !== "action" && kind !== "cash") ||
    (answer !== "done" && answer !== "remind") ||
    typeof text !== "string" || !text.trim() || text.length > 200 ||
    (symbol !== undefined && (typeof symbol !== "string" || symbol.length > 12))
  ) {
    return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  const at = new Date().toISOString();
  await saveAnswer({ key, kind, text: text.trim(), answer, at, ...(symbol ? { symbol } : {}) });
  return Response.json({ ok: true, at });
}
