import type { Metadata } from "next";
import Link from "next/link";
import { redisStore } from "@/lib/picks/learning/store";
import { loadActivePolicy } from "@/lib/picks/policy-store";
import { sourceState, suInForce, type PicksPolicy, type Source } from "@/lib/picks/policy";
import { getNbaPicksView } from "@/lib/picks/nba-track-store";
import { loadSection } from "@/lib/learning/store";
import { PROPS_SECTION } from "@/lib/props/learn";
import { OUR_SECTION } from "@/lib/models/learn";
import { SECTIONS } from "@/lib/models/sections";
import { CFB_SECTION } from "@/lib/models/cfb/track";
import { CBB_SECTION } from "@/lib/models/cbb/learn";
import { cbbSeason } from "@/lib/models/cbb/store";
import { nbaSeasonOfDate } from "@/lib/props/parse";
import { luckCheck } from "@/lib/learning/luck";
import type { Entry, SectionState } from "@/lib/learning/engine";
import type { ReviewState } from "@/lib/picks/learning/review";
import { pemWeeks } from "@/lib/picks/pem";
import { harrisWeeks } from "@/lib/picks/harris";
import { usableWeeks, type UsableWeeks } from "@/lib/picks/source-weeks";
import { harrisCbbDays } from "@/lib/models/cbb/harris-store";
import { davidCbbDays } from "@/lib/models/cbb/david-store";
import { samCbbDays } from "@/lib/models/cbb/sam-store";
import { usableDays } from "@/lib/models/cbb/harris";
import { whenEt } from "../picks/ui";
import { PageHead, Section, Row as StatusRow, Chip, Disclosure, Num } from "@/components/hh/ui";
import s from "../picks/picks.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Learning · Hobby Hub",
  description: "Every Picks and Props section, its own evidence, and where its self-improving loop stands.",
};

// One page that accounts for every section: which loop it runs on, what is
// live, what is collecting, when it last reviewed. Read-only.

const seasonOf = (d: Date) => (d.getUTCMonth() < 7 ? d.getUTCFullYear() - 1 : d.getUTCFullYear());
const SU_LABEL: { [k: string]: string } = { avg: "models' average", sam: "Sam's winner", david: "David's winner", vegas: "Vegas favorite", ours: "our model's winner" };

interface Row {
  name: string;
  loop: string;
  live: React.ReactNode;
  collecting: string;
  last: string | null;
  href: string;
  waiting?: boolean;
  /** Outside sources: weeks (or days, for CBB) the review can use (verified sheets) of those on file. */
  usable?: { usable: number; total: number; missing: (number | string)[]; unit?: "week" | "day" };
}

function picksMarket(state: ReviewState | null, policy: PicksPolicy, league: "nfl" | "cfb", market: "ats" | "ou" | "su"): Pick<Row, "live" | "collecting" | "last"> {
  const ds = (state?.decisions ?? []).filter((d) => d.id.startsWith(`${league}:`) && (market === "su" ? d.id.includes(":su:") : market === "ou" ? d.id.includes(":ou:") : !d.id.includes(":su:") && !d.id.includes(":ou:") && !d.id.includes(":mkt:")));
  const count = (v: string) => ds.filter((d) => d.verdict === v).length;
  const live =
    market === "su"
      ? `Method in force: ${SU_LABEL[suInForce(policy, league)] ?? suInForce(policy, league)}`
      : market === "ou"
        ? (policy.totalsCandidates ?? []).filter((x) => x.startsWith(`${league}:`)).length
          ? `Agreement plus ${(policy.totalsCandidates ?? []).filter((x) => x.startsWith(`${league}:`)).map((x) => x.split(":")[1]).join(", ")}`
          : "Agreement cut only"
        : policy.atsCandidates.filter((x) => x.startsWith(`${league}:`)).length
          ? `Built-in cuts plus ${policy.atsCandidates.filter((x) => x.startsWith(`${league}:`)).length} activated`
          : "Built-in cuts only";
  return {
    live,
    collecting: ds.length ? `${count("retain")} collecting${count("reject") ? `, ${count("reject")} rejected` : ""}${count("report") ? `, ${count("report")} report only` : ""}` : "Registers at the next review",
    last: state?.lastReviewAt ?? null,
  };
}

const STATE_TEXT = { out: "Not used", cuts: "Its agreement cuts can be the rule; no veto", veto: "Veto: a college rule bet it disagrees with is skipped" } as const;

function sourceRow(state: ReviewState | null, policy: PicksPolicy, src: Source): Pick<Row, "live" | "collecting" | "last"> {
  const d = state?.decisions?.find((x) => x.id === `cfb:source:${src}`);
  return {
    live: STATE_TEXT[sourceState(policy, src)],
    collecting: d ? d.why : "Registers at the next review",
    last: state?.lastReviewAt ?? null,
  };
}

function LuckBadge({ snapshot }: { snapshot?: { t: number; trials?: number } }) {
  if (!snapshot?.trials) return null;
  const { t, trials } = snapshot;
  const { bar, cleared } = luckCheck(t, trials);
  return <Chip>{cleared ? "clears" : "below"} luck bar (t {t.toFixed(2)} vs {bar.toFixed(2)} over {trials} {trials === 1 ? "try" : "tries"})</Chip>;
}

function liveSlices(entries: Entry[], fallback: string) {
  const live = entries.filter((e) => e.status === "active");
  return <>
    {live.length ? live.map((e, i) => (
      <span key={e.id}>{i > 0 && "; "}{e.label} <LuckBadge snapshot={e.promotion ?? e.activation} /></span>
    )) : fallback}
    {entries.map((e) => e.sharpen?.luck && (
      <span key={e.id} className="mt-1 block">
        <span className="text-hh-muted">Kept cut{e.status !== "active" && ` on ${e.label}`}: </span>
        {e.sharpen.label} <LuckBadge snapshot={e.sharpen.luck} />
      </span>
    ))}
  </>;
}

function engineRow(st: SectionState): Pick<Row, "live" | "collecting" | "last"> {
  const es = Object.values(st.entries);
  const back = es.filter((e) => e.status === "rolled-back").length;
  return {
    live: liveSlices(es, "Nothing live yet"),
    collecting: es.length ? `${es.filter((e) => e.status === "collecting").length} collecting${back ? `, ${back} rolled back` : ""}` : "Registers at its next scheduled run",
    last: st.lastReviewAt ?? null,
  };
}

export default async function LearningPage() {
  const season = seasonOf(new Date());
  const nbaSeason = nbaSeasonOfDate(new Date());
  const [state, policy, nba, nflProps, ourNbaProps, ourFb, ourNflProps, ourFtd, attd, lotto, kotc, cfbModel, cbbModel, pemOnFile, harrisOnFile, harrisCbbOnFile, davidCbbOnFile, samCbbOnFile] = await Promise.all([
    redisStore.state().catch(() => null),
    loadActivePolicy(),
    getNbaPicksView().catch(() => null),
    loadSection(PROPS_SECTION.nfl, season),
    loadSection(OUR_SECTION.nbaProps, nbaSeason),
    loadSection(OUR_SECTION.nbaFirstBasket, nbaSeason),
    loadSection(OUR_SECTION.nflProps, season),
    loadSection(OUR_SECTION.nflFirstTd, season),
    loadSection(SECTIONS.nflAttd, season),
    loadSection(SECTIONS.nbaLotto, nbaSeason),
    loadSection(SECTIONS.nbaKotc, nbaSeason),
    loadSection(CFB_SECTION, season),
    loadSection(CBB_SECTION, cbbSeason(new Date())),
    pemWeeks(season),
    harrisWeeks(season),
    harrisCbbDays(cbbSeason(new Date())),
    davidCbbDays(cbbSeason(new Date())),
    samCbbDays(cbbSeason(new Date())),
  ]);
  const usable: { pem: UsableWeeks; harris: UsableWeeks } = { pem: usableWeeks(pemOnFile), harris: usableWeeks(harrisOnFile) };
  // John Harris's CBB slices live in the CBB section; his row reports them apart.
  const harrisCbb = Object.values(cbbModel.entries).filter((e) => e.id.startsWith("cbb:harris"));
  // David Sasser's CBB slices too (cbb:david*), from Nov 12.
  const davidCbb = Object.values(cbbModel.entries).filter((e) => e.id.startsWith("cbb:david"));
  // Sam's CBB slices (cbb:sam*), from Nov 25.
  const samCbb = Object.values(cbbModel.entries).filter((e) => e.id.startsWith("cbb:sam"));
  // David's slices only: the NFL props section also holds Sam's, no longer shown (paywalled 2026-10-21).
  const davidOnly = { ...nflProps, entries: Object.fromEntries(Object.entries(nflProps.entries).filter(([id]) => (id.startsWith("dplay:") || id.startsWith("dboard:")) && !id.includes("sam"))) };
  const PICKS = "Picks review: 7am ET after each slate (Fri, Sun, Mon, Tue), one change per part per week, paired t 1.645 vs the parent or method in force, 30+ games over 3+ weeks, CLV and drawdown checks, rollback";
  const ENGINE = "Shared engine: reviewed after every slate, new live slices capped per week, judged per game, t 1.96, refinements must beat their parent, rollback";
  const nbaCount = (m: string) => (nba?.hyps ?? []).filter((h) => h.id.startsWith(`${m}:`));
  const nbaRow = (m: "ats" | "ou"): Pick<Row, "live" | "collecting" | "last"> => ({
    live: nbaCount(m).filter((h) => h.status === "active").length ? `Core cuts plus ${nbaCount(m).filter((h) => h.status === "active").map((h) => h.label).join(", ")}` : "Core cuts only",
    collecting: `${nbaCount(m).filter((h) => h.status === "collecting").length} collecting; no stakes until the go-live gate clears`,
    last: nba?.lastReviewAt ?? null,
  });

  const groups: { title: string; rows: Row[] }[] = [
    {
      title: "Football picks",
      rows: (["nfl", "cfb"] as const).flatMap((l) => {
        const L = l === "nfl" ? "NFL" : "CFB";
        const base = l === "nfl" ? "/picks" : "/picks/cfb";
        return [
          { name: `${L} spreads`, loop: PICKS, href: `${base}?v=research`, ...picksMarket(state, policy, l, "ats") },
          { name: `${L} totals`, loop: PICKS, href: `${base}?m=ou&v=research`, ...picksMarket(state, policy, l, "ou") },
          { name: `${L} straight up`, loop: `${PICKS} (+1 right, −1 wrong per game)`, href: `${base}?m=su&v=research`, ...picksMarket(state, policy, l, "su") },
        ];
      }),
    },
    {
      title: "Outside sources (college)",
      rows: (["pem", "harris"] as const).map((src) => ({
        name: src === "pem" ? "PEM (@FansOfCFB)" : "John Harris (@jhnhrris)",
        loop: "Picks review: does skipping the rule bets it disagrees with gain? Gain at t 1.645 over 30+ bets and 3+ weeks adds it as a veto; a loss on the same bar drops it. Retested from every switch.",
        href: "/picks/cfb?v=research",
        usable: usable[src],
        ...sourceRow(state, policy, src),
      })),
    },
    {
      title: "Our college models",
      rows: [
        {
          name: "CFB spreads and totals (our ratings model)",
          loop: "Shared engine, college model gate: paper bets at -110 on its own slices (edge size, home or road, favorite or dog, conference, line move, totals) and the learner's combinations; 30+ games over 3+ weeks at t 1.96, must beat its parent, rollback. Judged as a source; nothing staked",
          href: "/picks/cfb?v=research",
          ...engineRow(cfbModel),
        },
        {
          name: "CBB spreads and totals (our blended rating)",
          loop: "Shared engine, college hoops gate: paper bets at the saved price on its own slices and the learner's combinations; 150+ games and 150+ bets over 3+ weeks at t 1.96, must beat its parent, rollback. Nothing staked; every slice started 0-0 on opening night (Nov 3)",
          href: "/picks/cbb?v=log",
          ...engineRow(cbbModel),
        },
      ],
    },
    {
      title: "Outside sources (college hoops)",
      rows: [
        {
          name: "John Harris (CBB, his website)",
          loop: "Shared engine, same college hoops gate as our slices: his side against our saved line, our side when he agrees or disagrees, his 3+ and 5+ point edges and his Trigger flag, each a paper bet at the saved price on games after it registered, using only his last read before tip. Nothing staked until a slice clears the gate.",
          href: "/picks/cbb?v=research",
          usable: { ...usableDays(harrisCbbOnFile), unit: "day" as const },
          live: liveSlices(harrisCbb, "Not used on any bet"),
          collecting: harrisCbb.length ? `${harrisCbb.filter((e) => e.status === "collecting").length} of ${harrisCbb.length} slices collecting` : "Registers at the next CBB review",
          last: cbbModel.lastReviewAt ?? null,
        },
        {
          name: "David Sasser (CBB, his website)",
          loop: "Shared engine, same college hoops gate: his side and his total against our saved line, his 3+ and 5+ point edges, our side and our total when he agrees or disagrees, and his side when Harris agrees, each a paper bet at the saved price on games after it registered, using only his last read before tip. His page shows today only, so the pulse saves it every 25 minutes. Nothing staked until a slice clears the gate.",
          href: "/picks/cbb?v=research",
          usable: { ...usableDays(davidCbbOnFile), unit: "day" as const },
          live: liveSlices(davidCbb, "Not used on any bet"),
          collecting: davidCbb.length ? `${davidCbb.filter((e) => e.status === "collecting").length} of ${davidCbb.length} slices collecting` : "Registers at the next CBB review",
          last: cbbModel.lastReviewAt ?? null,
        },
        {
          name: "Sam (CBB, his website)",
          loop: "Shared engine, same college hoops gate: his side and his total against our saved line, his 3+ and 5+ point edges, our side and our total when he agrees or disagrees, and his side when David or Harris agrees, each a paper bet at the saved price on games after it registered, using only his last read before tip. His page shows today only, so the pulse saves it every 25 minutes. Nothing staked until a slice clears the gate.",
          href: "/picks/cbb?v=research",
          usable: { ...usableDays(samCbbOnFile), unit: "day" as const },
          live: liveSlices(samCbb, "Not used on any bet"),
          collecting: samCbb.length ? `${samCbb.filter((e) => e.status === "collecting").length} of ${samCbb.length} slices collecting` : "Registers at the next CBB review",
          last: cbbModel.lastReviewAt ?? null,
        },
      ],
    },
    {
      title: "Public betting and line moves (report only)",
      rows: (["nfl", "cfb"] as const).map((l) => {
        const ds = (state?.decisions ?? []).filter((d) => d.id.startsWith(`${l}:mkt:`));
        return {
          name: `${l === "nfl" ? "NFL" : "CFB"}: reverse line moves, public side, sharp money`,
          loop: "Picks review: does skipping the rule bets each signal flags gain? Splits from Action Network's public feed, saved with every pregame snapshot since Oct 21. Report only: nothing changes a bet until Jack says so.",
          href: l === "nfl" ? "/picks?v=research" : "/picks/cfb?v=research",
          live: "Not used on any bet",
          collecting: ds.length ? ds.map((d) => `${d.id.split(":mkt:")[1]}: ${d.why}`).join(" · ") : "Registers at the next review",
          last: state?.lastReviewAt ?? null,
        };
      }),
    },
    {
      title: "NBA picks",
      rows: [
        { name: "NBA spreads", loop: "NBA review: games are daily, so evidence grows every night; the review runs daily after each night's games with one change per market a week, Picks criteria on NBA games only, own limits", href: "/picks/nba?v=research", ...nbaRow("ats") },
        { name: "NBA totals", loop: "NBA review: games are daily, so evidence grows every night; the review runs daily after each night's games with one change per market a week, Picks criteria on NBA games only, own limits", href: "/picks/nba?m=ou&v=research", ...nbaRow("ou") },
        {
          name: "NBA straight up",
          loop: "Record only",
          live: "Sam's winner is graded every game",
          collecting: "No loop: nothing uses an NBA straight-up pick (no pool, no moneyline bets). Gets one if that changes.",
          last: null,
          href: "/picks/nba?v=results",
          waiting: true,
        },
      ],
    },
    {
      title: "Props",
      rows: [
        { name: "NFL player props (our model)", loop: ENGINE, href: "/props?v=results", ...engineRow(ourNflProps) },
        { name: "NFL first TD (our model)", loop: "Shared engine, First TD gate: 60 games over 4 weeks, 12+ winners at Kalshi's ask, t 1.96", href: "/props?m=ftd&v=results", ...engineRow(ourFtd) },
        { name: "NFL player props (David)", loop: ENGINE, href: "/props?v=research", ...engineRow(davidOnly) },
        { name: "NBA player props (our model)", loop: `${ENGINE}. Games are daily and graded overnight; the cap on new live slices runs Monday to Sunday`, href: "/props?m=nba&v=results", ...engineRow(ourNbaProps) },
        { name: "NBA first basket (our model)", loop: "Shared engine, First Basket gate: 60 games over 4 weeks, 12+ winners at DraftKings' price; live at 0.25u from t 1.0, full stake at t 1.645, stops below t 0", href: "/props?m=fb&v=results", ...engineRow(ourFb) },
        { name: "NFL anytime TD (our model)", loop: "Shared engine, Anytime TD gate: 30+ games over 3+ weeks, 100+ bets and 25+ winners; live at 0.25u from t 1.0, full stake at t 1.645, stops below t 0. A live slice's players are marked as bets", href: "/props?m=attd&v=log", ...engineRow(attd) },
        { name: "NBA lottos (our model)", loop: "Shared engine, long-price gate: 60+ games over 4+ weeks, 12+ winners. A live slice's rungs, or the nightly ticket, are marked as bets", href: "/props?m=lotto&v=log", ...engineRow(lotto) },
        { name: "NBA King of the Court (our model)", loop: `${ENGINE}. Judged per night; a live slice marks the tagged props of our top N as bets`, href: "/props?m=kotc&v=log", ...engineRow(kotc) },
      ],
    },
  ];

  return (
    <main className={s.page}>
      <div className="mx-auto flex w-full min-w-0 max-w-[1104px] flex-col gap-8">
        <header className="flex flex-col gap-4">
          <PageHead title="Learning" sub="Each section learns from its own games and goes live only after clearing its bar." aside={<Num>{`Every section · ${season}`}</Num>} />
          <Disclosure summary="How learning works">
          <p className={s.p}>
            Each section learns from its own games only: an NFL totals edge never borrows from college spreads, and NBA props never borrow from NFL props. The rules are
            the same everywhere: a change is tested on games after it was first tracked, goes live only when it clears its section&apos;s bar, and is rolled back if it
            loses after that.
          </p>
          </Disclosure>
          <Link href="/sharpen" className="flex min-h-11 items-center justify-between gap-4 border-b border-hh-line py-3 text-hh-accent-ink">
            <span className={s.navBtnText}>
              <b>Sharpen</b>
              <span>Each slate, every slice is checked for a version that makes as much or more on fewer bets</span>
            </span>
            <span className={s.navBtnArrow} aria-hidden>
              →
            </span>
          </Link>
          <Link href="/learning/forecast" className="flex min-h-11 items-center justify-between gap-4 border-b border-hh-line py-3 text-hh-accent-ink">
            <span className={s.navBtnText}>
              <b>Go-live forecast</b>
              <span>When each slice meets its sample, and its chance of going live this season</span>
            </span>
            <span className={s.navBtnArrow} aria-hidden>
              →
            </span>
          </Link>
        </header>
        {groups.map((g) => (
          <Section key={g.title} label={g.title}>
            {g.rows.map((r) => {
              return (
                <StatusRow key={r.name} className="!block">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={r.href} className="font-semibold text-hh-ink hover:text-hh-accent-ink">{r.name}</Link>
                    {r.waiting && <Chip>not running</Chip>}
                  </div>
                  <p className="mt-1 text-sm text-hh-ink-2"><span className="text-hh-muted">Live: </span>{r.live}</p>
                  {r.usable && (
                    <p className="mt-1 text-sm text-hh-ink-2">
                      <span className="text-hh-muted">{`Usable ${r.usable.unit ?? "week"}s: `}</span>
                      <Num tone={r.usable.total && r.usable.usable < r.usable.total ? "gold" : undefined}>{`${r.usable.usable} of ${r.usable.total}`}</Num>
                      {r.usable.missing.length > 0 && <span className="text-hh-muted">{` · no checked sheet for ${r.usable.unit ?? "week"}${r.usable.missing.length === 1 ? "" : "s"} ${r.usable.missing.join(", ")}`}</span>}
                    </p>
                  )}
                  <Disclosure summary="Rules, testing and latest review">
                    <p>{r.loop}</p>
                    <p className="mt-2"><b>Testing: </b>{r.collecting}</p>
                    <p className="mt-2 text-xs text-hh-muted">{r.last ? `Last review ${whenEt(r.last)}` : r.waiting ? "" : "No review yet"}</p>
                  </Disclosure>
                </StatusRow>
              );
            })}
          </Section>
        ))}
      </div>
    </main>
  );
}
