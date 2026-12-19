// A section's refinement: the sharpen cut its live bets follow (Jack,
// 2026-12-06). Pure: refine.ts keeps it in Redis, sharpen-run.ts starts and
// ends it, and the staking path (lib/props/staked.ts) runs every staked bet
// through applyRefinements so Today, the pushes, the emails and the bets boxes
// all see the same list.
//
// Dated: a refinement covers bets kicking off from `from` (the next slate after
// it started) until `to` (the slate after Jack switched it back), so a bet that
// was already sent never changes.

import { applyCuts, describeCuts, type Cut, type SharpenBet, type SharpenResult, type Stats } from "./sharpen";
import type { SliceSharpen } from "./engine";

export interface Refinement {
  /** Unique per start: `${section}:${startedAt}`. */
  id: string;
  section: string;
  /** The live slice it narrows. */
  slice: string;
  cuts: Cut[];
  label: string;
  /** trial: running since the check found it, waiting for Jack. kept (history only): Jack kept it and it became part of the slice (engine Entry.sharpen). */
  status: "trial" | "kept";
  /** Bets kicking off at or after this are cut. */
  from: string;
  /** Set when it ended: bets from here on are the full slice again. */
  to?: string;
  startedAt: string;
  decidedAt?: string;
  /** Why it started, in a sentence with the numbers. */
  reason: string;
  /** Latest evaluation while this trial is running, frozen on Keep. */
  luck?: { season: number; trials: number; t: number };
  evidence: { before: Stats; after: Stats; beforeLabel: string };
}

/** A staked bet's fields a cut can judge. */
export interface RefinableBet {
  section: string;
  kickoff: string;
  game: string;
  price?: number;
  chance?: { p: number; price: number };
}

export const covers = (r: Pick<Refinement, "from" | "to">, kickoff: string) => kickoff >= r.from && (!r.to || kickoff < r.to);

/** Only the cuts that can run on live bets (top N a slate needs a daily lock and is never stored). */
export const liveCuts = (cuts: Cut[]) => cuts.filter((c) => c.kind !== "perSlate");

/**
 * Each section's bets through its refinement, if it has one that covers them.
 *
 *   applyRefinements(new Map([["nfl-attd-ours", { cuts: [{ kind: "maxPrice", v: 2000 }], from: "2026-12-06T05:00:00Z" }]]),
 *     [{ section: "nfl-attd-ours", kickoff: "2026-12-06T18:00:00Z", price: 4500 }]) -> []
 */
export function applyRefinements<T extends RefinableBet>(refs: Map<string, Pick<Refinement, "cuts" | "from" | "to">>, bets: T[]): T[] {
  if (!refs.size) return bets;
  const out: T[] = [];
  const bySection = new Map<string, T[]>();
  for (const b of bets) bySection.set(b.section, [...(bySection.get(b.section) ?? []), b]);
  for (const [section, xs] of bySection) {
    const r = refs.get(section);
    if (!r) {
      out.push(...xs);
      continue;
    }
    const inside = xs.filter((b) => covers(r, b.kickoff));
    const wrapped = inside.map((b): SharpenBet & { b: T } => ({ b, game: b.game, at: b.kickoff, net: 0, p: b.chance?.p, price: b.chance?.price ?? b.price }));
    const kept = new Set(applyCuts(liveCuts(r.cuts), wrapped).map((w) => w.b));
    out.push(...xs.filter((b) => !covers(r, b.kickoff) || kept.has(b)));
  }
  // Input order kept.
  const keep = new Set(out);
  return bets.filter((b) => keep.has(b));
}

/** The next slate's start: midnight Eastern after `now`, as ISO. */
export function nextSlate(now: Date): string {
  const day = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [y, m, d] = day.split("-").map(Number);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  // Midnight Eastern is 04:00 or 05:00 UTC: take whichever reads back as 00 in New York.
  for (const h of [4, 5]) {
    const t = new Date(`${tomorrow}T0${h}:00:00Z`);
    if (Number(t.toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" })) === 0) return t.toISOString();
  }
  return new Date(`${tomorrow}T05:00:00Z`).toISOString();
}

export const refinementLabel = (cuts: Cut[]) => describeCuts(liveCuts(cuts));

// ------------------------------------------------------------- decisions

const DAY_MS = 86_400_000;
/** A section's cut changes at most once a week, so each one gets measured. */
export const COOLDOWN_DAYS = 7;
/** A cut Jack switched back from isn't started again for this long. */
export const DECLINE_DAYS = 30;

export interface RecordLike {
  section: string;
  active?: Refinement & { pushedAt?: string };
  history: Refinement[];
  declined: { key: string; until: string }[];
  lastKeepCheck?: string;
  cutTrialsBySeason?: Record<number, number>;
  evaluatedCuts?: { season: number; keys: string[] };
}

export const cutsKey = (cuts: Cut[]) => JSON.stringify(liveCuts(cuts).map((c) => JSON.stringify(c, Object.keys(c).sort())).sort());

const u = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}u`;
const slates = (s: Stats) => `${s.perSlate.toFixed(1)} a slate (most ${s.maxSlate})`;

export interface Decision<R extends RecordLike> {
  rec: R;
  did: string;
  /** A push to send Jack, when something changed. */
  alert?: { title: string; message: string };
}

/**
 * What the daily check does with a result (Jack, 2026-12-06: bet the sharper
 * version at once, tap to keep it or switch back). Only a live slice in a
 * section that stakes gets a trial; anything else is report only.
 */
export function decide<R extends RecordLike>(x: {
  rec: R;
  result: SharpenResult;
  name: string;
  slice: string;
  live: boolean;
  staked: boolean;
  now: Date;
  /** When Jack last kept a cut into this slice (engine Entry.sharpen.keptAt): it counts toward the weekly limit. */
  bakedAt?: string;
}): Decision<R> {
  const { result, name, slice, live, staked, now } = x;
  const rec: R = { ...x.rec, history: [...x.rec.history], declined: x.rec.declined.filter((d) => d.until > now.toISOString()) };
  const iso = now.toISOString();
  // Count each menu option once per slice and underlying kept version.
  // The section record spans seasons, unlike the engine's state key.
  const season = seasonFor(rec.section, now);
  const keys = new Set(rec.evaluatedCuts?.season === season ? rec.evaluatedCuts.keys : []);
  const track = (cuts: Cut[]) => keys.add(JSON.stringify([slice, x.bakedAt, cuts]));
  for (const c of result.cuts) track(c.cuts);
  if (rec.active?.slice === slice && live && result.current.cuts.length) {
    track(result.current.cuts);
    rec.active = { ...rec.active, luck: { season, trials: keys.size, t: result.current.stats.t } };
  }
  rec.cutTrialsBySeason = { ...rec.cutTrialsBySeason, [season]: keys.size };
  rec.evaluatedCuts = { season, keys: [...keys] };
  const end = (why: string) => {
    const a = rec.active!;
    rec.history = [...rec.history, { ...a, to: a.from > nextSlate(now) ? a.from : nextSlate(now), reason: `${a.reason} Ended: ${why}` }];
    delete rec.active;
  };
  if (rec.active && (!live || rec.active.slice !== slice)) {
    end("the live slice changed");
    return { rec, did: "ended the cut: the live slice changed" };
  }
  if (!live || !staked) return { rec, did: live ? "report only: this section stakes no bets yet" : "report only: no slice live yet" };
  if (result.skipped) return { rec, did: `nothing: ${result.skipped}` };
  const since = [rec.active?.startedAt, x.bakedAt].filter((t): t is string => !!t).map(Date.parse);
  const cooling = since.some((t) => now.getTime() - t < COOLDOWN_DAYS * DAY_MS);
  const best = result.best;
  if (best && !cooling && !rec.declined.some((d) => d.key === cutsKey(best.cuts))) {
    const from = nextSlate(now);
    if (rec.active) rec.history = [...rec.history, { ...rec.active, to: from, reason: `${rec.active.reason} Ended: replaced by ${best.label}.` }];
    const before = result.current.stats;
    const after = best.stats;
    const reason = `${best.label}: ${after.bets} bets ${u(after.units)} (halves ${u(after.half1.units)}, ${u(after.half2.units)}) against ${result.current.label}: ${before.bets} bets ${u(before.units)} (halves ${u(before.half1.units)}, ${u(before.half2.units)}).`;
    rec.active = {
      id: `${rec.section}:${iso}`,
      section: rec.section,
      slice,
      cuts: liveCuts(best.cuts),
      label: best.label,
      status: "trial",
      from,
      startedAt: iso,
      reason,
      ...(keys.size ? { luck: { season, trials: keys.size, t: after.t } } : {}),
      evidence: { before, after, beforeLabel: result.current.label },
    };
    return {
      rec,
      did: `started a trial: ${best.label}`,
      alert: {
        title: `Sharper bets: ${name}`,
        message: `From the next slate it bets ${best.label}: ${slates(after)} instead of ${slates(before)}, ${u(after.units)} vs ${u(before.units)} so far, both halves up. Tap to keep it or switch back.`,
      },
    };
  }
  if (rec.active && result.keep === false && !cooling) {
    const a = rec.active;
    end(`it stopped beating the full slice (${u(result.current.stats.units)} vs ${u(result.full.units)}).`);
    rec.lastKeepCheck = iso;
    return {
      rec,
      did: `ended the cut: ${a.label} stopped beating the full slice`,
      alert: { title: `Back to the full slice: ${name}`, message: `${a.label} stopped beating every bet the slice keeps (${u(result.current.stats.units)} vs ${u(result.full.units)}). From the next slate it bets the full slice. Tap to see or restart it.` },
    };
  }
  if (rec.active && result.keep !== undefined) rec.lastKeepCheck = iso;
  const why = cooling ? `the last cut started under ${COOLDOWN_DAYS} days ago` : best ? "the best cut is one you switched back from" : "no cut beats what it bets now";
  return { rec, did: `no change: ${why}` };
}

/**
 * Jack keeps a trial: it becomes part of the slice (Jack, 2026-12-06: "that becomes the norm"). Returns the record
 * with the trial moved to history, and the slice's new cut: any cut it already had plus the trial's.
 */
export function keepIt<R extends RecordLike>(rec: R, id: string, now: Date, had?: SliceSharpen): { rec: R; cut: SliceSharpen } | null {
  const a = rec.active;
  if (a?.id !== id) return null;
  const iso = now.toISOString();
  const luck = a.luck?.season === seasonFor(rec.section, now) ? a.luck : undefined;
  const cuts = [...(had?.cuts ?? []), ...liveCuts(a.cuts)];
  const out = { ...rec, history: [...rec.history, { ...a, luck, status: "kept" as const, decidedAt: iso, reason: `${a.reason} Kept by Jack: now part of the slice.` }] };
  delete out.active;
  return { rec: out, cut: { cuts, label: describeCuts(cuts), from: had?.from ?? a.from, keptAt: iso, ...(luck ? { luck } : {}), before: had?.before ?? a.evidence.before, after: a.evidence.after } };
}

/** Jack switches a trial off (back to the slice as it was): from the next slate, and the cut isn't tried again for 30 days. */
export function switchBack<R extends RecordLike>(rec: R, id: string, now: Date): R {
  const a = rec.active;
  if (a?.id !== id) return rec;
  const to = a.from > nextSlate(now) ? a.from : nextSlate(now);
  const out = { ...rec, history: [...rec.history, { ...a, to, decidedAt: now.toISOString(), reason: `${a.reason} Ended: Jack switched back.` }], declined: [...rec.declined, { key: cutsKey(a.cuts), until: new Date(now.getTime() + DECLINE_DAYS * DAY_MS).toISOString() }] };
  delete out.active;
  return out;
}

/** Jack restarts the last trial that ended (undo of a switch back or of an automatic end), as a trial again. */
export function restart<R extends RecordLike>(rec: R, now: Date): R {
  const last = rec.history.at(-1);
  if (rec.active || !last) return rec;
  const iso = now.toISOString();
  return {
    ...rec,
    declined: rec.declined.filter((d) => d.key !== cutsKey(last.cuts)),
    active: { ...last, luck: undefined, id: `${rec.section}:${iso}`, status: "trial", from: nextSlate(now), startedAt: iso, reason: `${last.reason} Restarted by Jack.` },
  };
}

/** The section's season for a learner state key (NFL, NBA and CFB run Aug to Jul; college basketball Jul to Jun). */
export function seasonFor(section: string, now = new Date()): number {
  const y = now.getUTCFullYear();
  if (section === "cbb-model-ours") return now.getUTCMonth() >= 6 ? y : y - 1;
  return now.getUTCMonth() < 7 ? y - 1 : y;
}

/** Each section's kept cut from its live slice's state, as the staking path applies it. */
export function bakedCuts(states: { section: string; entries: { [id: string]: { status: string; sharpen?: SliceSharpen } } }[]): Map<string, { cuts: Cut[]; from: string }> {
  const out = new Map<string, { cuts: Cut[]; from: string }>();
  for (const s of states) {
    const live = Object.values(s.entries).find((e) => e.status === "active" && e.sharpen);
    if (live?.sharpen) out.set(s.section, { cuts: live.sharpen.cuts, from: live.sharpen.from });
  }
  return out;
}
