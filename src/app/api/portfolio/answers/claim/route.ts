import { sameString } from "@/lib/auth/session";
import { claimAnswers } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";

// POST /api/portfolio/answers/claim: Jack's Mac collects the Yes / Remind me
// taps once a minute (stocks repo, scripts/refresh_poll.py). Same secret as the
// ingest route; returns every pending answer and clears them. Fails closed.
export async function POST(request: Request) {
  const secret = process.env.PORTFOLIO_INGEST_SECRET;
  if (!secret || !sameString(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  return Response.json({ ok: true, answers: await claimAnswers() });
}
