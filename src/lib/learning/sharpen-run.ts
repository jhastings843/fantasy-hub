import "server-only";
import { evidence, type Candidate, type Gate, type SectionState } from "./engine";
import { sharpen, type Cut, type SharpenBet } from "./sharpen";
import { decide } from "./refine-core";
import { loadRecord, saveRecord, toReport, type SectionReport } from "./refine";
import { sectionName } from "@/lib/notify/golive";
import { push } from "@/lib/notify/pushover";
import { FB_DAILY } from "@/lib/props/fb-daily";

// The daily sharpen check for one section (Jack, 2026-12-06), run by
// lib/learning/store.ts reviewIfDue right after each section's once-a-slate
// review, so every section on the shared engine gets it with no job of its
// own. A live slice in a section that stakes gets a trial cut at once (and a
// push); anything else is checked and reported on /sharpen only.

/** Sections with no staking path yet: report only. */
const UNSTAKED = new Set(["cbb-model-ours", "cfb-model-ours"]);

/** A section's own fixed rule, applied on top of every cut (First Basket: one per game, top 2 a day; lib/props/fb-daily.ts). */
const BASE: { [section: string]: Cut[] } = {
  "nba-firstbasket-ours": [
    { kind: "perGame", by: "p" },
    { kind: "perSlate", n: FB_DAILY, by: "p" },
  ],
};

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "https://fantasy-hub-tan.vercel.app";

/** The slice to check: the live one, else the collecting one with the strongest evidence. */
function pickSlice(gate: Gate, state: SectionState, cands: Candidate[]): { c: Candidate; live: boolean } | null {
  const byId = new Map(cands.map((c) => [c.id, c]));
  const live = Object.values(state.entries).find((e) => e.status === "active" && byId.has(e.id));
  if (live) return { c: byId.get(live.id)!, live: true };
  const collecting = Object.values(state.entries)
    .filter((e) => e.status === "collecting" && byId.has(e.id))
    .map((e) => ({ e, x: evidence(gate, byId.get(e.id)!, e.registeredAt, e.parent ? byId.get(e.parent) : undefined) }))
    .filter(({ x }) => x.bets > 0)
    .sort((a, b) => b.x.t - a.x.t);
  return collecting[0] ? { c: byId.get(collecting[0].e.id)!, live: false } : null;
}

export const poolOf = (c: Candidate): SharpenBet[] =>
  c.bets.filter((b) => !b.carried).map((b) => ({ game: b.game, at: b.at, net: b.net, ...(b.p !== undefined ? { p: b.p } : {}), ...(b.price !== undefined ? { price: b.price } : {}) }));

/**
 * Check one section and act on it. `write: false` only computes (scripts, dry
 * runs); `notify: false` saves without pushing.
 */
export async function sharpenSection(x: { section: string; gate: Gate; state: SectionState; cands: Candidate[]; now: Date; write?: boolean; notify?: boolean }): Promise<SectionReport | null> {
  const { section, gate, state, cands, now } = x;
  const picked = pickSlice(gate, state, cands);
  const rec = await loadRecord(section);
  if (!picked) return null;
  const { c, live } = picked;
  const staked = !UNSTAKED.has(section);
  // A kept cut is already in the slice's bets (expand); only a trial sits on top of them.
  const current = live && rec.active?.slice === c.id ? rec.active.cuts : [];
  const result = sharpen(poolOf(c), { current, base: BASE[section] });
  const d = decide({ rec, result, name: sectionName(section), slice: c.id, live, staked, now, bakedAt: state.entries[c.id]?.sharpen?.keptAt });
  const report = toReport(result, { at: now.toISOString(), slice: c.id, sliceLabel: c.label, live, staked, did: d.did });
  if (x.write === false) return report;
  const out = { ...d.rec, report };
  if (d.alert && x.notify !== false && out.active && !out.active.pushedAt) {
    const sent = await push({ title: d.alert.title, message: d.alert.message, url: `${appUrl()}/sharpen#${section}`, urlTitle: "Keep or switch back" });
    if (sent.pushed) out.active = { ...out.active, pushedAt: now.toISOString() };
  } else if (d.alert && x.notify !== false && !out.active) {
    await push({ title: d.alert.title, message: d.alert.message, url: `${appUrl()}/sharpen#${section}`, urlTitle: "See it" });
  }
  await saveRecord(out);
  return report;
}

/** For reviewIfDue: never throws, never holds up the review. */
export async function sharpenAfterReview(section: string, gate: Gate, state: SectionState, cands: Candidate[], now: Date): Promise<void> {
  try {
    await sharpenSection({ section, gate, state, cands, now });
  } catch (e) {
    console.error(`sharpen ${section}: failed`, e);
  }
}
