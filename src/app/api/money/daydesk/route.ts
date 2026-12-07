import { createHash, timingSafeEqual } from "node:crypto";
import { saveDayDesk } from "@/lib/money/daydesk";
import { isDayDeskSummary } from "@/lib/money/daydesk-shape";

export const dynamic = "force-dynamic";

const MAX_BYTES = 32 * 1024;
const digest = (s: string) => createHash("sha256").update(s).digest();

// POST /api/money/daydesk: Day Desk (Railway) posts its summary every 5 minutes.
// Its own secret, DAYDESK_INGEST_SECRET, separate from the other ingest keys.
export async function POST(request: Request) {
  const secret = process.env.DAYDESK_INGEST_SECRET;
  const sent = request.headers.get("authorization") ?? "";
  // Digests are equal length, so the compare is constant time whatever was sent.
  if (!secret || !timingSafeEqual(digest(sent), digest(`Bearer ${secret}`))) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const text = await request.text().catch(() => "");
  if (Buffer.byteLength(text) > MAX_BYTES) return Response.json({ ok: false, error: "Body too large" }, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!isDayDeskSummary(body)) return Response.json({ ok: false, error: "Not a version 1 Day Desk summary" }, { status: 400 });
  await saveDayDesk(body);
  return Response.json({ ok: true, at: body.at });
}
