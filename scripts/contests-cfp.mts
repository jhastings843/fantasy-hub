// Builds data/contests/cfp-2026.json (ContestData for JLCS Event #1, the ESPN CFP
// Bracket Challenge) from free sources, plus a capped Odds API read.
//
//   npx tsx --tsconfig scripts/tsconfig.json scripts/contests-cfp.mts   (tsx is not a project dependency; same as the other scripts)
//   refresh everything, reuse cached Odds API reads
//   ... --odds     also spend Odds API credits (max 4) for fresh reads
//
// Sources: ESPN gambit challenge API (field, seeds, public shares, scoring,
// tiebreaker, ESPN moneylines), ESPN scoreboard (kickoffs, DraftKings spread
// and total), our CFB model (src/lib/models/cfb) rebuilt from ESPN finals with
// no Redis, The Odds API (book consensus + title futures, 4 credits max).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CfbModel, phi, type CfbParams, type CfbResult } from "../src/lib/models/cfb/model";
import PARAMS from "../src/lib/models/cfb/params.json";
import { MONTHLY_STOP } from "../src/lib/models/nfl/odds-api";
import { JLCS_CFP_2026 } from "../src/lib/contests/cfp";
import { optimizeContest } from "../src/lib/contests/optimize";
import { tiebreakFromGames } from "../src/lib/contests/scoring";
import type { ContestData, ContestGameData, ContestTeam, MatchupProb, SourceNote } from "../src/lib/contests/types";

const P = PARAMS as CfbParams;
const OUT = "data/contests/cfp-2026.json";
const RAW = "data/contests/raw";
const CHALLENGE = "college-football-playoff-challenge-2026";
const GAMBIT = `https://gambit-api.fantasy.espn.com/apis/v1/challenges/${CHALLENGE}`;
const SITE = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard";
const CREDIT_BUDGET = 4;
const SEASON = 2026;
const now = new Date();
const fetchedAt = now.toISOString();
const wantOdds = process.argv.includes("--odds");
mkdirSync(RAW, { recursive: true });

/* Blend weights (documented in the JSON notes). */
const W_MARKET = 0.8; // first-round win chance: market share
const W_ML = 0.5; // inside the market: moneyline no-vig share (rest: spread-implied)
const W_RATING_MODEL = 0.0; // ratings: our model share (rest: calibrated to title futures). Was 0.65; set to 0 on 2026-12-16 (Jack): futures price Wake Forest losing its head coach (Dickert to Michigan), our model cannot see it.
const FUT_STEP = 4; // points per unit of ln(futures / engine) in the calibration loop
const RATING_CAP = 15; // max points the futures can move a rating (was 6, which held Wake near our model)

const sources: SourceNote[] = [];
const notes: string[] = [];
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const r1 = (x: number) => Math.round(x * 10) / 10;
const r4 = (x: number) => Math.round(x * 10000) / 10000;

async function getJson<T = any>(url: string, label: string, note = true): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${label}: ${res.status} for ${url}`);
  const json = (await res.json()) as T;
  if (note) sources.push({ label, url, fetchedAt: new Date().toISOString() });
  return json;
}

/* ------------------------------------------------------------ 1. ESPN challenge */

const periods: any[] = [];
for (const p of [1, 2, 3, 4]) periods.push(await getJson(`${GAMBIT}?scoringPeriodId=${p}`, `ESPN gambit challenge API, scoring period ${p}`));
writeFileSync(`${RAW}/espn-gambit-${CHALLENGE}.json`, JSON.stringify({ fetchedAt, periods }, null, 1));
const props: any[] = periods.flatMap((d) => d.propositions as any[]);
const mapOf = (o: any) => Object.fromEntries((o.mappings ?? []).map((m: any) => [m.type, m.value])) as Record<string, string>;

// Teams: every outcome across the four periods, keyed by ESPN team id.
interface RawTeam { id: string; name: string; abbr: string; seed: number; logo?: string; record?: string; ml?: number }
const teamsRaw = new Map<string, RawTeam>();
for (const p of props)
  for (const o of p.possibleOutcomes as any[]) {
    const m = mapOf(o);
    const id = m.COMPETITOR_ID;
    if (!id || teamsRaw.has(id)) continue;
    teamsRaw.set(id, { id, name: o.name, abbr: o.abbrev, seed: Number(o.regionSeed), logo: m.IMAGE_PRIMARY, record: o.additionalInfo });
  }
if (teamsRaw.size !== 12) throw new Error(`expected 12 teams, found ${teamsRaw.size}`);
const bySeed = new Map([...teamsRaw.values()].map((t) => [t.seed, t]));
for (let s = 1; s <= 12; s++) if (!bySeed.has(s)) throw new Error(`seed ${s} missing`);
const id = (seed: number) => bySeed.get(seed)!.id;

// ESPN's own moneylines (BETTING_LINE) on the first-round outcomes.
for (const p of props.filter((q) => q.scoringPeriodId === 1 && !q.bye))
  for (const o of p.possibleOutcomes) {
    const ml = Number(mapOf(o).BETTING_LINE);
    if (Number.isFinite(ml)) teamsRaw.get(mapOf(o).COMPETITOR_ID)!.ml = ml;
  }

// Slot for each proposition.
const R1_PAIR: Record<string, string> = { "5,12": "R1-5v12", "6,11": "R1-6v11", "7,10": "R1-7v10", "8,9": "R1-8v9" };
const QF_BYE: Record<number, string> = { 1: "QF-1", 4: "QF-4", 2: "QF-2", 3: "QF-3" };
function slotOf(p: any): string | null {
  const seeds = (p.possibleOutcomes as any[]).map((o) => Number(o.regionSeed));
  if (p.scoringPeriodId === 1) return p.bye ? null : R1_PAIR[[...seeds].sort((a, b) => a - b).join(",")];
  if (p.scoringPeriodId === 2) {
    const bye = seeds.find((s) => s <= 4)!;
    return QF_BYE[bye];
  }
  if (p.scoringPeriodId === 3) return seeds.includes(1) ? "SF-1" : "SF-2";
  return "F";
}
const byGame: Record<string, Record<string, number>> = {};
const rawCounts: Record<string, Record<string, number>> = {};
const gameDate: Record<string, string> = {};
const gameEspnDate: Record<string, number> = {};
for (const p of props) {
  const slot = slotOf(p);
  if (!slot) continue;
  byGame[slot] = {};
  rawCounts[slot] = {};
  gameEspnDate[slot] = p.date;
  for (const o of p.possibleOutcomes as any[]) {
    const tid = mapOf(o).COMPETITOR_ID;
    const cc = o.choiceCounters?.find((c: any) => c.scoringFormatId === 5) ?? o.choiceCounters?.[0];
    byGame[slot][tid] = r4(cc?.percentage ?? 0);
    rawCounts[slot][tid] = cc?.count ?? 0;
  }
}
for (const g of JLCS_CFP_2026.bracket.games) if (!byGame[g.slot]) throw new Error(`no public shares for ${g.slot}`);
const champion = { ...byGame.F };
const champSum = Object.values(champion).reduce((a, b) => a + b, 0);
const entries = Object.values(rawCounts.F).reduce((a, b) => a + b, 0);

// Scoring and tiebreaker straight from the challenge config.
const ch = periods[0];
const ppp: Record<string, number> = ch.defaultGroupSettings.scoringSettings.propPointsByPeriod;
const perRound = [1, 2, 3, 4].map((k) => ppp[String(k)]);
const tbq = ch.tiebreakQuestions?.[0]?.question as string | undefined;
const scoring = perRound.every((x) => typeof x === "number")
  ? {
      id: "espn-cfp-2026",
      label: `ESPN CFP Bracket Challenge: ${perRound.join(", ")} points per correct pick (first round, quarterfinals, semifinals, title)`,
      perRound,
      verified: true,
      source: `${GAMBIT} defaultGroupSettings.scoringSettings.propPointsByPeriod (scoringFormatId 5, the config ESPN scores with; custom group point edits are disabled: allowCustomPointsByPeriod=false). Not read off a prose rules page.`,
    }
  : null;
if (tbq) notes.push(`ESPN tiebreaker question (verbatim): "${tbq}" ESPN's API does not state whether closest-over-or-under or closest-without-going-over decides it; contests config assumes "closest", unconfirmed.`);
notes.push(
  `Public shares: ESPN gambit choiceCounters, ${fetchedAt}. ${entries.toLocaleString("en-US")} brackets (sum of title-pick counts). byGame[slot][team] = share of brackets picking that team to win that game; champion = byGame.F. Champion shares sum ${champSum.toFixed(4)}. Raw counts in ${RAW}/espn-gambit-${CHALLENGE}.json.`,
);
notes.push(`ESPN allows ${ch.maxOverallEntriesPerMember} brackets per account; challenge has ${ch.scoringStatus?.groupCount ?? "?"} groups.`);

// ESPN's own matchup win probabilities (public smartdata file), a free third opinion.
let smart: Record<string, Record<string, { winProb: number }>> | null = null;
try {
  const url = ch.settings.smartData.url as string;
  const sd = await getJson<any>(url, "ESPN smartdata matchup win probabilities");
  smart = sd.matchups;
  writeFileSync(`${RAW}/espn-smartdata.json`, JSON.stringify({ fetchedAt, ...sd }, null, 1));
} catch (e) {
  notes.push(`ESPN smartdata unavailable: ${(e as Error).message}`);
}

/* ------------------------------------------------------------ 2. scoreboard */

interface Sb { id: string; date: string; home: string; away: string; label: string; neutral: boolean; total: number | null; spreadHome: number | null; mlHome: number | null; mlAway: number | null; loc: Record<string, string>; venue: string }
const sbGames: Sb[] = [];
const locOf: Record<string, string> = {};
for (const dt of ["20261218", "20261219", "20261230", "20270101", "20270114", "20270115", "20270125"]) {
  const d = await getJson<any>(`${SITE}?dates=${dt}&groups=80&limit=100`, `ESPN college football scoreboard ${dt}`, dt === "20261218" || dt === "20261219");
  for (const e of d.events ?? []) {
    const c = e.competitions[0];
    const head = (c.notes?.[0]?.headline as string) ?? "";
    if (!/College Football Playoff/.test(head)) continue;
    const h = c.competitors.find((x: any) => x.homeAway === "home");
    const a = c.competitors.find((x: any) => x.homeAway === "away");
    for (const x of [h, a]) if (x.team.id !== "-2" && /^\d+$/.test(x.team.id)) locOf[x.team.id] = x.team.location;
    const o = c.odds?.[0];
    sbGames.push({
      id: e.id,
      date: e.date,
      home: h.team.id,
      away: a.team.id,
      label: head.replace(/^College Football Playoff (First Round Game|Quarterfinal|Semifinal|National Championship)( (at|Presented by) (the )?)?/, "").replace(/ Presented by .*/, "") || head,
      neutral: !!c.neutralSite,
      total: num(o?.overUnder),
      spreadHome: o ? (o.homeTeamOdds?.favorite ? -Math.abs(o.spread) : Math.abs(o.spread)) : null,
      mlHome: num(Number(o?.moneyline?.home?.close?.odds?.replace?.("+", "") ?? NaN)),
      mlAway: num(Number(o?.moneyline?.away?.close?.odds?.replace?.("+", "") ?? NaN)),
      loc: {},
      venue: c.venue?.fullName ?? "",
    });
  }
}
const slotEvent: Record<string, Sb> = {};
for (const s of sbGames) {
  const seedsHere = [s.home, s.away].map((t) => teamsRaw.get(t)?.seed).filter((x): x is number => !!x);
  if (/First Round/i.test(s.label) || seedsHere.length === 2) {
    const slot = R1_PAIR[[...seedsHere].sort((a, b) => a - b).join(",")];
    if (slot) slotEvent[slot] = s;
  }
}
// Later rounds: match by the espn kickoff in the challenge to the scoreboard event.
for (const slot of ["QF-1", "QF-2", "QF-3", "QF-4", "SF-1", "SF-2", "F"]) {
  const t = gameEspnDate[slot];
  const m = sbGames.find((s) => Math.abs(Date.parse(s.date) - t) < 3600_000 && !Object.values(slotEvent).includes(s));
  if (m) slotEvent[slot] = m;
}
for (const g of JLCS_CFP_2026.bracket.games) if (!slotEvent[g.slot]) throw new Error(`no ESPN scoreboard event for ${g.slot}`);
const firstKick = Math.min(...Object.values(slotEvent).map((s) => Date.parse(s.date)));
const locksAt = new Date(firstKick).toISOString();

/* ------------------------------------------------------------ 3. our CFB model */

async function week(season: number, type: number, w: number): Promise<CfbResult[]> {
  let d: any;
  try {
    d = await getJson<any>(`${SITE}?week=${w}&seasontype=${type}&dates=${season}&groups=80&limit=400`, "", false);
  } catch {
    return [];
  }
  const out: CfbResult[] = [];
  for (const e of d.events ?? []) {
    const c = e.competitions?.[0];
    const h = c?.competitors?.find((x: any) => x.homeAway === "home");
    const a = c?.competitors?.find((x: any) => x.homeAway === "away");
    if (!c || !h || !a || !e.status?.type?.completed) continue;
    const hs = Number(h.score), as = Number(a.score);
    if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
    out.push({ id: e.id, season, date: String(e.date).slice(0, 10), home: teamKeyOf(h.team.location), away: teamKeyOf(a.team.location), homeScore: hs, awayScore: as, neutral: !!c.neutralSite });
  }
  return out;
}
const { teamKey } = await import("../src/lib/picks/parse");
function teamKeyOf(loc: string) { return teamKey("cfb", loc ?? ""); }
const slots: [number, number, number][] = [
  ...Array.from({ length: 16 }, (_, i): [number, number, number] => [SEASON - 1, 2, i + 1]),
  ...[1, 2, 3, 4, 5].map((w): [number, number, number] => [SEASON - 1, 3, w]),
  ...Array.from({ length: 16 }, (_, i): [number, number, number] => [SEASON, 2, i + 1]),
];
const finals: CfbResult[] = [];
for (let i = 0; i < slots.length; i += 6) for (const g of await Promise.all(slots.slice(i, i + 6).map(([s, t, w]) => week(s, t, w)))) finals.push(...g);
const seen = new Set<string>();
const uniq = finals.filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)));
sources.push({ label: `ESPN FBS finals ${SEASON - 1}-${SEASON} feeding our CFB model (${uniq.length} games)`, url: SITE, fetchedAt: new Date().toISOString() });
const model = CfbModel.from(P, uniq);
const fbs = [...new Set(uniq.flatMap((f) => [f.home, f.away]))];
const teamModelKey = (tid: string) => teamKeyOf(locOf[tid]);
const marginNeutral = (a: string, b: string) => model.project({ season: SEASON, home: a, away: b, neutral: true }).margin;
const modelRating = new Map<string, number>();
for (const t of teamsRaw.keys()) {
  const k = teamModelKey(t);
  if (!fbs.includes(k)) throw new Error(`model has no games for ${k} (${t})`);
  const opp = fbs.filter((o) => o !== k);
  modelRating.set(t, opp.reduce((s, o) => s + marginNeutral(k, o), 0) / opp.length);
}

/* ------------------------------------------------------------ 4. Odds API (capped) */

const envText = existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "";
const apiKey = process.env.ODDS_API_KEY ?? envText.match(/^ODDS_API_KEY=(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
let credits = 0;
let usageNote = "Odds API not read";
async function oddsGet(path: string, q: Record<string, string>, cacheFile: string, cost: number): Promise<any | null> {
  const cached = `${RAW}/${cacheFile}`;
  if (!wantOdds && existsSync(cached)) {
    const c = JSON.parse(readFileSync(cached, "utf8"));
    sources.push({ label: `The Odds API ${path} (cached read)`, fetchedAt: c.fetchedAt });
    return c.body;
  }
  if (!wantOdds) return null;
  if (!apiKey) { usageNote = "no ODDS_API_KEY"; return null; }
  if (credits + cost > CREDIT_BUDGET) { usageNote = `would exceed ${CREDIT_BUDGET} credit budget`; return null; }
  const url = new URL(`https://api.the-odds-api.com/v4${path}`);
  for (const [k, v] of Object.entries({ ...q, apiKey })) url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const used = Number(res.headers.get("x-requests-used"));
  const last = Number(res.headers.get("x-requests-last"));
  if (Number.isFinite(last)) credits += last;
  usageNote = `Odds API usage after read: ${res.headers.get("x-requests-used")} used, ${res.headers.get("x-requests-remaining")} remaining this month; this run ${credits} credits`;
  if (!res.ok) { notes.push(`Odds API ${path} answered ${res.status}`); return null; }
  if (credits > CREDIT_BUDGET) throw new Error(`Odds API spent ${credits} credits, over budget ${CREDIT_BUDGET}`);
  void used;
  const body = await res.json();
  writeFileSync(cached, JSON.stringify({ fetchedAt: new Date().toISOString(), cost: last, body }, null, 1));
  sources.push({ label: `The Odds API ${path}`, url: `https://api.the-odds-api.com/v4${path}`, fetchedAt: new Date().toISOString() });
  return body;
}
if (wantOdds && apiKey) {
  // Free call first: the monthly stop counts every credit.
  const r = await fetch(`https://api.the-odds-api.com/v4/sports?apiKey=${apiKey}`);
  const used = Number(r.headers.get("x-requests-used"));
  if (Number.isFinite(used) && used + CREDIT_BUDGET > MONTHLY_STOP) throw new Error(`monthly stop: ${used} credits used, stop ${MONTHLY_STOP}`);
  console.log(`Odds API before: ${r.headers.get("x-requests-used")} used, ${r.headers.get("x-requests-remaining")} remaining`);
}
const oddsGames: any[] | null = await oddsGet("/sports/americanfootball_ncaaf/odds", { regions: "us", markets: "h2h,spreads,totals", oddsFormat: "american", bookmakers: "draftkings,fanduel,betmgm,caesars" }, "odds-api-ncaaf-odds.json", 3);
const oddsFut: any[] | null = await oddsGet("/sports/americanfootball_ncaaf_championship_winner/odds", { regions: "us", markets: "outrights", oddsFormat: "decimal", bookmakers: "draftkings,fanduel" }, "odds-api-ncaaf-futures.json", 1);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const impl = (american: number) => (american > 0 ? 100 / (american + 100) : -american / (-american + 100));
const noVig = (a: number, b: number) => { const pa = impl(a), pb = impl(b); return pa / (pa + pb); };

// Per R1 slot: home win chance from each source.
interface R1Market { pML: number | null; pSpread: number | null; spreadHome: number | null; total: number | null; srcs: string[] }
const r1Market: Record<string, R1Market> = {};
for (const slot of Object.keys(R1_PAIR).map((k) => R1_PAIR[k])) {
  const ev = slotEvent[slot];
  const home = teamsRaw.get(ev.home)!, away = teamsRaw.get(ev.away)!;
  const mls: number[] = [], spreads: number[] = [], totals: number[] = [], srcs: string[] = [];
  if (home.ml !== undefined && away.ml !== undefined) { mls.push(noVig(home.ml, away.ml)); srcs.push("ESPN/DraftKings ML"); }
  if (ev.spreadHome !== null) { spreads.push(ev.spreadHome); srcs.push("ESPN/DraftKings spread"); }
  if (ev.total !== null) totals.push(ev.total);
  const og = oddsGames?.find((g) => norm(g.home_team).includes(norm(locOf[ev.home])) && norm(g.away_team).includes(norm(locOf[ev.away])));
  if (og) {
    for (const bk of og.bookmakers ?? []) {
      const h2h = bk.markets?.find((m: any) => m.key === "h2h")?.outcomes;
      const sp = bk.markets?.find((m: any) => m.key === "spreads")?.outcomes;
      const to = bk.markets?.find((m: any) => m.key === "totals")?.outcomes;
      const hp = h2h?.find((o: any) => o.name === og.home_team)?.price, ap = h2h?.find((o: any) => o.name === og.away_team)?.price;
      if (typeof hp === "number" && typeof ap === "number") { mls.push(noVig(hp, ap)); srcs.push(`Odds API ${bk.key} ML`); }
      const sh = sp?.find((o: any) => o.name === og.home_team)?.point;
      if (typeof sh === "number") { spreads.push(sh); srcs.push(`Odds API ${bk.key} spread`); }
      const tt = to?.find((o: any) => o.name === "Over")?.point;
      if (typeof tt === "number") totals.push(tt);
    }
  }
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const sp = avg(spreads);
  r1Market[slot] = { pML: avg(mls), pSpread: sp === null ? null : phi(-sp / P.sigma), spreadHome: sp, total: avg(totals), srcs };
}

/* ------------------------------------------------------------ 5. blend into matchups */

const matchups: MatchupProb[] = [];
const homeEdge = P.rating.hfa;
for (const slot of Object.values(R1_PAIR)) {
  const ev = slotEvent[slot];
  const home = teamKeyOf(locOf[ev.home]), away = teamKeyOf(locOf[ev.away]);
  const pModel = model.project({ season: SEASON, home, away, neutral: false }).homeWin;
  const m = r1Market[slot];
  const parts: [number, number][] = [];
  if (m.pML !== null) parts.push([m.pML, W_ML]);
  if (m.pSpread !== null) parts.push([m.pSpread, 1 - W_ML]);
  const wsum = parts.reduce((s, [, w]) => s + w, 0);
  const pMkt = wsum ? parts.reduce((s, [p, w]) => s + p * w, 0) / wsum : null;
  const pBlend = pMkt === null ? pModel : W_MARKET * pMkt + (1 - W_MARKET) * pModel;
  const higher = bySeed.get(Math.min(teamsRaw.get(ev.home)!.seed, teamsRaw.get(ev.away)!.seed))!;
  const lower = [teamsRaw.get(ev.home)!, teamsRaw.get(ev.away)!].find((t) => t.id !== higher.id)!;
  if (higher.id !== ev.home) throw new Error(`${slot}: expected the higher seed to host`);
  const smartP = smart?.[higher.id]?.[lower.id]?.winProb;
  matchups.push({
    a: higher.id,
    b: lower.id,
    pA: r4(pBlend),
    source: `${Math.round(W_MARKET * 100)}% market (${m.srcs.join(", ")}; ML no-vig ${m.pML === null ? "n/a" : m.pML.toFixed(3)}, spread ${m.spreadHome ?? "n/a"} implies ${m.pSpread === null ? "n/a" : m.pSpread.toFixed(3)}) + ${Math.round((1 - W_MARKET) * 100)}% our model ${pModel.toFixed(3)}${smartP !== undefined ? `; ESPN predictor ${smartP.toFixed(3)} (not blended)` : ""}`,
  });
}

/* ------------------------------------------------------------ 6. ratings, sanity-checked against title futures */

// Title futures, de-vigged across all listed teams, then renormalized to our 12.
let futures: Record<string, number> | null = null;
if (oddsFut?.length) {
  const book: Record<string, number[]> = {};
  const outs = oddsFut[0].bookmakers ?? [];
  const perBook = outs.map((bk: any) => {
    const o: any[] = bk.markets?.[0]?.outcomes ?? [];
    const tot = o.reduce((s, x) => s + 1 / x.price, 0);
    return Object.fromEntries(o.map((x) => [norm(x.name), 1 / x.price / tot]));
  });
  const names = Object.fromEntries([...teamsRaw.keys()].map((t) => [t, norm(locOf[t])]));
  const f: Record<string, number> = {};
  for (const [t, nm] of Object.entries(names)) {
    const vals = perBook.map((b: any) => Object.entries(b).find(([k]) => k.startsWith(nm))?.[1] as number | undefined).filter((x: number | undefined): x is number => x !== undefined);
    if (vals.length) f[t] = vals.reduce((a: number, b: number) => a + b, 0) / vals.length;
  }
  void book;
  const z = Object.values(f).reduce((a, b) => a + b, 0);
  if (Object.keys(f).length === 12 && z > 0) futures = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v / z]));
  else notes.push(`Title futures matched ${Object.keys(f).length} of 12 teams; futures not used.`);
}

function buildData(ratings: Map<string, number>, tb?: ContestData["tiebreaker"]): ContestData {
  const teams: ContestTeam[] = [...bySeed.values()].map((t) => ({ id: t.id, name: t.name, abbr: t.abbr, seed: t.seed, rating: r1(ratings.get(t.id)!), ...(t.logo ? { logo: t.logo } : {}) }));
  const games: ContestGameData[] = JLCS_CFP_2026.bracket.games.map((g) => {
    const ev = slotEvent[g.slot];
    const known: (string | null)[] = g.sides.map((s) => ("seed" in s ? id(s.seed) : null));
    return {
      slot: g.slot,
      date: new Date(ev.date).toISOString(),
      label: ev.label || undefined,
      teams: [known[0], known[1]] as [string | null, string | null],
      marketTotal: r1Market[g.slot]?.total ?? null,
      winner: null,
    };
  });
  return {
    contestId: JLCS_CFP_2026.id,
    locksAt,
    teams,
    games,
    sigma: P.sigma,
    homeEdge,
    matchups,
    public: { source: "espn", fetchedAt, entries, champion, byGame },
    scoring,
    tiebreaker: tb ?? { mean: 0, sd: 0, source: "pending" },
    jinglesPicks: null,
    sources,
    fetchedAt,
  };
}

let ratings = new Map(modelRating);
let calibrationNote = "No title futures available: ratings are our model alone.";
const champOdds = (data: ContestData) => {
  const r = optimizeContest(JLCS_CFP_2026, data, { T: 4000, K: 40, fieldSize: JLCS_CFP_2026.defaultFieldSize });
  return Object.fromEntries(r.odds.map((o) => [o.id, o.model[3]]));
};
if (futures) {
  const base = champOdds(buildData(modelRating));
  const cal = new Map(modelRating);
  for (let it = 0; it < 8; it++) {
    const cur = champOdds(buildData(cal));
    for (const t of cal.keys()) cal.set(t, cal.get(t)! + FUT_STEP * 0.5 * Math.log(Math.max(futures[t], 1e-4) / Math.max(cur[t], 1e-4)));
  }
  ratings = new Map([...modelRating].map(([t, r]) => {
    const target = W_RATING_MODEL * r + (1 - W_RATING_MODEL) * cal.get(t)!;
    return [t, Math.max(r - RATING_CAP, Math.min(r + RATING_CAP, target))];
  }));
  const fin = champOdds(buildData(ratings));
  const row = (t: RawTeam) => `${t.abbr} model ${(base[t.id] * 100).toFixed(1)}% / futures ${(futures![t.id] * 100).toFixed(1)}% / final ${(fin[t.id] * 100).toFixed(1)}%`;
  calibrationNote = `Title chance sanity check (engine on model-only ratings vs futures de-vigged, renormalized to the 12; then the blend used): ${[...bySeed.values()].map(row).join("; ")}.`;
}

/* ------------------------------------------------------------ 7. tiebreaker */

const preliminary = buildData(ratings);
const pre = optimizeContest(JLCS_CFP_2026, preliminary, { T: 4000, K: 40, fieldSize: JLCS_CFP_2026.defaultFieldSize });
// Reach probability of each team for each round from the engine's own odds.
const reach = (tid: string, round: number) => {
  // odds.model[r] = chance the team wins its round-r game (a bye round is 0); reaching round r = winning round r-1.
  if (round === 0) return 1;
  const o = pre.odds.find((x) => x.id === tid)!;
  return round === 1 && o.seed <= 4 ? 1 : o.model[round - 1];
};
const projTotal = (a: string, b: string) => model.project({ season: SEASON, home: teamKeyOf(locOf[a]), away: teamKeyOf(locOf[b]), neutral: true }).total;
const sideTeams: Record<string, string[][]> = {
  "QF-1": [[id(1)], [id(8), id(9)]],
  "QF-4": [[id(4)], [id(5), id(12)]],
  "QF-2": [[id(2)], [id(7), id(10)]],
  "QF-3": [[id(3)], [id(6), id(11)]],
  "SF-1": [[id(1), id(8), id(9)], [id(4), id(5), id(12)]],
  "SF-2": [[id(2), id(7), id(10)], [id(3), id(6), id(11)]],
  F: [[id(1), id(8), id(9), id(4), id(5), id(12)], [id(2), id(7), id(10), id(3), id(6), id(11)]],
};
const roundOf = (slot: string) => JLCS_CFP_2026.bracket.games.find((g) => g.slot === slot)!.round;
const modelTotals: Record<string, number> = {};
for (const [slot, [A, B]] of Object.entries(sideTeams)) {
  const rd = roundOf(slot);
  let num2 = 0, den = 0;
  for (const a of A) for (const b of B) { const w = reach(a, rd) * reach(b, rd); num2 += w * projTotal(a, b); den += w; }
  modelTotals[slot] = num2 / den;
}
// Calibrate the model's totals to the market's level on the four posted games.
const r1Slots = Object.values(R1_PAIR);
const scale = r1Slots.reduce((s, sl) => s + (r1Market[sl].total ?? 0), 0) / r1Slots.reduce((s, sl) => s + projTotal(slotEvent[sl].home, slotEvent[sl].away), 0);
const perGame = JLCS_CFP_2026.bracket.games.map((g) => {
  const mk = r1Market[g.slot]?.total ?? null;
  if (mk !== null) return { slot: g.slot, total: r1(mk), source: `market total (${r1Market[g.slot].srcs.length ? "ESPN/DraftKings" + (oddsGames ? " + Odds API books" : "") : "ESPN"})` };
  return { slot: g.slot, total: r1(modelTotals[g.slot] * scale), source: `our model points ratings, reach-weighted over possible matchups, scaled x${scale.toFixed(3)} to the posted first-round totals` };
});
const tb = tiebreakFromGames(perGame.map((g) => g.total));
const tiebreaker = { mean: r1(tb.mean), sd: r1(tb.sd), perGame, source: "Sum of 11 expected game totals; SD = sqrt(11) x 14 (14 points per game is Lane 0's estimate, not measured; games treated as independent)." };

/* ------------------------------------------------------------ 8. write */

notes.unshift(
  `Win chances. First round (matchups): ${Math.round(W_MARKET * 100)}% market + ${Math.round((1 - W_MARKET) * 100)}% our CFB model. Market = ${Math.round(W_ML * 100)}% no-vig moneyline + ${Math.round((1 - W_ML) * 100)}% spread-implied (normal, sigma ${P.sigma}). Why: closing lines beat any rating model in CFB and these are priced, so the model is a small tiebreak, kept for its home-field and rating context. Weights are judgment, not fit.`,
  `Ratings (points over average FBS team) = mean neutral-field margin of our CFB model against every FBS team it has seen (ESPN finals ${SEASON - 1}-${SEASON}). ${futures ? `Final rating = ${Math.round(W_RATING_MODEL * 100)}% model + ${Math.round((1 - W_RATING_MODEL) * 100)}% a rating calibrated so the engine's title odds match de-vigged title futures (damped, capped at ${RATING_CAP} points per team). Why: futures carry injury and bracket news the model cannot see, but have longshot bias and vig. Weights are judgment.` : "No futures read, so no blend."}`,
  calibrationNote,
  `Rounds after the first use ratings only (rating gap, neutral site); the first round also uses the host edge ${homeEdge}.`,
  "Jingles' picks: 2u on Indiana -1.5 vs BYU (subscriber chat, Dec 18; Jack relayed it). His bracket itself is unknown. IU/BYU check (scripts/contests-iu-byu.mts, Dec 18 7 PM): DraftKings has BYU -1.5 (-115/-105), so IU's win chance was run at 49%, 52% and 55% (the last two are our estimates of his play's pull), with IU picked by 65% to 90% of each pool. JLCS, 105 entries, Jingles on IU: BYU gives the better chance of winning the event in every case (2.1% to 2.8% vs 2.0%); IU gives about 0.3 to 0.9 more average points. Event 1's winner gets the Finals spot, so BYU stays. $25 pool, 19 brackets, $425 pot: BYU in both brackets pays best unless IU is 55% to win and friends are under 75% on IU. Splitting one IU, one BYU was never better. No change.",
  usageNote,
);
const final: ContestData = { ...buildData(ratings, tiebreaker), notes };
mkdirSync("data/contests", { recursive: true });
writeFileSync(OUT, JSON.stringify(final, null, 2) + "\n");

console.log(`Wrote ${OUT}: ${final.teams.length} teams, ${final.games.length} games, ${final.matchups.length} matchup overrides, locks ${final.locksAt}`);
console.log(`Public shares: ${entries.toLocaleString("en-US")} brackets, champion sum ${champSum.toFixed(4)}; scoring ${scoring ? scoring.perRound.join("/") : "null"}; tiebreak ${tiebreaker.mean} +/- ${tiebreaker.sd}`);
console.log(`Odds API credits this run: ${credits} (${usageNote})`);
console.log("\nSources:");
for (const s of final.sources) console.log(`  ${s.label}${s.url ? ` <${s.url}>` : ""} @ ${s.fetchedAt ?? ""}`);

// Done-check: one optimizer run on the written file.
const res = optimizeContest(JLCS_CFP_2026, final, { objective: "best4", fieldSize: JLCS_CFP_2026.defaultFieldSize });
const nm = (tid: string) => final.teams.find((t) => t.id === tid)!.abbr;
const show = (c: typeof res.recommended) => `${c.label}: champion ${c.champion.abbr} (seed ${c.champion.seed}, model ${(c.champion.model * 100).toFixed(1)}% vs public ${(c.champion.pub * 100).toFixed(1)}%), exp pts ${c.metrics.expPoints.toFixed(1)}, P(1st) ${(c.metrics.pFirst * 100).toFixed(2)}%, P(top10) ${(c.metrics.pTop10 * 100).toFixed(1)}%`;
console.log(`\nOptimizer (best4, field ${JLCS_CFP_2026.defaultFieldSize}):`);
console.log("  recommended:", show(res.recommended));
console.log("  picks:", Object.entries(res.recommended.picks).map(([s, t]) => `${s}=${nm(t)}`).join(" "));
console.log("  alternates:\n   safe:", show(res.alternates.safe), "\n   balanced:", show(res.alternates.balanced), "\n   maxWin:", show(res.alternates.maxWin));
console.log(`  tiebreaker guess ${res.tiebreaker.guess} (${res.tiebreaker.note})`);
console.log("  estimates:\n" + res.estimates.map((e) => `   - ${e}`).join("\n"));
if (res.warnings.length) console.log("  warnings:\n" + res.warnings.map((e) => `   - ${e}`).join("\n"));
