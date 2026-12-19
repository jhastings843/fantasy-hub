// ESPN reads for CFP track mode: the challenge's propositions (slot, event
// id, outcome -> team), every entry in a group with its picks (visible once
// brackets lock), and live results from ESPN's scoreboard. Network only; the
// math lives in track.ts.
//
//   const map = await readPropositions();                  // slot <-> ESPN ids
//   const pool = await readGroupEntries(GROUPS.jlcs, map); // every bracket, picks by slot
//   const games = await readResults(map);                  // status, score, winner by slot

export const CHALLENGE = "college-football-playoff-challenge-2026";
const GAMBIT = `https://gambit-api.fantasy.espn.com/apis/v1/challenges/${CHALLENGE}`;
const GAMBIT_ID = "https://gambit-api.fantasy.espn.com/apis/v1/challenges/292";

/** Jack's two CFP pools (ESPN private groups) and the entries that matter. */
export const GROUPS = {
  jlcs: { id: "e174ca20-c4d1-4fc9-b8b0-1f0a11ee47f9", name: "JLCS Event #1" },
  tailgate: { id: "35f64ce5-882d-4daa-835d-70c16a99606b", name: "Still Never Lost a Tailgate" },
} as const;
export const JACK_ENTRY_IDS = ["bf254f70-f833-11f1-88a2-cbc4561fead0", "4eb20e80-f983-11f1-a17c-2bbbf58149aa"];
/** Jingles' own bracket in JLCS Event #1 (entry named "Jingles", Joe Ingles). */
export const JINGLES_ENTRY_ID = "a761f710-f830-11f1-b280-c394694a987c";

const R1_PAIR: Record<string, string> = { "5,12": "R1-5v12", "6,11": "R1-6v11", "7,10": "R1-7v10", "8,9": "R1-8v9" };
const QF_BYE: Record<number, string> = { 1: "QF-1", 4: "QF-4", 2: "QF-2", 3: "QF-3" };

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function getJson(url: string, init: RequestInit & { next?: { revalidate?: number } } = {}): Promise<Json> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000), ...init });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${url}`);
  return res.json();
}

const mapOf = (o: Json) => Object.fromEntries((o.mappings ?? []).map((m: Json) => [m.type, m.value])) as Record<string, string>;

export function slotOfProposition(p: Json): string | null {
  const seeds = (p.possibleOutcomes as Json[]).map((o) => Number(o.regionSeed));
  if (p.scoringPeriodId === 1) return p.bye ? null : (R1_PAIR[[...seeds].sort((a, b) => a - b).join(",")] ?? null);
  if (p.scoringPeriodId === 2) return QF_BYE[seeds.find((s) => s <= 4)!] ?? null;
  if (p.scoringPeriodId === 3) return seeds.includes(1) ? "SF-1" : "SF-2";
  if (p.scoringPeriodId === 4) return "F";
  return null;
}

export interface PropositionMap {
  /** proposition id -> slot */
  slotOf: Record<string, string>;
  /** outcome id -> ESPN team id */
  teamOf: Record<string, string>;
  /** slot -> ESPN event id, when ESPN has set it */
  eventOf: Record<string, string>;
}

export async function readPropositions(revalidate?: number): Promise<PropositionMap> {
  const out: PropositionMap = { slotOf: {}, teamOf: {}, eventOf: {} };
  for (const sp of [1, 2, 3, 4]) {
    const d = await getJson(`${GAMBIT}?scoringPeriodId=${sp}`, revalidate ? { next: { revalidate } } : { cache: "no-store" });
    for (const p of d.propositions ?? []) {
      for (const o of p.possibleOutcomes ?? []) {
        const tid = mapOf(o).COMPETITOR_ID;
        if (tid) out.teamOf[o.id] = tid;
      }
      const slot = slotOfProposition(p);
      if (!slot) continue;
      out.slotOf[p.id] = slot;
      const ev = mapOf(p).EVENT_ID;
      if (ev) out.eventOf[slot] = ev;
    }
  }
  return out;
}

export interface SnapshotEntry {
  id: string;
  name: string;
  owner: string;
  /** ESPN member id, to group a person's two brackets. */
  memberId: string;
  picks: Record<string, string>;
  tiebreak: number | null;
  complete: boolean;
}

/** Every entry in a group, picks by slot. Picks are empty before lock (ESPN hides them). */
export async function readGroupEntries(groupId: string, map: PropositionMap): Promise<{ size: number; entries: SnapshotEntry[] }> {
  const list: Json[] = [];
  let size = 0;
  for (let offset = 0; offset < 2000; offset += 50) {
    const filter = JSON.stringify({ filterSortId: { value: 0 }, limit: 50, offset });
    const url = `${GAMBIT_ID}/groups/${groupId}/?platform=chui&view=chui_default_group&filter=${encodeURIComponent(filter)}`;
    const d = await getJson(url, { cache: "no-store" });
    size = d.size ?? size;
    const got: Json[] = d.entries ?? [];
    list.push(...got);
    if (got.length < 50 || list.length >= size) break;
  }
  const entries: SnapshotEntry[] = [];
  for (const e of list) {
    const full = await getJson(`${GAMBIT}/entries/${e.id}`, { cache: "no-store" });
    const picks: Record<string, string> = {};
    for (const p of full.picks ?? []) {
      const slot = map.slotOf[p.propositionId];
      const oid = p.outcomesPicked?.[0]?.outcomeId;
      if (slot && oid && map.teamOf[oid]) picks[slot] = map.teamOf[oid];
    }
    const m = full.member ?? e.member ?? {};
    entries.push({
      id: e.id,
      name: full.name ?? e.name,
      owner: [m.firstName, m.lastName ? `${String(m.lastName).slice(0, 1)}` : ""].filter(Boolean).join(" ") || m.displayName || "?",
      memberId: m.id ?? e.id,
      picks,
      tiebreak: full.tiebreakAnswers?.[0]?.answer ?? null,
      complete: !!(full.completedDate ?? e.completedDate),
    });
  }
  return { size, entries };
}

export interface GameResult {
  slot: string;
  status: "final" | "live" | "scheduled";
  /** ESPN team ids in ESPN's order; null for a side not decided yet. */
  teams: [string | null, string | null] | null;
  score: [number, number] | null;
  winner: string | null;
  date: string | null;
}

/** Live and final results for every slot ESPN has an event for. */
export async function readResults(map: PropositionMap, revalidate = 60): Promise<Record<string, GameResult>> {
  const out: Record<string, GameResult> = {};
  const wanted = Object.entries(map.eventOf);
  await Promise.all(
    wanted.map(async ([slot, ev]) => {
      try {
        const d = await getJson(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=${ev}`, { next: { revalidate } });
        const comp = d.header?.competitions?.[0];
        if (!comp) return;
        const cs: Json[] = comp.competitors ?? [];
        const state: string = comp.status?.type?.state ?? "pre";
        const done = !!comp.status?.type?.completed;
        const tid = (c: Json) => (Number(c.team?.id) > 0 ? String(c.team.id) : null);
        const teams = cs.length === 2 ? ([tid(cs[0]), tid(cs[1])] as [string | null, string | null]) : null;
        const score = state === "pre" || cs.length !== 2 ? null : ([Number(cs[0].score ?? 0), Number(cs[1].score ?? 0)] as [number, number]);
        const win = done ? cs.find((c) => c.winner) : null;
        out[slot] = { slot, status: done ? "final" : state === "in" ? "live" : "scheduled", teams, score, winner: win ? String(win.team?.id) : null, date: comp.date ?? null };
      } catch {
        /* one game failing never blanks the rest */
      }
    }),
  );
  return out;
}
