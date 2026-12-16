// JLCS season card: the 10 events, Majors marked, Jack's score per event,
// his best-4 total, how points are paid, and the prizes. Server-safe.

import { bestFour, BEAT_JINGLES_BONUS, ENTRY_POINTS, JLCS_EVENTS, JLCS_PRIZES, MAJOR_MULTIPLIER, PERCENTILE_POINTS, PLACE_POINTS } from "@/lib/contests";
import { Chip, Num, Section } from "@/components/hh/ui";
import { JACK_SCORES } from "./scores";
import c from "./contests.module.css";

const POINTS_LADDER: { label: string; points: number }[] = [
  { label: "1st", points: PLACE_POINTS[0] },
  { label: "2nd", points: PLACE_POINTS[1] },
  { label: "3rd", points: PLACE_POINTS[2] },
  { label: "4th to 5th", points: PLACE_POINTS[3] },
  { label: "6th to 10th", points: PLACE_POINTS[5] },
  ...PERCENTILE_POINTS.map((t) => ({ label: `Top ${Math.round(t.top * 100)}%`, points: t.points })),
  { label: "Any valid entry", points: ENTRY_POINTS },
];

export function SeasonCard({ nextEvent = 1 }: { nextEvent?: number }) {
  const scores = JLCS_EVENTS.map((e) => JACK_SCORES[e.n] ?? null);
  const b4 = bestFour(scores);
  const played = scores.filter((s) => s !== null).length;

  return (
    <Section label="JLCS 2027 season" aside={<span>Best 4 of 10 events count</span>}>
      <div className={c.season}>
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-hh-muted">Your best-4 total</span>
              <Num className="text-[32px] font-semibold leading-none text-hh-ink">{b4.total}</Num>
            </div>
            <p className="max-w-[36ch] text-right text-[13px] leading-snug text-hh-muted">
              {played === 0 ? "No events scored yet. Event #1 is the first." : `${played} event${played === 1 ? "" : "s"} scored; counting ${b4.counted.join(", ")}.`}
            </p>
          </div>
          <ol className={c.events}>
            {JLCS_EVENTS.map((e) => {
              const s = JACK_SCORES[e.n] ?? null;
              const counts = s !== null && b4.counted.includes(s);
              return (
                <li key={e.n} className={`${c.event} ${e.n === nextEvent ? c.eventNext : ""}`}>
                  <Num className={c.eventN}>{e.n}</Num>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-hh-ink">{e.name}</span>
                      {e.major && <Chip tone="accent">Major 1.25x</Chip>}
                      {e.lastChance && <Chip tone="gold">Last Chance</Chip>}
                      {e.n === nextEvent && <Chip tone="live">Next lock</Chip>}
                    </div>
                    <div className="mt-0.5 text-[13px] text-hh-muted">
                      {e.when} · Lab Rat cash <Num>${e.labRatCash}</Num>
                    </div>
                  </div>
                  <div className="text-right">
                    {s === null ? (
                      <span className="text-[13px] text-hh-muted">--</span>
                    ) : (
                      <Num className={`text-base font-semibold ${counts ? "text-hh-accent-ink" : "text-hh-ink-2"}`}>{s}</Num>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <div>
            <h3 className={c.subhead}>Points per event</h3>
            <p className="mb-2 text-[13px] leading-snug text-hh-muted">The higher of your place score and your percentile score.</p>
            <ul className={c.ladder}>
              {POINTS_LADDER.map((r) => (
                <li key={r.label}>
                  <span>{r.label}</span>
                  <Num>{r.points}</Num>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] leading-snug text-hh-ink-2">
              Majors pay <Num>{MAJOR_MULTIPLIER}x</Num>. Finishing ahead of Jingles adds <Num>+{BEAT_JINGLES_BONUS}</Num> after that. Every event winner makes the 16-person Finals.
            </p>
          </div>
          <div>
            <h3 className={c.subhead}>Prizes</h3>
            <ul className={c.ladder}>
              {JLCS_PRIZES.finals.map((f) => (
                <li key={f.place}>
                  <span>
                    Finals {f.place.toLowerCase()}
                    <small>{f.other}</small>
                  </span>
                  <Num>${f.cash}</Num>
                </li>
              ))}
              <li>
                <span>
                  Regular season champ
                  <small>{JLCS_PRIZES.regularSeasonChamp.other}</small>
                </span>
                <Num>${JLCS_PRIZES.regularSeasonChamp.cash}</Num>
              </li>
              <li>
                <span>
                  Top Lab Rat, each event
                  <small>Major events pay $500</small>
                </span>
                <Num>$250</Num>
              </li>
            </ul>
            <p className="mt-2 text-[13px] leading-snug text-hh-muted">Cash goes to paid Lab Rats only. Finals: {JLCS_PRIZES.finalsWhen}.</p>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function PoolCard() {
  return (
    <Section label="$25 CFP pool">
      <p className="text-[15px] font-semibold text-hh-ink">Waiting for the pool rules</p>
      <p className="mt-1 text-sm leading-relaxed text-hh-ink-2">
        Same optimizer, its own scoring and field size. Needed: the format, how picks score, how many entries, and how it pays. Your second ESPN bracket is free for it if the pool runs on ESPN.
      </p>
    </Section>
  );
}
