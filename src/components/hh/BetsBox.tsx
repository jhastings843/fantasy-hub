import type { ReactNode } from "react";
import { Num, Spotlight } from "@/components/hh/ui";
import { BetActions } from "@/app/today/BetActions";
import { withBookActions, type Actionable } from "@/lib/today/book-actions";

// The bets box on top of each betting page (Jack, 2026-12-02: "any bet for
// anytime touchdown, for first basket, for spreads, it should always be a box at
// the top of that specific page"). Every live bet the page's market makes,
// not yet started, with its book button and the Placed tick shared with Today.

export interface BoxBet extends Actionable {
  pick: string;
  /** "BKN at OKC · Wed 8:00 PM" */
  sub: string;
  stake: number;
  /** "+519 DraftKings · now +479", "−110". */
  priceText: string;
  /** Probation, quarter Kelly: the stake's note. */
  stakeNote?: string;
}

const time = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
export const boxSub = (game: string, kickoff: string) => `${game} · ${time(kickoff)}`;

export async function BetsBox({ label, bets, empty, note }: { label: string; bets: BoxBet[]; empty: ReactNode; note?: ReactNode }) {
  const now = new Date();
  const open = bets.filter((b) => Date.parse(b.kickoff) > now.getTime());
  const { items, canMark } = await withBookActions(open, now);
  const sorted = [...items].sort((a, b) => Number(!!a.placed) - Number(!!b.placed) || a.kickoff.localeCompare(b.kickoff));
  const placed = sorted.filter((b) => b.placed).length;
  const units = sorted.reduce((a, b) => a + b.stake, 0);
  return (
    <Spotlight
      label={label}
      aside={sorted.length ? <Num>{`${+units.toFixed(2)}u · ${sorted.length} ${sorted.length === 1 ? "bet" : "bets"}${canMark ? ` · ${placed} placed` : ""}`}</Num> : undefined}
      className="mb-6"
    >
      {sorted.length ? (
        <ul className="flex flex-col">
          {sorted.map((b) => (
            <li key={b.key} className={`border-b border-hh-line last:border-b-0 ${b.placed ? "opacity-60" : ""}`}>
              <div className="flex items-baseline justify-between gap-3 pt-2.5">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-hh-ink">{b.pick}</p>
                  <p className="mt-0.5 truncate text-[13px] text-hh-muted">{b.sub}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end">
                  <Num className="text-[15px] font-semibold text-hh-ink">{`${b.stake}u`}</Num>
                  <Num className="text-xs text-hh-muted">{b.priceText}</Num>
                </div>
              </div>
              <div className="mt-2 [&>div]:pl-0">
                <BetActions slipKey={b.key} links={b.links ?? []} placed={!!b.placed} canMark={canMark} label={b.pick} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-hh-ink-2">{empty}</p>
      )}
      {note && <p className="mt-3 text-xs leading-relaxed text-hh-muted">{note}</p>}
    </Spotlight>
  );
}
