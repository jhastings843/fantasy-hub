// Pulls every bracket in Jack's two CFP pools after lock (picks are hidden
// before 8 PM ET Dec 18) and writes data/contests/entries-cfp-2026.json,
// which /contests track mode reads. Picks can't change after lock, so this
// runs once; rerun only if ESPN adds late entries.
//
//   npx tsx --tsconfig scripts/tsconfig.json scripts/contests-snapshot.mts
//   npx tsx --tsconfig scripts/tsconfig.json scripts/contests-snapshot.mts --allow-hidden   (test before lock)
import { writeFileSync } from "node:fs";
import { GROUPS, JACK_ENTRY_IDS, JINGLES_ENTRY_ID, readGroupEntries, readPropositions } from "../src/lib/contests/espn-cfp";
import type { Snapshot } from "../src/lib/contests/track";

const OUT = "data/contests/entries-cfp-2026.json";
const allowHidden = process.argv.includes("--allow-hidden");
const map = await readPropositions();
const snap: Snapshot = { snapshotAt: new Date().toISOString(), jackEntryIds: JACK_ENTRY_IDS, jinglesEntryId: JINGLES_ENTRY_ID, pools: [] };
for (const id of ["jlcs", "tailgate"] as const) {
  const g = GROUPS[id];
  const { size, entries } = await readGroupEntries(g.id, map);
  const full = entries.filter((e) => Object.keys(e.picks).length === 11).length;
  const some = entries.filter((e) => Object.keys(e.picks).length > 0).length;
  console.log(`${g.name}: ${entries.length} of ${size} entries read, ${full} with all 11 picks, ${some - full} partial, ${entries.length - some} empty`);
  if (!allowHidden && some < entries.length * 0.8) throw new Error(`${g.name}: only ${some} of ${entries.length} entries show picks. Brackets probably haven't locked yet.`);
  snap.pools.push({ id, name: g.name, groupId: g.id, size, ...(id === "tailgate" ? { fee: [25, 40], second: 50 } : {}), entries });
}
writeFileSync(OUT, JSON.stringify(snap, null, 1) + "\n");
console.log(`Wrote ${OUT}`);
