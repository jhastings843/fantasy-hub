import { createHash, timingSafeEqual } from "node:crypto";
import { isPumpSummary, savePump } from "@/lib/money/pump";

export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;
const digest = (s: string) => createHash("sha256").update(s).digest();

// POST /api/money/pump: Pump Desk (Railway) posts its summary every 5 minutes.
// Its own secret, PUMP_INGEST_SECRET, separate from the other ingest keys.
export async function POST(request: Request) {
  const secret = process.env.PUMP_INGEST_SECRET;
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
  if (!isPumpSummary(body)) return Response.json({ ok: false, error: "Not a version 1 Pump Desk summary" }, { status: 400 });
  await savePump(body);
  return Response.json({ ok: true, at: body.at });
}
