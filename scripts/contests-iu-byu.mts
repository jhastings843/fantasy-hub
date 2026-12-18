// Run: npx tsx --tsconfig scripts/tsconfig.json scripts/contests-iu-byu.mts (about 30 s). One-off check, Dec 18 2026.
// IU/BYU deep dive: Jack's two real brackets, only the IU/BYU first-round pick varies.
import { CFP_2026_DATA } from "../src/lib/contests/data";
import { JLCS_CFP_2026 } from "../src/lib/contests/cfp";
import { prepareBracket, picksFromRecord, gameTeams, sampleGiven, pointTable, mulberry32 } from "../src/lib/contests/bracket";
import { simulateCashField, cashScores, meanDollars } from "../src/lib/contests/cash";
import { scoringInUse } from "../src/lib/contests/scoring";
import { eventPoints } from "../src/lib/contests/jlcs";

const B1 = { "R1-8v9": "252", "R1-5v12": "251", "R1-7v10": "2390", "R1-6v11": "2633", "QF-1": "61", "QF-4": "251", "QF-2": "2390", "QF-3": "87", "SF-1": "251", "SF-2": "87", F: "87" };
const B2 = { ...B1, "QF-4": "154", "SF-1": "61", "SF-2": "2390", F: "61" };
const flip = (b: Record<string, string>) => ({ ...b, "R1-8v9": "84" });

// Group champion picks (ESPN, 6:20 PM Dec 18), Jack's own brackets removed. Blend 80% group / 20% national so no team is at 0.
const TAIL = { "61": 8, "87": 3, "254": 2, "251": 1, "2390": 1 };
const JLCS = { "61": 76, "87": 12, "2390": 4, "254": 3, "84": 2, "2641": 1 };
function champBlend(g: Record<string, number>) {
  const nat = CFP_2026_DATA.public!.champion as Record<string, number>;
  const tot = Object.values(g).reduce((a, b) => a + b, 0);
  const out: Record<string, number> = {};
  for (const id of Object.keys(nat)) out[id] = 0.8 * ((g[id] ?? 0) / tot) + 0.2 * nat[id];
  return out;
}
function dataWith(pIU: number, shareIU: number, champ: Record<string, number>) {
  const d = structuredClone(CFP_2026_DATA);
  for (const m of d.matchups) if (new Set([m.a, m.b]).has("84") && new Set([m.a, m.b]).has("252")) m.pA = m.a === "84" ? pIU : 1 - pIU;
  d.public!.byGame!["R1-8v9"] = { "84": shareIU, "252": 1 - shareIU };
  d.public!.champion = champ;
  return d;
}
const scoring = scoringInUse(CFP_2026_DATA, JLCS_CFP_2026.scoring);

function tailgate(pIU: number, share: number) {
  const p = prepareBracket(JLCS_CFP_2026.bracket, dataWith(pIU, share, champBlend(TAIL)));
  const f = simulateCashField(p, scoring, { T: 200_000, nOpp: 17, seed: 7 });
  const s = (r: Record<string, string>) => cashScores(p, f, picksFromRecord(p, r).picks);
  const b1 = { BYU: s(B1), IU: s(flip(B1)) }, b2 = { BYU: s(B2), IU: s(flip(B2)) };
  const res: Record<string, number> = {};
  for (const k1 of ["BYU", "IU"] as const) for (const k2 of ["BYU", "IU"] as const) res[`${k1}/${k2}`] = meanDollars(f, [b1[k1], b2[k2]], 50, 425) - 40;
  return res;
}

function jlcs(pIU: number, share: number) {
  const p = prepareBracket(JLCS_CFP_2026.bracket, dataWith(pIU, share, champBlend(JLCS)));
  const N = 105, nOpp = N - 1, T = 20_000, rand = mulberry32(9);
  const pts = pointTable(p, scoring);
  const mine = { BYU: picksFromRecord(p, B1).picks, IU: picksFromRecord(p, flip(B1)).picks };
  // Jingles: one of the opponents, his IU pick forced, rest drawn like the field.
  const iu = p.teams.findIndex((t) => t.id === "84"), byu = p.teams.findIndex((t) => t.id === "252");
  const g89 = p.slots.indexOf("R1-8v9");
  const champCdf: number[] = []; let c = 0; for (let i = 0; i < p.n; i++) champCdf.push(c += p.pubGame[(p.G - 1) * p.n + i]);
  const drawChamp = () => { const x = rand() * c; return champCdf.findIndex((v) => x <= v); };
  const out = { BYU: { pts: 0, top1: 0, top10: 0 }, IU: { pts: 0, top1: 0, top10: 0 } };
  const o = new Uint8Array(p.G), buf = new Uint8Array(p.G), opp = new Float64Array(nOpp);
  for (let t = 0; t < T; t++) {
    for (let g = 0; g < p.G; g++) { const [a, b] = gameTeams(p, g, o, 0); o[g] = rand() < p.win[a * p.n + b] ? a : b; }
    const score = (x: ArrayLike<number>) => { let s = 0; for (let g = 0; g < p.G; g++) if (x[g] === o[g]) s += pts[g * p.n + x[g]]; return s; };
    let jing = 0;
    for (let k = 0; k < nOpp; k++) {
      sampleGiven(buf, 0, rand, p, drawChamp());
      if (k === 0 && (buf[g89] === byu)) buf[g89] = iu; // Jingles on IU (QF pick stays as drawn unless it was BYU)
      if (k === 0) for (let g = 0; g < p.G; g++) if (buf[g] === byu) buf[g] = iu;
      opp[k] = score(buf); if (k === 0) jing = opp[0];
    }
    for (const key of ["BYU", "IU"] as const) {
      const me = score(mine[key]); let above = 0, tie = 0;
      for (let k = 0; k < nOpp; k++) { if (opp[k] > me) above++; else if (opp[k] === me) tie++; }
      const place = 1 + above + Math.floor(rand() * (tie + 1));
      const beat = me > jing || (me === jing && rand() < 0.5);
      out[key].pts += eventPoints({ place, fieldSize: N, beatJingles: beat });
      if (place === 1) out[key].top1++; if (place <= 10) out[key].top10++;
    }
  }
  const f = (r: typeof out.BYU) => ({ pts: +(r.pts / T).toFixed(2), top1: +(100 * r.top1 / T).toFixed(2), top10: +(100 * r.top10 / T).toFixed(1) });
  return { BYU: f(out.BYU), IU: f(out.IU) };
}

const P = [0.49, 0.52, 0.55];
console.log("TAILGATE: net $ for Jack's pair (B1 pick / B2 pick), pot $425, 17 opponents");
for (const pIU of P) for (const sh of [0.65, 0.75, 0.85]) {
  const r = tailgate(pIU, sh);
  console.log(`pIU ${pIU} IUshare ${sh}: ` + Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(2)}`).join("  "));
}
console.log("\nJLCS: bracket 1, 105 entries incl Jingles on IU");
for (const pIU of P) for (const sh of [0.65, 0.8, 0.9]) {
  const r = jlcs(pIU, sh);
  console.log(`pIU ${pIU} IUshare ${sh}: BYU ${JSON.stringify(r.BYU)}  IU ${JSON.stringify(r.IU)}`);
}
