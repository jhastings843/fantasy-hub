import type { Metadata } from "next";
import { AlertTriangle } from "lucide-react";
import { PageHead } from "@/components/hh/ui";
import ContestsView from "./ContestsView";
import NextLock from "./NextLock";
import { SeasonCard } from "./SeasonCard";
import TailgatePool from "./TailgatePool";
import { TAILGATE_RUN_FILE } from "./tailgate-data";
import { CFP_CONFIG, getCfpData } from "./data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Contests · Hobby Hub",
  description: "Prize pools against other people: what to enter to win them, starting with JLCS Event #1, the CFP bracket.",
};

const asOf = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

export default async function ContestsPage() {
  const data = await getCfpData();
  const locksAt = data.locksAt;

  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl break-words px-4 py-8 text-hh-ink sm:px-6 lg:px-8">
      <div className="flex flex-col gap-10">
        <div className="flex flex-col gap-4">
          <PageHead
            title="Contests"
            sub="Pools against other people, not a book. Built to win them, not just to be right."
            aside={<span>Data as of {asOf(data.fetchedAt)} ET</span>}
          />
          {data.fixture && (
            <div className="flex items-start gap-3 border-l-2 border-hh-gold bg-[var(--hh-gold-soft)] py-2 pl-3 pr-3 text-sm" role="status">
              <AlertTriangle size={17} className="mt-0.5 shrink-0 text-hh-gold" aria-hidden />
              <p className="text-hh-ink-2">
                <b className="font-semibold text-hh-ink">Fixture data.</b>{" "}Teams, ratings, lines and kickoff times below are placeholders until the real CFP file lands. Only the six champion shares are ESPN&apos;s (Dec 16). Don&apos;t enter off these picks yet.
              </p>
            </div>
          )}
        </div>

        <NextLock locksAt={locksAt} fixture={!!data.fixture} />

        <ContestsView config={CFP_CONFIG} data={data} />

        <TailgatePool run={TAILGATE_RUN_FILE} stale={TAILGATE_RUN_FILE.dataFetchedAt !== data.fetchedAt} rounds={CFP_CONFIG.bracket.rounds} />

        <SeasonCard nextEvent={1} />
      </div>
    </main>
  );
}
