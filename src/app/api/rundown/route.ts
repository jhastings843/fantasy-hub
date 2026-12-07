import { assembleRundown, isDate, sharpenLine, yesterdayEt } from "@/lib/rundown/assemble";
import { loadRecords } from "@/lib/learning/refine";
import { sectionName } from "@/lib/notify/golive";
import { loadRundownInputs } from "@/lib/rundown/store";
import { getPump, pumpNeedsYou } from "@/lib/money/pump";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/rundown?date=YYYY-MM-DD: one night's results across every market,
// read-only, for command-center's daily email. `date` is the Eastern day the
// games settled; it defaults to yesterday in America/New_York. Its own bearer
// token (RUNDOWN_READ_TOKEN), so the email can't reach the cron routes.
// A reader that fails is skipped and named in the X-Rundown-Problems header.

const authed = (r: Request) => !!process.env.RUNDOWN_READ_TOKEN && r.headers.get("authorization") === `Bearer ${process.env.RUNDOWN_READ_TOKEN}`;

export async function GET(request: Request) {
  if (!process.env.RUNDOWN_READ_TOKEN) return Response.json({ ok: false, error: "RUNDOWN_READ_TOKEN is not set" }, { status: 503 });
  if (!authed(request)) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  const date = new URL(request.url).searchParams.get("date") ?? yesterdayEt(now);
  if (!isDate(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
  const { sources, events, problems } = await loadRundownInputs(date);
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://fantasy-hub-tan.vercel.app";
  const body = assembleRundown({ date, now, baseUrl, sources, events });
  // Sharpen trials waiting for Jack, listed every morning until he keeps one or switches back.
  try {
    const waiting = (await loadRecords()).filter((r) => r.active?.status === "trial");
    if (waiting.length)
      body.sharpen = waiting.map((r) => ({ text: sharpenLine({ name: sectionName(r.section), label: r.active!.label, before: r.active!.evidence.before, after: r.active!.evidence.after }), href: `${baseUrl}/sharpen#${r.section}` }));
  } catch (e) {
    problems.push(`sharpen: ${e instanceof Error ? e.message : String(e)}`);
  }
  // Pump Desk problems it could not fix itself (paper memecoin desk on Railway).
  try {
    const pump = pumpNeedsYou(await getPump(), now.getTime());
    if (pump.length) body.sharpen = [...(body.sharpen ?? []), ...pump];
  } catch (e) {
    problems.push(`pump: ${e instanceof Error ? e.message : String(e)}`);
  }
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (problems.length) headers["x-rundown-problems"] = problems.join(" | ").replace(/[^\x20-\x7e]/g, "").slice(0, 1000);
  return Response.json(body, { headers });
}
