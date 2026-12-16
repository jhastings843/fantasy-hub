// Builds data/contests/tailgate-2026.json: the cash-pool read for Jack's $25
// "Still Never Lost a Tailgate" CFP pool (src/lib/contests/tailgate.ts, cash.ts),
// from the same CFP data as JLCS Event #1. Takes about 10 s. Rerun after
// scripts/contests-cfp.mts refreshes data/contests/cfp-2026.json (the page
// flags the tailgate numbers as stale until you do).
//
//   npx tsx --tsconfig scripts/tsconfig.json scripts/contests-tailgate.mts
import { writeFileSync } from "node:fs";
import { netVsA, optionNet } from "../src/lib/contests/cash";
import { CFP_2026_DATA } from "../src/lib/contests/data";
import { runTailgate, TAILGATE_RUN, type TailgateFile } from "../src/lib/contests/tailgate";

const OUT = "data/contests/tailgate-2026.json";
const t0 = performance.now();
const run = runTailgate(CFP_2026_DATA, { ...TAILGATE_RUN });
const file: TailgateFile = { ...run, dataFetchedAt: CFP_2026_DATA.fetchedAt, builtAt: new Date().toISOString(), seed: TAILGATE_RUN.seed };
writeFileSync(OUT, JSON.stringify(file, null, 1) + "\n");

const usd = (x: number) => (x < 0 ? "-$" : "$") + Math.abs(x).toFixed(2);
const pct = (x: number) => (x * 100).toFixed(1) + "%";
console.log(`Wrote ${OUT} in ${Math.round(performance.now() - t0)} ms (${run.sims.search} search sims, ${run.sims.report} report sims, ${run.searched} brackets searched)`);
for (const sc of run.scenarios) {
  console.log(`\n${sc.label}, pot $${sc.pot} (estimate)`);
  const named: [string, (typeof sc)["best"]][] = [
    ["best single", sc.best],
    ["partner", sc.partner],
    ["current", sc.current],
    ["jlcs", sc.jlcs],
    ["free pair 1", sc.freePair[0]],
    ["free pair 2", sc.freePair[1]],
  ];
  for (const [k, b] of named) console.log(`  ${k.padEnd(12)} ${b.rows.map((r) => `${r.slot} ${r.teamAbbr}`).join(", ")}`);
  const A = sc.options.find((o) => o.id === "A")!;
  for (const o of sc.options) {
    const n = optionNet(o, sc.pot);
    const d = netVsA(o, A, sc.pot);
    console.log(
      `  ${o.id.padEnd(8)} won ${usd(n.ev)}  net ${usd(n.net)} (SE ${n.se.toFixed(2)})  1st alone ${pct(o.pSole1)}  1st shared ${pct(o.pShare1)}  2nd ${pct(o.pSecond)}${d ? `  vs A ${usd(d.mean)} (SE ${d.se.toFixed(2)})` : ""}`,
    );
  }
}
