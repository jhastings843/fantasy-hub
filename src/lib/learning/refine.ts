import "server-only";
import { redis } from "@/lib/redis/client";
import type { CutResult, SharpenResult, Stats } from "./sharpen";
import type { Refinement } from "./refine-core";

// Redis side of sharpen (Jack, 2026-12-06). One record per section, kept across
// seasons:
//
//   sharpen:v1:{section}   SharpenRecord
//
// `active` is the cut the section's live bets follow now (refine-core.ts
// applyRefinements); `history` every one that ended; `report` the last check,
// for /sharpen and the Learning page; `declined` cuts Jack switched back from,
// which the check won't start again for 30 days.

/** Every section on the shared engine, in the order /sharpen lists them. */
export const SHARPEN_SECTIONS = [
  "nfl-attd-ours",
  "nba-firstbasket-ours",
  "nfl-firsttd-ours",
  "nfl-props-ours",
  "nba-props-ours",
  "nba-lotto-ours",
  "nba-kotc-ours",
  "nfl-firsttd",
  "nfl-props",
  "nba-props",
  "cbb-model-ours",
  "cfb-model-ours",
] as const;

export interface SectionReport {
  at: string;
  slice: string;
  sliceLabel: string;
  /** The slice is live (else this is the strongest one still collecting, report only). */
  live: boolean;
  /** The section stakes bets (CBB and CFB don't yet). */
  staked: boolean;
  skipped?: string;
  pool: number;
  mid: string;
  current?: { label: string; stats: Stats };
  full?: Stats;
  best?: Pick<CutResult, "cuts" | "label" | "stats">;
  /** The five best-earning cuts on the menu that leave enough bets, passing or not, for the page. */
  top: Pick<CutResult, "label" | "live" | "stats" | "pass">[];
  keep?: boolean;
  /** What the check did: started a trial, ended one, or nothing (and why). */
  did: string;
}

export interface SharpenRecord {
  section: string;
  active?: Refinement & { pushedAt?: string };
  history: Refinement[];
  report?: SectionReport;
  declined: { key: string; until: string }[];
  lastKeepCheck?: string;
}

const KEY = (section: string) => `sharpen:v1:${section}`;
const empty = (section: string): SharpenRecord => ({ section, history: [], declined: [] });

export async function loadRecord(section: string): Promise<SharpenRecord> {
  const r = await redis.get<SharpenRecord>(KEY(section));
  return r ? { ...empty(section), ...r } : empty(section);
}

export async function saveRecord(r: SharpenRecord): Promise<void> {
  await redis.set(KEY(r.section), r);
  cache = null;
}

export async function loadRecords(): Promise<SharpenRecord[]> {
  const vals = await redis.mget<(SharpenRecord | null)[]>(...SHARPEN_SECTIONS.map(KEY));
  return SHARPEN_SECTIONS.map((s, i) => (vals[i] ? { ...empty(s), ...vals[i]! } : empty(s)));
}

// Read on every staked-bets build (Today, pushes, bets boxes): one Redis read a minute per instance at most.
let cache: { at: number; refs: Map<string, Refinement> } | null = null;
const TTL_MS = 60_000;

/** Each section's refinement in force, by section. */
export async function loadRefinements(now = Date.now()): Promise<Map<string, Refinement>> {
  if (cache && now - cache.at < TTL_MS) return cache.refs;
  const recs = await loadRecords();
  const refs = new Map(recs.flatMap((r) => (r.active ? [[r.section, r.active] as const] : [])));
  cache = { at: now, refs };
  return refs;
}

export const toReport = (r: SharpenResult, x: Pick<SectionReport, "at" | "slice" | "sliceLabel" | "live" | "staked" | "did">): SectionReport => ({
  ...x,
  ...(r.skipped ? { skipped: r.skipped } : {}),
  pool: r.pool,
  mid: r.mid,
  ...(r.skipped ? {} : { current: { label: r.current.label, stats: r.current.stats }, full: r.full }),
  ...(r.best ? { best: { cuts: r.best.cuts, label: r.best.label, stats: r.best.stats } } : {}),
  top: r.cuts
    .filter((c) => c.stats.bets >= 20)
    .sort((a, b) => b.stats.units - a.stats.units)
    .slice(0, 5)
    .map((c) => ({ label: c.label, live: c.live, stats: c.stats, pass: c.pass })),
  ...(r.keep !== undefined ? { keep: r.keep } : {}),
});
