// Run the sharpen check now on every section with a builder here (Jack,
// 2026-12-06: "run on today's slices too"). The daily check runs inside each
// section's review (lib/learning/store.ts); this is the same check on demand.
//
//   npx tsx --tsconfig scripts/tsconfig.json --env-file=.env.local scripts/sharpen-now.mts            read-only report
//   ... scripts/sharpen-now.mts --seed-attd   store today's Anytime TD rule (edge 5+, +2000 or shorter, from Dec 6) as its kept cut
//   ... scripts/sharpen-now.mts --write       act on the results (trials, pushes) like the daily check
import { getRedis } from "../src/lib/redis/client";
import { expand, ATTD_GATE, FB_GATE, FTD_GATE, PROPS_GATE, type Candidate, type Gate } from "../src/lib/learning/engine";
import { loadSection } from "../src/lib/learning/store";
import { sharpen, type Cut } from "../src/lib/learning/sharpen";
import { poolOf, sharpenSection } from "../src/lib/learning/sharpen-run";
import { loadRecord, saveRecord } from "../src/lib/learning/refine";
import { attdCandidates, kotcCandidates, SECTIONS } from "../src/lib/models/sections";
import { fbCandidates, ourFtdCandidates, ourPropCandidates, OUR_SECTION } from "../src/lib/models/learn";
import { attdGraded, ftdGraded } from "../src/lib/models/nfl/ftd-store";
import { loadVenomPicks, loadVenomProps } from "../src/lib/models/nfl/venom";
import { allBoards, fbGraded, gradedList } from "../src/lib/models/nba/store";
import { getKotcNights } from "../src/lib/models/nba/kotc-store";
import { nflGradedList } from "../src/lib/models/nfl/store";
import { primeParams } from "../src/lib/models/params-store";

const WRITE = process.argv.includes("--write");
const SEED = process.argv.includes("--seed-attd");
if (!WRITE && !SEED) {
  const client = getRedis() as unknown as { [k: string]: unknown };
  for (const m of ["set", "hset", "hsetnx", "hdel", "del", "rpush", "lpush", "sadd", "srem", "expire", "incr", "zadd", "eval", "evalsha", "setnx", "mset"]) Object.defineProperty(client, m, { value: () => { throw new Error(`read-only: ${m}`); } });
}
await primeParams();
const now = new Date();
const NFL = 2026;
const NBA = 2026;

const sections: { id: string; season: number; gate: Gate; cands: () => Promise<Candidate[]> }[] = [
  { id: SECTIONS.nflAttd, season: NFL, gate: ATTD_GATE, cands: async () => attdCandidates(await attdGraded(NFL), await loadVenomPicks(NFL)) },
  { id: OUR_SECTION.nbaFirstBasket, season: NBA, gate: FB_GATE, cands: async () => fbCandidates(await fbGraded(NBA)) },
  { id: OUR_SECTION.nflFirstTd, season: NFL, gate: FTD_GATE, cands: async () => ourFtdCandidates(await ftdGraded(NFL)) },
  { id: OUR_SECTION.nflProps, season: NFL, gate: PROPS_GATE, cands: async () => ourPropCandidates(await nflGradedList(NFL), ["pass_yds", "rush_yds", "rec_yds", "rec"], await loadVenomProps(NFL)) },
  { id: OUR_SECTION.nbaProps, season: NBA, gate: PROPS_GATE, cands: async () => ourPropCandidates(await gradedList(NBA), ["pts", "reb", "ast", "threes"]) },
  { id: SECTIONS.nbaKotc, season: NBA, gate: PROPS_GATE, cands: async () => kotcCandidates(await getKotcNights(NBA), await allBoards(NBA), NBA) },
];

const u = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(1)}u`;

if (SEED) {
  // Today's rule, chosen by Jack from the two backtests, as the section's first stored cut. Evidence from the same code the daily check uses.
  const s = sections[0];
  const state = await loadSection(s.id, s.season);
  const cands = expand(state, await s.cands());
  const live = cands.find((c) => state.entries[c.id]?.status === "active")!;
  const cuts: Cut[] = [{ kind: "minEdge", v: 0.05 }, { kind: "maxPrice", v: 2000 }];
  const r = sharpen(poolOf(live), { current: cuts });
  const rec = await loadRecord(s.id);
  if (rec.active) throw new Error(`${s.id} already has a cut: ${rec.active.label}`);
  const at = now.toISOString();
  rec.active = {
    id: `${s.id}:${at}`,
    section: s.id,
    slice: live.id,
    cuts,
    label: r.current.label,
    status: "kept",
    from: "2026-12-06T05:00:00Z",
    startedAt: at,
    decidedAt: at,
    reason: `Jack chose it on Dec 6 from two backtests: ${r.current.label}, ${r.current.stats.bets} bets ${u(r.current.stats.units)} (halves ${u(r.current.stats.half1.units)}, ${u(r.current.stats.half2.units)}) against every bet the slice keeps, ${r.full.bets} bets ${u(r.full.units)} (halves ${u(r.full.half1.units)}, ${u(r.full.half2.units)}).`,
    evidence: { before: r.full, after: r.current.stats, beforeLabel: "every bet the slice keeps" },
    pushedAt: at,
  };
  await saveRecord(rec);
  console.log(`seeded ${s.id}: ${rec.active.reason}`);
}

for (const s of sections) {
  try {
    const state = await loadSection(s.id, s.season);
    const cands = expand(state, await s.cands());
    const rep = await sharpenSection({ section: s.id, gate: s.gate, state, cands, now, write: WRITE, notify: WRITE });
    if (!rep) {
      console.log(`\n== ${s.id}: no slice to check`);
      continue;
    }
    console.log(`\n== ${s.id}: ${rep.live ? "LIVE" : "collecting (report only)"} ${rep.slice} "${rep.sliceLabel}", ${rep.pool} graded bets, halves split ${rep.mid}`);
    if (rep.skipped) console.log(`   ${rep.skipped}`);
    if (rep.current) console.log(`   now:  ${rep.current.label}: ${rep.current.stats.bets} bets ${u(rep.current.stats.units)} (${u(rep.current.stats.half1.units)} / ${u(rep.current.stats.half2.units)}), ${rep.current.stats.perSlate}/slate max ${rep.current.stats.maxSlate}`);
    if (rep.full && rep.current?.label !== "every bet the slice keeps") console.log(`   full: ${rep.full.bets} bets ${u(rep.full.units)} (${u(rep.full.half1.units)} / ${u(rep.full.half2.units)})${rep.keep !== undefined ? `, cut in place still passes: ${rep.keep}` : ""}`);
    console.log(`   best: ${rep.best ? `${rep.best.label}: ${rep.best.stats.bets} bets ${u(rep.best.stats.units)} (${u(rep.best.stats.half1.units)} / ${u(rep.best.stats.half2.units)}), ${rep.best.stats.perSlate}/slate max ${rep.best.stats.maxSlate}` : "none passes"}`);
    for (const t of rep.top) console.log(`     ${t.pass ? "PASS" : t.live ? "    " : "lock"} ${t.label}: ${t.stats.bets} bets ${u(t.stats.units)} (${u(t.stats.half1.units)} / ${u(t.stats.half2.units)})`);
    console.log(`   did: ${rep.did}${WRITE ? "" : " (not written)"}`);
  } catch (e) {
    console.log(`\n== ${s.id}: failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
