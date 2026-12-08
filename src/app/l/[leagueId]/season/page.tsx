import Link from "next/link";
import { getLeague } from "@/lib/sleeper/client";
import { profileFromSleeper } from "@/lib/league/detect";
import { readSeasonReview, type SavedSeasonReview } from "@/lib/guillotine/season-review-build";
import type { Route } from "@/lib/guillotine/season-review";
import { Chip, Disclosure, Num, Section, Spotlight, Stat } from "@/components/hh/ui";

// The season review: built once, the first time the daily FAAB job finds our
// guillotine team chopped (season-review-build.ts), then read from Redis here.

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

export default async function SeasonReviewPage({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params;
  const profile = profileFromSleeper(await getLeague(leagueId));
  const saved = await readSeasonReview(leagueId, profile.season);

  if (!saved) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
        <p className="hh-label">{profile.name}</p>
        <h1 className="hh-title mt-2">No season review yet</h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-hh-ink-2">
          The review builds itself the first morning after our team is chopped, or when the league finishes. Until then
          the weekly FAAB guide is the place to look.
        </p>
        <Link
          href={`/l/${leagueId}/faab`}
          className="mt-6 inline-flex min-h-11 items-center rounded-[4px] bg-hh-accent px-4 text-sm font-semibold text-[var(--hh-on-accent)] transition-opacity hover:opacity-90"
        >
          Weekly FAAB guide
        </Link>
      </main>
    );
  }

  return <Review saved={saved} />;
}

function Review({ saved }: { saved: SavedSeasonReview }) {
  const r = saved.review;
  const chop = r.timeline.find((t) => t.chopped);
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-1">
        <p className="hh-label">
          {saved.leagueName} · {saved.season} season review
        </p>
        <h1 className="hh-title">
          {r.choppedWeek === null ? `${ordinal(r.place)} of ${r.teams}` : `Chopped in week ${r.choppedWeek}, ${ordinal(r.place)} of ${r.teams}`}
        </h1>
      </div>

      <div className="mt-6 flex flex-col gap-8">
        <Spotlight label={r.choppedWeek ? `Week ${r.choppedWeek}, the week it ended` : "How it ended"}>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Finish" value={`${ordinal(r.place)}`} sub={`of ${r.teams} teams`} />
            <Stat label="Spent" value={money(r.spent)} sub={`of ${money(r.budget)} on ${r.buys.length} claims`} />
            {chop ? (
              <Stat label="Short by" value={(chop.lowestOther - chop.points).toFixed(1)} sub={`${chop.points} vs ${chop.lowestOther}`} tone="neg" />
            ) : (
              <Stat label="Last week" value={`${r.lastWeek}`} />
            )}
            <Stat label="Money left" value={money(r.lastMoney?.faab ?? chop?.faabLeft ?? 0)} sub="when it ended" />
          </div>
          {r.lastMoney && (
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-hh-ink-2">
              {r.lastMoney.best ? (
                r.lastMoney.wouldHaveSaved ? (
                  <>
                    <span className="font-semibold text-hh-ink">{r.lastMoney.best.name}</span>{" "}went through that week&apos;s waiver run
                    and <Num>{money(r.lastMoney.best.cost)}</Num> would have beaten every other bid. He added{" "}
                    <Num tone="pos">{signed(r.lastMoney.best.added)}</Num> to our lineup that week, more than the{" "}
                    <Num>{r.lastMoney.short}</Num> we needed. That one claim would have saved the season.
                  </>
                ) : (
                  <>
                    The best player we could afford that week ({r.lastMoney.best.name}) would have added{" "}
                    <Num>{signed(r.lastMoney.best.added)}</Num>, short of the <Num>{r.lastMoney.short}</Num> we needed.
                  </>
                )
              ) : (
                <>Nobody in that week&apos;s run was both affordable and an upgrade.</>
              )}
            </p>
          )}
        </Spotlight>

        <Section label="Was there a better route?" aside="Points added to our best lineup, estimates">
          <RouteTable
            caption={`Whole season, weeks ${r.timeline[0]?.week ?? 1} to ${r.lastWeek}`}
            real={{ spent: r.spent, added: r.hindsight.realAdded, result: r.choppedWeek }}
            routes={[r.hindsight]}
          />
          {r.cardRoutes.length > 0 && (
            <RouteTable
              caption={`Following the advisor's card, weeks ${saved.cardWeeks[0]} to ${r.lastWeek}`}
              real={{ spent: null, added: r.cardRoutes[0].realAdded, result: r.choppedWeek }}
              routes={r.cardRoutes}
            />
          )}
          <p className="mt-3 text-xs leading-relaxed text-hh-muted">
            Card routes replay the advisor&apos;s saved cards
            {saved.cardWeeks.length ? ` (weeks ${saved.cardWeeks[0]} to ${r.lastWeek}; none were saved before)` : ""} against the
            real bids, and keep our real claims before that. Hindsight spends the full
            budget on players who really went through waivers, at <Num>$1</Num> over the best rival bid, with no more claims than we
            made. Rival scores stay as they were and roster spots are not counted.
          </p>
          {r.hindsight.buys.length > 0 && (
            <Disclosure summary={`The hindsight buys (${r.hindsight.buys.length})`} className="mt-2">
              <ul className="flex flex-col gap-1">
                {r.hindsight.buys.map((b) => (
                  <li key={`${b.playerId}-${b.week}`} className="flex justify-between gap-3">
                    <span className="truncate text-hh-ink">{b.name}</span>
                    <span className="shrink-0 text-hh-muted">
                      week <Num>{b.week}</Num> · <Num>{money(b.cost)}</Num>
                      {saved.fc[b.playerId] ? <> · FC #<Num>{saved.fc[b.playerId].overallRank}</Num></> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </Section>

        <Section label="Week by week" aside="Chop line = lowest other team alive">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[22rem] text-sm">
              <thead>
                <tr className="text-[11px] font-medium uppercase tracking-wide text-hh-muted">
                  <th className="pb-2 text-left font-medium">Wk</th>
                  <th className="pb-2 text-right font-medium">Us</th>
                  <th className="pb-2 text-right font-medium">Chop line</th>
                  <th className="pb-2 text-right font-medium">Margin</th>
                  <th className="pb-2 text-right font-medium">Odds</th>
                  <th className="pb-2 text-right font-medium">FAAB</th>
                </tr>
              </thead>
              <tbody>
                {r.timeline.map((t) => (
                  <tr key={t.week} className="border-t border-hh-line">
                    <td className="py-2 pr-2 text-hh-ink">
                      <Num>{t.week}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-ink-2">
                      <Num>{t.points.toFixed(1)}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-ink-2">
                      <Num>{t.lowestOther.toFixed(1)}</Num>
                    </td>
                    <td className="py-2 text-right font-semibold">
                      <Num tone={t.margin < 0 ? "neg" : t.margin < 10 ? "gold" : "pos"}>{signed(t.margin)}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-muted">
                      <Num>{t.chopOdds === null ? "·" : `${Math.round(t.chopOdds * 100)}%`}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-muted">
                      <Num>{money(t.faabLeft)}</Num>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section label="What the money bought" aside={`${money(r.overpaid)} over what it took to win`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[26rem] text-sm">
              <thead>
                <tr className="text-[11px] font-medium uppercase tracking-wide text-hh-muted">
                  <th className="pb-2 text-left font-medium">Player</th>
                  <th className="pb-2 text-right font-medium">From</th>
                  <th className="pb-2 text-right font-medium">Paid</th>
                  <th className="pb-2 text-right font-medium">Needed</th>
                  <th className="pb-2 text-right font-medium">Points</th>
                  <th className="pb-2 text-right font-medium">FC now</th>
                </tr>
              </thead>
              <tbody>
                {r.buys.map((b) => (
                  <tr key={`${b.playerId}-${b.week}`} className="border-t border-hh-line">
                    <td className="max-w-[10rem] truncate py-2 pr-2 text-hh-ink">
                      {b.name} <span className="text-xs text-hh-muted">{b.position}</span>
                    </td>
                    <td className="py-2 text-right text-hh-muted">
                      <Num>wk {b.week}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-ink-2">
                      <Num>{money(b.paid)}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-muted">
                      <Num tone={b.paid - b.neededToWin >= 50 ? "gold" : undefined}>{money(b.neededToWin)}</Num>
                    </td>
                    <td className="py-2 text-right font-semibold">
                      <Num tone={b.added > 0 ? "pos" : "muted"}>{signed(b.added)}</Num>
                    </td>
                    <td className="py-2 text-right text-hh-muted">
                      <Num>{saved.fc[b.playerId] ? `#${saved.fc[b.playerId].overallRank}` : "·"}</Num>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-hh-muted">
            Needed is the runner-up&apos;s bid plus <Num>$1</Num> (or <Num>$1</Num> when nobody else bid). Points are what he
            added to our best possible lineup while we had him. FC now is his FantasyCalc overall rank today.
          </p>
        </Section>

        <Section label="For next year" aside={r.applied ? <Chip tone="pos">1 rule applied</Chip> : <Chip>No rule changes</Chip>}>
          <ul className="flex max-w-2xl flex-col gap-2.5">
            {r.notes.map((n) => (
              <li key={n} className="text-sm leading-relaxed text-hh-ink-2">
                {n}
              </li>
            ))}
          </ul>
          {r.rules.length > 0 && (
            <Disclosure summary="How each bidding rule did, by half" className="mt-3">
              <p className="mb-2">
                A rule changes next season&apos;s card only if it beat the card as sent in both halves of the weeks with a saved card,
                by at least 10 points and 10%.
              </p>
              <ul className="flex flex-col gap-1">
                {r.rules.map((c) => (
                  <li key={c.id} className="flex justify-between gap-3">
                    <span className="truncate text-hh-ink">{c.label}</span>
                    <span className="shrink-0 text-hh-muted">
                      <Num>{c.firstHalf}</Num> / <Num>{c.secondHalf}</Num> · <Num>{money(c.spent)}</Num>
                      {c.passes ? " · passes" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </Section>

        <p className="text-xs text-hh-muted">
          Built {new Date(saved.builtAt).toLocaleString("en-US", { timeZone: "America/New_York" })} ET from Sleeper&apos;s waiver
          record and weekly points, the advisor&apos;s saved cards and FantasyCalc.
          {saved.emailedAt ? " Emailed once." : ""}
        </p>
      </div>
    </main>
  );
}

function RouteTable({
  caption,
  real,
  routes,
}: {
  caption: string;
  real: { spent: number | null; added: number; result: number | null };
  routes: Route[];
}) {
  return (
    <div className="mb-4 overflow-x-auto">
      <p className="mb-1 text-xs font-medium text-hh-ink-2">{caption}</p>
      <table className="w-full min-w-[22rem] text-sm">
        <thead>
          <tr className="text-[11px] font-medium uppercase tracking-wide text-hh-muted">
            <th className="pb-2 text-left font-medium">Route</th>
            <th className="pb-2 text-right font-medium">Spent</th>
            <th className="pb-2 text-right font-medium">Points</th>
            <th className="pb-2 text-right font-medium">Result</th>
          </tr>
        </thead>
        <tbody>
          <RouteRow label="What we really did" spent={real.spent} added={real.added} result={real.result} strong />
          {routes.map((x) => (
            <RouteRow key={x.id} label={x.label} spent={x.spent} added={x.added} result={x.choppedWeek} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RouteRow({
  label,
  spent,
  added,
  result,
  strong,
}: {
  label: string;
  spent: number | null;
  added: number;
  result: number | null;
  strong?: boolean;
}) {
  return (
    <tr className="border-t border-hh-line">
      <td className={`py-2 pr-2 ${strong ? "font-semibold text-hh-ink" : "text-hh-ink-2"}`}>{label}</td>
      <td className="py-2 text-right text-hh-ink-2">
        <Num>{spent === null ? "·" : money(spent)}</Num>
      </td>
      <td className="py-2 text-right">
        <Num>{signed(added)}</Num>
      </td>
      <td className="py-2 text-right">
        {result === null ? <Chip tone="pos">Survives</Chip> : <Num tone="neg">Chopped wk {result}</Num>}
      </td>
    </tr>
  );
}
