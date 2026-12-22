import { readBowlResults, scoreBowlPool, yesterdayEt } from "@/lib/contests/bowl-pool";

export const dynamic = "force-dynamic";

// GET /api/bowl-pool: our bowl pool entry graded live from ESPN. Read-only and
// open (no secret), because Grok Bot fetches it every morning and texts Jack
// the `message`. It holds only our picks and public scores.
//
//   /api/bowl-pool                    yesterday (Eastern), JSON
//   /api/bowl-pool?format=text        just the message, plain text
//   /api/bowl-pool?day=2026-12-22     a given day as "yesterday", for checks
//
// `send` is false on a day with no games, so the routine can stay quiet.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const asked = url.searchParams.get("day");
  const day = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : yesterdayEt();
  try {
    const report = scoreBowlPool(await readBowlResults(), { day });
    if (url.searchParams.get("format") === "text") {
      return new Response(report.send ? report.message : `SKIP\n${report.message}`, {
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return Response.json(report, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "ESPN read failed" }, { status: 502 });
  }
}
