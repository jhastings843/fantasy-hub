// One learning engine for the props-style sections (NFL props, NBA props,
// First TD; NBA first basket later). Football and NBA picks keep their own
// loop in lib/picks/learning, which already works this way; this is its
// counterpart for markets where every bet is a slice of a model's output.
//
// Each section keeps its own evidence and its own gate. The engine is the
// same everywhere:
// - Every candidate (a slice) registers the first time a review sees it, and
//   only games that kick off after that count. Evidence is out of sample.
// - The unit of evidence is the GAME, not the bet. Props from one game move
//   together (a blowout sinks every over), so bets are summed per game and the
//   t is on per-game net units. That keeps one wild game from looking like
//   twenty independent wins.
// - A refinement (a slice with a parent) must also beat its parent, game by
//   game, so a slice can't qualify just by riding its parent's edge.
// - Bounded change: at most `maxNew` activations per section per review.
// - Rollback is predeclared: an active slice that loses at t <= -rollbackT
//   over rollbackGames+ games since it went live is rolled back.
// - Everything the review does is written to the section's journal.
//
// Pure: lib/learning/store.ts does the Redis side.

import { decideScheme, stakingBase, stakingTable, SCHEME, type StakeChoice, type StakingTable } from "@/lib/props/staking";
import { applyCuts, type Cut, type Stats } from "./sharpen";

export interface Bet {
  /** Game key; bets with the same key share one unit of evidence. */
  game: string;
  week: number;
  /** Kickoff, ISO. Only games kicking off after registration count. */
  at: string;
  /** Net units at the saved price, 1u risked. */
  net: number;
  /** Did the line move toward (1) or against (-1) the bet before kickoff (0 or absent: no move or unknown)? */
  toward?: number;
  /** Unique id of the bet (game, player, market, side). Slices whose bets carry one can be combined by the learner. */
  key?: string;
  /** Our saved win chance on the side, when the section saves one: lets lib/props/staking.ts size the bet other ways. */
  p?: number;
  /** The saved American price the bet is graded at (cost-priced bets converted), for the same. */
  price?: number;
  /** From an earlier season (lib/learning/store.ts carry-over): counts as evidence, never as a live bet this season. */
  carried?: boolean;
}

export interface Candidate {
  id: string;
  label: string;
  /** The broader slice this one narrows, when it has one. */
  parent?: string;
  bets: Bet[];
}

export interface Gate {
  /** Distinct games the candidate bet since it registered. */
  minGames: number;
  minWeeks: number;
  minBets: number;
  /** Rare-outcome guard (First TD): winning bets needed. */
  minWins: number;
  /** One-sided t on per-game net units. */
  minT: number;
  /** One-sided paired t, per game, against the parent slice. */
  minPairedT: number;
  /** At most this many activations per review. */
  maxNew: number;
  /** Drawdown ceiling: ddSd x sqrt(bets) + ddSlack units. */
  ddSd: number;
  ddSlack: number;
  /** Line-move check runs once this many bets have a known move. */
  moveMin: number;
  rollbackGames: number;
  rollbackT: number;
  /** Units a live slice may lose in one section week before it pauses for the rest of that week. */
  weeklyLossCap: number;
  /**
   * Early go-live at a small stake (Jack, 2026-11-13, long-price sections): a
   * slice that passes every check but t, with t at least `minT`, goes live at
   * `stake` units. It moves to full stake once it passes the real t bar, and
   * stops (rolled back) if its t since registering falls below 0.
   */
  /**
   * `minPairedT`: how far a narrower slice must beat its parent to start the
   * trial (Jack, 2026-11-17, First Basket: 0, so "at least as good as the
   * parent"; the full stake still needs the gate's minPairedT). Unset = the
   * gate's own minPairedT.
   */
  probation?: { minT: number; stake: number; minPairedT?: number };
}

/** "retired": a collecting slice that lost at the go-live confidence, the other way (Jack, 2026-11-03). Still graded; returns to collecting if it climbs back to even. */
export type Status = "collecting" | "active" | "rolled-back" | "retired";
/** What views show: a live slice past its weekly loss cap reads "paused" (stored status stays "active"). */
export type ViewStatus = Status | "paused";

export interface Entry {
  id: string;
  label: string;
  parent?: string;
  status: Status;
  registeredAt: string;
  registeredWeek: number;
  activatedAt?: string;
  activeWeek?: number;
  /** The evidence it went live on. */
  activation?: { trials?: number; t: number; games: number; bets: number; units: number };
  /** Full-stake promotion after probation, separate from initial activation. */
  promotion?: { t: number; trials: number };
  endedAt?: string;
  endedWeek?: number;
  reason?: string;
  /** Lost its weekly cap in this section week: no bets until the next week's first review. */
  pausedWeek?: number;
  /** Every pause, kept after it lifts, so the money record skips bets made while paused (from 2026-11-02). */
  pauses?: { week: number; at: string }[];
  /** Went live on probation at `stake` units (gate.probation); `until` is when it moved to full stake. */
  probation?: { stake: number; until?: string };
  /** Past live stretches, kept when a stronger slice took its place (it went back to collecting and can win the slot back). */
  stints?: { from: string; to: string; probation?: { stake: number; until?: string } }[];
  /**
   * A sharpen cut Jack kept (lib/learning/sharpen.ts, 2026-12-06: "once it does, that becomes the norm and becomes a
   * part of the collecting/checking pool"). The slice IS the sharper version from then on: expand() cuts its bets
   * everywhere (reviews, rollback, views, the next sharpen check), and staking bets only what the cut keeps.
   */
  sharpen?: SliceSharpen;
}

export interface SliceSharpen {
  cuts: Cut[];
  label: string;
  /** Live bets kicking off from here are cut (the learner's record is cut over the whole season). */
  from: string;
  keptAt: string;
  luck?: { season: number; trials: number; t: number };
  /** The slice before and after, when Jack kept it. */
  before?: Stats;
  after?: Stats;
}

/**
 * One live slice per section (Jack, 2026-11-13): only the best slice stakes.
 * A ready slice takes the slot from the live one only when its t (evidence
 * since registering) beats the live one's by this much, so noise doesn't flip
 * the slot every slate. The one it replaces goes back to collecting.
 */
export const REPLACE_MARGIN = 0.5;

/** Every stretch a slice was live: past stints, then the current one. */
export function liveWindows(e: Pick<Entry, "activatedAt" | "endedAt" | "probation" | "stints">): { from: string; to?: string; probation?: Entry["probation"] }[] {
  return [...(e.stints ?? []), ...(e.activatedAt ? [{ from: e.activatedAt, to: e.endedAt, probation: e.probation }] : [])];
}

/** Units a live slice stakes on a bet starting at `at`: its probation stake until it was promoted, else 1. */
export const stakeAt = (e: Pick<Entry, "probation">, at: string): number => (e.probation && (!e.probation.until || at < e.probation.until) ? e.probation.stake : 1);

export interface SectionState {
  v: 1;
  section: string;
  entries: { [id: string]: Entry };
  /** Distinct slices evaluated this season, including definitions since removed. */
  evaluatedSlices?: string[];
  sliceTrials?: number;
  lastReviewAt?: string;
  lastReviewWeek?: number;
  /** The slate (ET date) the last review ran on. */
  lastReviewSlate?: string;
  /** Slices the learner proposed itself: the bets two base slices share. */
  generated?: Generated[];
  /** How the section's live bets are staked (lib/props/staking.ts switch rule); absent = flat 1u. */
  stake?: StakeChoice;
  /**
   * Earlier seasons' bets per slice id, attached by loadSection and never saved
   * in the state (Jack, 2026-11-12: slices keep their record across seasons).
   * expand() puts them in front of each slice's bets.
   */
  carried?: { [id: string]: Bet[] };
}

/** A combined slice: the bets base slice `a` shares with base slice `b`, judged against `a`. */
export interface Generated {
  id: string;
  a: string;
  b: string;
  label: string;
  at: string;
}

/** At most this many learner-made slices collecting per section, and this many new per review. */
export const MAX_GENERATED = 6;
const NEW_GENERATED = 2;

/** The code's slices plus the learner's own combinations, rebuilt from the same bets each run. */
export function expand(s: SectionState, cands: Candidate[]): Candidate[] {
  if (s.carried) cands = cands.map((c) => (s.carried![c.id]?.length ? { ...c, bets: [...s.carried![c.id], ...c.bets] } : c));
  // A kept sharpen cut is part of the slice: its bets are the cut ones, every season.
  cands = cands.map((c) => {
    const cut = s.entries[c.id]?.sharpen;
    return cut ? { ...c, bets: applyCuts(cut.cuts, c.bets) } : c;
  });
  const byId = new Map(cands.map((c) => [c.id, c]));
  const out = [...cands];
  for (const g of s.generated ?? []) {
    const a = byId.get(g.a);
    const b = byId.get(g.b);
    if (!a || !b || byId.has(g.id)) continue;
    const keys = new Set(b.bets.map((x) => x.key).filter((k): k is string => !!k));
    out.push({ id: g.id, label: g.label, parent: g.a, bets: a.bets.filter((x) => x.key && keys.has(x.key)) });
  }
  return out;
}

/**
 * New combinations from the evidence (Jack, 2026-10-27: let the learners add
 * slices). The strongest base slices so far, each with every other base
 * slice; a combination must share enough past bets to be worth testing and
 * be narrower than both. It then starts from zero like any slice: only games
 * after it registers count, and it must beat the slice it narrows.
 */
function proposeCombos(gate: Gate, s: SectionState, base: Candidate[], ev: Map<string, Evidence>, now: string): Generated[] {
  const have = new Set((s.generated ?? []).map((g) => g.id));
  const collecting = (s.generated ?? []).filter((g) => s.entries[g.id]?.status === "collecting").length;
  const room = Math.min(NEW_GENERATED, MAX_GENERATED - collecting);
  if (room <= 0) return [];
  const keyed = base.filter((c) => c.bets.length > 0 && c.bets.every((b) => b.key));
  const strong = keyed
    .filter((c) => {
      const e = ev.get(c.id);
      return !!e && e.games >= Math.ceil(gate.minGames / 2) && e.units > 0 && e.t > 0;
    })
    .sort((x, y) => ev.get(y.id)!.t - ev.get(x.id)!.t)
    .slice(0, 3);
  const out: Generated[] = [];
  for (const a of strong) {
    for (const b of keyed) {
      if (out.length >= room) return out;
      if (a.id === b.id) continue;
      const id = `gen:${[a.id, b.id].sort().join("&")}`;
      if (have.has(id) || out.some((g) => g.id === id)) continue;
      const keys = new Set(b.bets.map((x) => x.key));
      const shared = a.bets.filter((x) => keys.has(x.key)).length;
      if (shared < Math.ceil(gate.minBets / 2) || shared >= a.bets.length || shared >= b.bets.length) continue;
      out.push({ id, a: a.id, b: b.id, label: `${a.label} + ${b.label}`, at: now });
    }
  }
  return out;
}

export interface JournalLine {
  at: string;
  week: number;
  kind: "registered" | "activated" | "rolled back" | "review" | "staking" | "retired";
  id?: string;
  text: string;
}

export interface Check {
  name: string;
  pass: boolean;
  note: string;
  /** Plain words for the learner log (Jack, 2026-11-03: "say what it has now vs what it needs"). */
  have?: string;
  need?: string;
  /** Short of the full bar but clears the 0.25u-style probation bar for this check. */
  trial?: boolean;
}

export interface Evidence {
  id: string;
  games: number;
  weeks: number;
  bets: number;
  wins: number;
  units: number;
  t: number;
  pairedT: number | null;
  drawdown: number;
  toward: number;
  against: number;
  checks: Check[];
  ready: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** One-sample t of xs against 0, capped so a zero-variance sample stays finite. */
export function tOf(xs: number[]): number {
  if (!xs.length) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((t, x) => t + (x - mean) ** 2, 0) / (xs.length - 1)) : 0;
  const raw = sd > 0 ? mean / (sd / Math.sqrt(xs.length)) : mean > 0 ? 99 : mean < 0 ? -99 : 0;
  return r2(Math.max(-99, Math.min(99, raw)));
}

/** Net units per game, in kickoff order. */
function perGame(bets: Bet[]): Map<string, { at: string; week: number; net: number }> {
  const m = new Map<string, { at: string; week: number; net: number }>();
  for (const b of [...bets].sort((a, c) => a.at.localeCompare(c.at) || a.game.localeCompare(c.game))) {
    const g = m.get(b.game) ?? { at: b.at, week: b.week, net: 0 };
    g.net += b.net;
    m.set(b.game, g);
  }
  return m;
}

const signT = (x: number) => (x < 0 ? `−${Math.abs(x)}` : `${x}`);

/** A candidate's evidence on bets kicking off at or after `since`, judged against the gate. */
export function evidence(gate: Gate, c: Candidate, since: string, parent?: Candidate): Evidence {
  const bets = c.bets.filter((b) => b.at >= since);
  const games = perGame(bets);
  const nets = [...games.values()].map((g) => g.net);
  const weeks = new Set([...games.values()].map((g) => g.week)).size;
  const wins = bets.filter((b) => b.net > 0).length;
  const units = r2(bets.reduce((a, b) => a + b.net, 0));
  const t = tOf(nets);
  let run = 0;
  let peak = 0;
  let dd = 0;
  for (const n of nets) {
    run += n;
    peak = Math.max(peak, run);
    dd = Math.max(dd, peak - run);
  }
  let pairedT: number | null = null;
  if (parent) {
    const pg = perGame(parent.bets.filter((b) => b.at >= since));
    const keys = new Set([...games.keys(), ...pg.keys()]);
    pairedT = tOf([...keys].map((k) => (games.get(k)?.net ?? 0) - (pg.get(k)?.net ?? 0)));
  }
  const toward = bets.filter((b) => (b.toward ?? 0) > 0).length;
  const against = bets.filter((b) => (b.toward ?? 0) < 0).length;
  const ddCap = r2(gate.ddSd * Math.sqrt(Math.max(bets.length, 1)) + gate.ddSlack);
  const checks: Check[] = [
    { name: "games", pass: games.size >= gate.minGames, note: `${games.size} of ${gate.minGames} games`, have: `${games.size} game${games.size === 1 ? "" : "s"}`, need: `${gate.minGames}` },
    { name: "weeks", pass: weeks >= gate.minWeeks, note: `${weeks} of ${gate.minWeeks} weeks`, have: `${weeks} week${weeks === 1 ? "" : "s"}`, need: `${gate.minWeeks}` },
    { name: "bets", pass: bets.length >= gate.minBets, note: `${bets.length} of ${gate.minBets} bets`, have: `${bets.length} bets`, need: `${gate.minBets}` },
    ...(gate.minWins > 0 ? [{ name: "wins", pass: wins >= gate.minWins, note: `${wins} of ${gate.minWins} winners`, have: `${wins} winners`, need: `${gate.minWins}` }] : []),
    { name: "units", pass: units > 0, note: `${units >= 0 ? "+" : ""}${units}u`, have: `${units >= 0 ? "+" : "−"}${Math.abs(units)}u`, need: "a profit" },
    { name: "t", pass: t >= gate.minT, trial: !!gate.probation && t >= gate.probation.minT, note: `t ${t} vs ${gate.minT}`, have: `t ${signT(t)}`, need: gate.probation ? `${gate.probation.minT}+ for ${gate.probation.stake}u, ${gate.minT}+ for full stake` : `${gate.minT}+` },
    ...(parent
      ? [{ name: "parent", pass: (pairedT ?? 0) >= gate.minPairedT, trial: !!gate.probation && (pairedT ?? 0) >= (gate.probation.minPairedT ?? gate.minPairedT), note: `beats ${parent.label.toLowerCase()} at t ${pairedT} vs ${gate.minPairedT}`, have: `t ${signT(pairedT ?? 0)} vs ${parent.label.toLowerCase().replace(/ \(.*\)$/, "")}`, need: gate.probation && gate.probation.minPairedT !== undefined ? `${gate.probation.minPairedT}+ for ${gate.probation.stake}u, ${gate.minPairedT}+ for full stake` : `${gate.minPairedT}+` }]
      : []),
    {
      name: "line move",
      pass: toward + against < gate.moveMin || toward >= against,
      note: toward + against < gate.moveMin ? `${toward + against} moved lines, check starts at ${gate.moveMin}` : `${toward} toward, ${against} against`,
      have: `lines moved our way ${toward}, against us ${against}`,
      need: "at least even",
    },
    { name: "drawdown", pass: dd <= ddCap, note: `${r2(dd)}u vs ${ddCap}u cap`, have: `worst drop ${r2(dd)}u`, need: `under ${ddCap}u` },
  ];
  return { id: c.id, games: games.size, weeks, bets: bets.length, wins, units, t, pairedT, drawdown: r2(dd), toward, against, checks, ready: checks.every((x) => x.pass) };
}

export const emptyState = (section: string): SectionState => ({ v: 1, section, entries: {} });

/**
 * Due once per slate: each new day of data (Jack, 2026-10-27: learn after
 * every slate). Activations stay capped per section week (gate.maxNew), so
 * reviewing more often reacts faster without going live more often.
 */
export const reviewDue = (s: SectionState, week: number, slate?: string) => s.lastReviewWeek !== week || (slate !== undefined && s.lastReviewSlate !== slate);

/**
 * The weekly review: register new candidates, roll back failing active ones,
 * then activate up to gate.maxNew ready ones (strongest t first). Returns the
 * new state and the journal lines to append.
 */
/**
 * Registers candidates the section hasn't seen, on any pull. Registration
 * only starts a slice's clock (games after it count), so it needn't wait for
 * the weekly review; a slice added mid-week would otherwise sit unseen until
 * then (First TD, Oct 26). Leaves the review stamps alone.
 */
export function register(prev: SectionState, base: Candidate[], now: string, week: number): { state: SectionState; journal: JournalLine[] } {
  // The learner's own slices count as defined while the slices they combine are.
  const cands = expand(prev, base);
  const entries: { [id: string]: Entry } = Object.fromEntries(Object.entries(prev.entries).map(([k, v]) => [k, { ...v }]));
  const fresh: string[] = [];
  for (const c of cands) {
    if (entries[c.id]) {
      // A collecting slice follows its definition's parent (First TD's most likely scorer stood alone from 2026-11-13).
      const e = entries[c.id];
      if (e.status === "collecting" && e.parent !== c.parent) {
        if (c.parent) e.parent = c.parent;
        else delete e.parent;
      }
      continue;
    }
    entries[c.id] = { id: c.id, label: c.label, ...(c.parent ? { parent: c.parent } : {}), status: "collecting", registeredAt: now, registeredWeek: week };
    fresh.push(c.label);
  }
  const journal: JournalLine[] = fresh.length ? [{ at: now, week, kind: "registered", text: `Registered ${fresh.length} slice${fresh.length > 1 ? "s" : ""}; only games after today count toward them.` }] : [];
  // A collecting slice whose definition is gone can never gather evidence; drop it.
  // Live and rolled-back ones keep their record. An empty list is a failed
  // read, not a retirement, so nothing goes then.
  const ids = new Set(cands.map((c) => c.id));
  const gone = cands.length ? Object.values(entries).filter((e) => e.status === "collecting" && !ids.has(e.id)) : [];
  for (const e of gone) delete entries[e.id];
  if (gone.length) journal.push({ at: now, week, kind: "registered", text: `Retired ${gone.length} slice${gone.length > 1 ? "s" : ""} no longer defined: ${gone.map((e) => e.label).join(", ")}.` });
  return { state: { ...prev, entries }, journal };
}

export function review(gate: Gate, prev: SectionState, base: Candidate[], now: string, week: number, slate?: string): { state: SectionState; journal: JournalLine[]; evidence: Map<string, Evidence> } {
  const cands = expand(prev, base);
  const reg = register(prev, cands, now, week);
  const entries = reg.state.entries;
  const journal: JournalLine[] = [...reg.journal];
  const byId = new Map(cands.map((c) => [c.id, c]));

  const ev = new Map<string, Evidence>();
  for (const e of Object.values(entries)) {
    const c = byId.get(e.id);
    if (c) ev.set(e.id, evidence(gate, c, e.registeredAt, e.parent ? byId.get(e.parent) : undefined));
  }

  const evaluatedSlices = [...new Set([...(prev.evaluatedSlices ?? []), ...ev.keys()])];
  const trials = evaluatedSlices.length;

  // Weekly loss cap: a new week lifts last week's pauses; a live slice down
  // its cap on this week's bets since going live pauses for the rest of it.
  for (const e of Object.values(entries)) {
    if (e.pausedWeek !== undefined && e.pausedWeek !== week) delete e.pausedWeek;
    if (e.status !== "active" || e.pausedWeek !== undefined) continue;
    const c = byId.get(e.id);
    const lost = (c?.bets ?? []).filter((b) => b.week === week && b.at >= e.activatedAt!).reduce((a, b) => a + b.net, 0);
    if (lost <= -gate.weeklyLossCap) {
      e.pausedWeek = week;
      e.pauses = [...(e.pauses ?? []), { week, at: now }];
      journal.push({ at: now, week, kind: "rolled back", id: e.id, text: `Paused ${e.label} for the rest of week ${week}: down ${r2(-lost)}u this week, past its ${gate.weeklyLossCap}u cap. It bets again next week unless the rollback test drops it first.` });
    }
  }

  let rolled = 0;
  // Probation: up to full stake at the real bar, out once it is losing overall.
  for (const e of Object.values(entries)) {
    if (e.status !== "active" || !e.probation || e.probation.until) continue;
    const x = ev.get(e.id);
    if (!x) continue;
    if (x.t < 0) {
      Object.assign(e, { status: "rolled-back", endedAt: now, endedWeek: week, reason: `on probation and below even since registering: ${x.games} games, ${x.units}u, t ${x.t}` });
      journal.push({ at: now, week, kind: "rolled back", id: e.id, text: `Rolled back ${e.label}: ${e.reason}.` });
      rolled++;
    } else if (x.ready) {
      e.probation = { ...e.probation, until: now };
      e.promotion = { t: x.t, trials };
      journal.push({ at: now, week, kind: "activated", id: e.id, text: `Promoted ${e.label} to full stake: ${x.bets} bets over ${x.games} games, ${x.units >= 0 ? "+" : ""}${x.units}u, t ${x.t} (bar ${gate.minT}).` });
    }
  }
  for (const e of Object.values(entries)) {
    if (e.status !== "active") continue;
    const c = byId.get(e.id);
    if (!c) continue;
    const since = evidence(gate, c, e.activatedAt!);
    if (since.games >= gate.rollbackGames && since.t <= -gate.rollbackT) {
      Object.assign(e, { status: "rolled-back", endedAt: now, endedWeek: week, reason: `lost since going live: ${since.games} games, ${since.units}u, t ${since.t}` });
      journal.push({ at: now, week, kind: "rolled back", id: e.id, text: `Rolled back ${e.label}: ${e.reason}.` });
      rolled++;
    }
  }

  // Retire a collecting slice that has its games and weeks and loses as surely as a live one must win
  // (t at or below minus the go-live bar). It keeps being graded and comes back once it is back to even.
  let retired = 0;
  for (const e of Object.values(entries)) {
    const x = ev.get(e.id);
    if (!x) continue;
    if (e.status === "collecting" && x.games >= gate.minGames && x.weeks >= gate.minWeeks && x.t <= -gate.minT) {
      Object.assign(e, { status: "retired", endedAt: now, endedWeek: week, reason: `lost over ${x.games} games, ${x.weeks} weeks: ${x.units}u, t ${x.t}` });
      journal.push({ at: now, week, kind: "retired", id: e.id, text: `Retired ${e.label}: ${e.reason}. Still graded; it comes back if it climbs to even.` });
      retired++;
    } else if (e.status === "retired" && x.t >= 0) {
      e.status = "collecting";
      delete e.endedAt;
      delete e.endedWeek;
      delete e.reason;
      journal.push({ at: now, week, kind: "registered", id: e.id, text: `Brought back ${e.label}: back to even (${x.units}u, t ${x.t}), collecting again.` });
    }
  }

  // One live slice per section: extra live ones (from before this rule) step down, strongest stays.
  const tOf = (e: Entry) => ev.get(e.id)?.t ?? -Infinity;
  const stepDown = (e: Entry, why: string) => {
    e.stints = [...(e.stints ?? []), { from: e.activatedAt!, to: now, ...(e.probation ? { probation: e.probation } : {}) }];
    e.status = "collecting";
    delete e.activatedAt;
    delete e.activation;
    delete e.promotion;
    delete e.probation;
    delete e.pausedWeek;
    journal.push({ at: now, week, kind: "rolled back", id: e.id, text: `Stepped down ${e.label}: ${why}. Back to collecting; it can win the slot back.` });
  };
  const live = Object.values(entries).filter((e) => e.status === "active").sort((a, b) => tOf(b) - tOf(a));
  for (const e of live.slice(1)) stepDown(e, `only the best slice stakes, and ${live[0].label} is stronger (t ${tOf(live[0])} vs ${tOf(e)})`);
  let cur: Entry | undefined = live[0];
  // gate.maxNew is per section week, however many reviews the week has.
  let budget = Math.max(0, gate.maxNew - Object.values(entries).filter((e) => e.activeWeek === week).length);
  let activated = 0;
  const top = Object.values(entries)
    .filter((e) => e.status === "collecting" && ev.get(e.id)?.ready)
    .sort((a, b) => tOf(b) - tOf(a))[0];
  if (top && budget > 0 && (!cur || tOf(top) >= tOf(cur) + REPLACE_MARGIN)) {
    if (cur) stepDown(cur, `${top.label} beats it (t ${tOf(top)} vs ${tOf(cur)}, needs +${REPLACE_MARGIN})`);
    const x = ev.get(top.id)!;
    Object.assign(top, { status: "active", activatedAt: now, activeWeek: week, activation: { trials, t: x.t, games: x.games, bets: x.bets, units: x.units } });
    delete top.endedAt;
    delete top.endedWeek;
    journal.push({ at: now, week, kind: "activated", id: top.id, text: `Activated ${top.label}: ${x.bets} bets over ${x.games} games, ${x.units >= 0 ? "+" : ""}${x.units}u, t ${x.t}. Bets in it are marked from now on.${cur ? ` It replaces ${cur.label} as the section's one live slice.` : ""}` });
    cur = top;
    budget--;
    activated++;
  }
  // Probation: every check passes except t and parent, and those clear the probation bars. Only when the section has no live slice.
  const pb = gate.probation;
  if (pb && !cur && budget > 0) {
    const early = Object.values(entries)
      .filter((e) => {
        const x = ev.get(e.id);
        return e.status === "collecting" && x && !x.ready && x.checks.every((c) => c.pass || ((c.name === "t" || c.name === "parent") && c.trial));
      })
      .sort((a, b) => tOf(b) - tOf(a))[0];
    if (early) {
      const x = ev.get(early.id)!;
      Object.assign(early, { status: "active", activatedAt: now, activeWeek: week, activation: { trials, t: x.t, games: x.games, bets: x.bets, units: x.units }, probation: { stake: pb.stake } });
      journal.push({ at: now, week, kind: "activated", id: early.id, text: `Activated ${early.label} at ${pb.stake}u (probation): ${x.bets} bets over ${x.games} games, ${x.units >= 0 ? "+" : ""}${x.units}u, t ${x.t}. Full stake at t ${gate.minT}; stops if t falls below 0.` });
      activated++;
    }
  }

  const collecting = Object.values(entries).filter((e) => e.status === "collecting");
  const best = collecting.map((e) => ev.get(e.id)).filter((x): x is Evidence => !!x && x.games > 0).sort((a, b) => b.t - a.t)[0];
  journal.push({
    at: now,
    week,
    kind: "review",
    text: `Reviewed ${Object.keys(entries).length} slices: ${Object.values(entries).filter((e) => e.status === "active").length} active, ${collecting.length} collecting${activated ? `, ${activated} activated` : ""}${rolled ? `, ${rolled} rolled back` : ""}${retired ? `, ${retired} retired` : ""}.${
      best ? ` Closest: ${entries[best.id].label} (${best.checks.filter((c) => !c.pass).map((c) => c.note).join("; ") || "ready"}).` : " No games since registration yet."
    }`,
  });
  // The learner's own slices, proposed from the evidence and registered now (their sample starts now).
  let state: SectionState = { ...prev, entries, evaluatedSlices, sliceTrials: trials, lastReviewAt: now, lastReviewWeek: week, ...(slate ? { lastReviewSlate: slate } : {}) };
  const combos = proposeCombos(gate, state, base, ev, now);
  if (combos.length) {
    state = { ...state, generated: [...(state.generated ?? []), ...combos] };
    state = register(state, expand(state, base), now, week).state;
    journal.push({ at: now, week, kind: "registered", text: `Proposed ${combos.length} combined slice${combos.length > 1 ? "s" : ""}: ${combos.map((c) => c.label).join("; ")}. Each counts games from today and must beat the slice it narrows.` });
  }
  // Staking: the switch rule on the section's widest slice (staking.ts). Only staked bets use it.
  const base0 = stakingBase(base);
  if (base0) {
    const d = decideScheme(base0.bets, prev.stake?.scheme ?? "flat");
    if (d.changed) {
      state = { ...state, stake: { scheme: d.scheme, at: now, why: d.why } };
      journal.push({ at: now, week, kind: "staking", id: `stake:${d.scheme}`, text: `Stakes now ${SCHEME[d.scheme].label.toLowerCase()}: ${d.why}.` });
    }
  }
  return { state, journal, evidence: ev };
}

/** Active ids, for marking this week's bets. A paused slice marks none. */
export const activeIds = (s: SectionState) => Object.values(s.entries).filter((e) => e.status === "active" && e.pausedWeek === undefined).map((e) => e.id);

// ------------------------------------------------------------------ gates

/**
 * Props (NFL and NBA). About 50 slices per section are checked at once, so
 * the t bar is the one-sided 97.5% value (1.96), not Picks' 1.645. It was 2.33
 * (99%) until 2026-11-12; Jack lowered it because a real 3-5% edge needs about
 * 2,000 bets at 2.33, years for a low-volume slice. Cost, accepted: about 1 in 40
 * no-edge slices passes by luck (about 7 of ~270) until rollback catches it.
 * 30 games over 3 weeks and 100 bets, the same sample sizes Picks used.
 */
export const PROPS_GATE: Gate = {
  minGames: 30,
  minWeeks: 3,
  minBets: 100,
  minWins: 0,
  minT: 1.96,
  minPairedT: 1.645,
  maxNew: 2,
  ddSd: 3,
  ddSlack: 2,
  moveMin: 20,
  rollbackGames: 20,
  rollbackT: 1.645,
  weeklyLossCap: 10,
};

/**
 * First TD at Kalshi's ask. One event per game and long prices: most bets
 * lose and a single +900 hit swings a slice, so it needs twice the games,
 * four weeks, and 12 actual winners before any t means anything. Only games
 * with saved Kalshi prices count. One activation per review.
 */
export const FTD_GATE: Gate = {
  minGames: 60,
  minWeeks: 4,
  minBets: 60,
  minWins: 12,
  minT: 1.96,
  minPairedT: 1.645,
  maxNew: 1,
  ddSd: 3,
  ddSlack: 5,
  moveMin: 20,
  rollbackGames: 30,
  rollbackT: 1.645,
  // Long prices lose 1u at a time for weeks between hits; a tighter cap would pause on ordinary variance.
  weeklyLossCap: 15,
};

/**
 * NBA First Basket: FTD_GATE's samples (one market per game, long prices),
 * but t 1.645 and a 0.25u probation from t 1.0 (Jack, 2026-11-13: at 1.96 a
 * real edge on these prices takes seasons). NFL First TD and Lottos keep FTD_GATE.
 */
export const FB_GATE: Gate = { ...FTD_GATE, minT: 1.645, probation: { minT: 1, stake: 0.25, minPairedT: 0 } };

/**
 * NFL Anytime TD at DraftKings' price. Prices run -200 to +600, between props
 * and first TD, and a game has 10 to 20 bets that move together (a shootout
 * lifts every over), so it takes the props sample sizes plus 25 actual winners.
 */
export const ATTD_GATE: Gate = {
  minGames: 30,
  minWeeks: 3,
  minBets: 100,
  minWins: 25,
  // Jack, 2026-11-13: long prices need years at 1.96, so 1.645 (about 1 in 20
  // no-edge slices pass by luck) with a 0.25u probation from t 1.0.
  minT: 1.645,
  probation: { minT: 1, stake: 0.25 },
  minPairedT: 1.645,
  maxNew: 2,
  ddSd: 3,
  ddSlack: 3,
  moveMin: 20,
  rollbackGames: 20,
  rollbackT: 1.645,
  weeklyLossCap: 10,
};

/**
 * Our college model's edge hunt (lib/models/cfb/track.ts): one spread or
 * total bet per game per slice at -110, so bets equal games. Picks' sample
 * (30 games over 3 weeks) with the props t bar (1.96), since about 14 slices
 * plus the learner's combinations are checked at once. One activation per review.
 */
export const CFB_MODEL_GATE: Gate = {
  minGames: 30,
  minWeeks: 3,
  minBets: 30,
  minWins: 0,
  minT: 1.96,
  minPairedT: 1.645,
  maxNew: 1,
  ddSd: 3,
  ddSlack: 3,
  moveMin: 20,
  rollbackGames: 20,
  rollbackT: 1.645,
  weeklyLossCap: 10,
};

/**
 * Our college basketball model's slices (lib/models/cbb/learn.ts). A full
 * slate is 50 to 150 priced games a night, so the sample bar is games, not
 * weeks: 150 games over 3+ weeks, with the props t bar (1.96) since about 21
 * slices plus the learner's combinations are checked at once. A refinement
 * must beat its parent (paired t 1.645). One activation per review.
 */
export const CBB_MODEL_GATE: Gate = {
  minGames: 150,
  minWeeks: 3,
  minBets: 150,
  minWins: 0,
  minT: 1.96,
  minPairedT: 1.645,
  maxNew: 1,
  ddSd: 3,
  ddSlack: 3,
  moveMin: 50,
  rollbackGames: 60,
  rollbackT: 1.645,
  weeklyLossCap: 15,
};

// ------------------------------------------------------------------- views

export interface EntryView extends Omit<Entry, "status"> {
  status: ViewStatus;
  /** Evidence since it registered, judged against the gate. */
  ev?: Evidence;
  /** Record since it went live (active or rolled back). */
  live?: { bets: number; w: number; l: number; p: number; units: number; games: number };
}

export interface SectionView {
  section: string;
  gate: Gate;
  lastReviewAt?: string;
  lastReviewWeek?: number;
  entries: EntryView[];
  journal: JournalLine[];
  /** Every staking scheme on the section's widest slice (absent when no saved chance to size by). */
  staking?: StakingTable;
  /**
   * The Bet Record (Jack, 2026-11-05): real bets only, the plays live slices
   * staked, each once (liveBets), from the day the first slice went live.
   * Kept apart from "Every edge". 0 bets until something goes live.
   */
  record: BetRecord;
}

export interface BetRecord {
  bets: number;
  w: number;
  l: number;
  p: number;
  units: number;
  /** When the first slice went live (absent when none has). */
  since?: string;
}

/** What a page shows for a section, computed fresh from the saved state and today's data. */
export function sectionView(gate: Gate, s: SectionState, base: Candidate[], journal: JournalLine[]): SectionView {
  const cands = expand(s, base);
  const byId = new Map(cands.map((c) => [c.id, c]));
  // A slice whose definition was retired never gathers evidence again; only a live one (its record) stays in view.
  const entries = Object.values(s.entries).filter((e) => byId.has(e.id) || e.activatedAt || e.stints?.length).map((e): EntryView => {
    const c = byId.get(e.id);
    const status: ViewStatus = e.status === "active" && e.pausedWeek !== undefined ? "paused" : e.status;
    if (!c) return { ...e, status };
    const ev = evidence(gate, c, e.registeredAt, e.parent ? byId.get(e.parent) : undefined);
    const wins = liveWindows(e);
    if (!wins.length) return { ...e, status, ev };
    const bets = c.bets.filter((b) => wins.some((w) => b.at >= w.from && (!w.to || b.at < w.to)));
    const w = bets.filter((b) => b.net > 0).length;
    const l = bets.filter((b) => b.net < 0).length;
    return { ...e, status, ev, live: { bets: bets.length, w, l, p: bets.length - w - l, units: r2(bets.reduce((a, b) => a + b.net, 0)), games: new Set(bets.map((b) => b.game)).size } };
  });
  const sb = stakingBase(base);
  const staking = sb ? stakingTable(sb, s.stake?.scheme ?? "flat", s.stake?.at) : undefined;
  const placed = liveBets(s, base);
  const w = placed.filter((b) => b.net > 0).length;
  const l = placed.filter((b) => b.net < 0).length;
  const since = Object.values(s.entries).flatMap((e) => liveWindows(e).map((w) => w.from)).sort()[0];
  const record: BetRecord = { bets: placed.length, w, l, p: placed.length - w - l, units: r2(placed.reduce((a, b) => a + b.net, 0)), ...(since ? { since } : {}) };
  return { section: s.section, gate, lastReviewAt: s.lastReviewAt, lastReviewWeek: s.lastReviewWeek, entries, journal, record, ...(staking ? { staking } : {}) };
}

/**
 * Bets that counted while a slice was live, for money charts: each bet once
 * even when several live slices keep it (one bet is placed, audit 2026-11-02),
 * and none from a paused stretch (a pause lasts to the end of its week).
 */
export function liveBets(s: SectionState, base: Candidate[]): Bet[] {
  const byId = new Map(expand(s, base).map((c) => [c.id, c]));
  const keyed = new Map<string, Bet>();
  const out: Bet[] = [];
  for (const e of Object.values(s.entries)) {
    const wins = liveWindows(e);
    if (!wins.length) continue;
    for (const b of byId.get(e.id)?.bets ?? []) {
      if (b.carried) continue;
      const w = wins.find((w) => b.at >= w.from && (!w.to || b.at < w.to));
      if (!w) continue;
      if ((e.pauses ?? []).some((p) => b.week === p.week && b.at >= p.at)) continue;
      // Probation bets count at their stake (net is per 1u risked).
      const stake = stakeAt({ probation: w.probation }, b.at);
      const bet = stake === 1 ? b : { ...b, net: r2(b.net * stake) };
      // Only bets with an identity can be matched across slices; unkeyed ones always count (two different -1u bets in one game look alike).
      // A keyed bet in two live slices is one bet, at the bigger stake.
      if (!b.key) out.push(bet);
      else if (!keyed.has(b.key) || Math.abs(keyed.get(b.key)!.net) < Math.abs(bet.net)) keyed.set(b.key, bet);
    }
  }
  return [...out, ...keyed.values()];
}
