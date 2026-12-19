"use client";

import { useState } from "react";
import { Meter } from "@/components/hh/charts";
import { TeamTag } from "@/components/hh/team";
import { Section } from "@/components/hh/ui";
import type { PoolId, TrackFile, TrackGame, TrackPool, TrackTeam } from "@/lib/contests/track-types";
import c from "./contests.module.css";
import s from "./track.module.css";

type Teams = Map<string, TrackTeam>;
const pct = (value?: number) => value == null ? "-" : (value * 100).toFixed(1) + "%";
const dollars = (value?: number) => value == null ? "-" : "$" + value.toFixed(2);
const eastern = (iso: string) => new Date(iso).toLocaleString("en-US", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York",
}) + " ET";

function YourSpot({ pool }: { pool: TrackPool }) {
  const { jack } = pool;
  const stats = pool.id === "jlcs"
    ? [["Top 10", pct(jack.pTop10)], ["Expected event pts", jack.expEventPoints?.toFixed(1) ?? "-"], ["Beat Jingles", pct(jack.pBeatJingles)]]
    : [["P(2nd)", pct(jack.pSecond)], ["Cash EV", dollars(jack.cashEv)]];

  return (
    <Section label="Your spot" aside={pool.jack.entryIds.length > 1 && "Chances across both brackets"}>
      <div className={s.spot}>
        <div>
          {pool.entries.filter(e => e.mine).map(e => (
            <div key={e.id} className={s.entry}>
              <strong>{e.name}</strong>
              <span><b>#{e.rank}</b> of {pool.size}</span>
              <span>{e.points} pts · {e.maxPoints} max</span>
            </div>
          ))}
        </div>
        <dl className={s.stats}>
          {[["P(1st)", pct(jack.pFirst)], ...stats].map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </div>
    </Section>
  );
}

function RootFor({ pool, teams }: { pool: TrackPool; teams: Teams }) {
  return (
    <Section label="Root for" aside="If each team wins">
      {pool.rooting.length === 0 && <p className={s.muted}>No upcoming matchups confirmed.</p>}
      {pool.rooting.map(row => {
        const cash = row.metric === "cashEv";
        const format = cash ? dollars : pct;
        const other = row.teams.find(id => id !== row.rootFor)!;
        const team = teams.get(row.rootFor);
        return (
          <div className={s.root} key={row.slot}>
            <TeamTag league="cfb" team={team?.abbr ?? row.rootFor} espnId={row.rootFor} />
            <span>{cash ? "Cash EV" : "P(1st)"}</span>
            <b>{format(row.ifWins[row.rootFor])}</b>
            <span>vs {teams.get(other)?.abbr ?? other}</span>
            <span>{format(row.ifWins[other])}</span>
          </div>
        );
      })}
    </Section>
  );
}

function Game({ game, teams, shares }: { game: TrackGame; teams: Teams; shares?: Record<string, number> }) {
  const status = game.status === "scheduled" && game.date ? "Scheduled · " + eastern(game.date) : game.status;
  return (
    <article className={s.game}>
      <header>
        <strong>{game.label || game.slot}</strong>
        <span className={game.status === "live" ? s.live : undefined}>{status}</span>
      </header>
      <div className={s.line}><span>{game.points} pts</span><span>Score</span><span>Pre-game</span><span>Picked</span></div>
      {game.teams.map((id, i) => {
        const team = id ? teams.get(id) : null;
        const won = id && game.winner === id;
        const share = id && shares ? shares[id] ?? 0 : undefined;
        return (
          <div key={i} className={s.line}>
            {id ? <TeamTag league="cfb" team={team?.abbr ?? id} espnId={id} size={18} /> : <span>TBD</span>}
            <span className={won ? s.win : undefined}>{won && "W "}{game.score?.[i] ?? "-"}</span>
            <span>{pct(id ? game.ourChance[id] : undefined)}</span>
            <span>
              {pct(share)}
              {share != null && <Meter value={share} label={`${team?.abbr} pick share`} showValue={false} />}
            </span>
          </div>
        );
      })}
    </article>
  );
}

function Standings({ pool, teams }: { pool: TrackPool; teams: Teams }) {
  const [all, setAll] = useState(false);
  const short = pool.id === "jlcs";
  const rows = short && !all ? pool.entries.filter((e, i) => i < 10 || e.mine || e.isJingles) : pool.entries;
  return (
    <Section label="Standings" aside={`${rows.length} of ${pool.size} brackets`}>
      <table className={s.table} aria-label={pool.name + " standings"}>
        <thead><tr>
          <th>Rank</th><th>Bracket</th><th>Pts</th><th className={s.extra}>Max</th><th>Champ</th><th>P(1st)</th>
        </tr></thead>
        <tbody>
          {rows.map(e => (
            <tr key={e.id} className={e.mine ? s.mine : undefined}>
              <td>{e.rank}</td>
              <th scope="row">
                {e.isJingles && e.name === "Jingles" ? <strong className="text-hh-gold">{e.name}</strong> : e.name}
                {e.isJingles && e.name !== "Jingles" && <span className={c.est}>Jingles</span>}
                <span className={s.extra}>{e.owner}</span>
              </th>
              <td>{e.points}</td><td className={s.extra}>{e.maxPoints}</td>
              <td className={e.champion && !e.championAlive ? s.out : undefined}>
                {e.champion ? teams.get(e.champion)?.abbr ?? e.champion : "-"}
              </td>
              <td>{pct(e.pFirst)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {short && (all || rows.length < pool.entries.length) && (
        <button type="button" className={s.toggle} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${pool.size} brackets`}
        </button>
      )}
    </Section>
  );
}

export default function TrackPanel({ track }: { track: TrackFile }) {
  const [selected, select] = useState<PoolId>("jlcs");
  const pool = track.pools.find(p => p.id === selected) ?? track.pools[0];
  const teams = new Map(track.teams.map(t => [t.id, t]));
  if (!pool) return <p className={s.muted}>Waiting for pool entries.</p>;

  return (
    <div className={s.panel}>
      <div className={c.poolSwitch} role="tablist" aria-label="Live CFP pool">
        {track.pools.map(p => (
          <button type="button" key={p.id} role="tab" aria-selected={pool.id === p.id} onClick={() => select(p.id)}>
            <span>{p.id === "jlcs" ? "JLCS Event #1" : "$25 tailgate pool"}</span>
            <small>{p.size} entries · {p.id === "jlcs" ? "points" : "cash"}</small>
          </button>
        ))}
      </div>
      <YourSpot pool={pool} />
      <div className={s.layout}>
        <div className="flex min-w-0 flex-col gap-8">
          <RootFor pool={pool} teams={teams} />
          <Section label="Games" aside={"Updated " + eastern(track.resultsAt)}>
            <div className={s.games}>
              {track.games.filter(g => g.teams[0] || g.teams[1]).map(g => <Game key={g.slot} game={g} teams={teams} shares={pool.pickShares[g.slot]} />)}
            </div>
            {track.games.some(g => !g.teams[0] && !g.teams[1]) && (
              <p className={s.muted + " mt-3"}>
                Teams not set yet: {track.games.filter(g => !g.teams[0] && !g.teams[1]).map(g => g.label || g.slot).join(", ")}.
              </p>
            )}
          </Section>
        </div>
        <Standings key={pool.id} pool={pool} teams={teams} />
      </div>
      <Section label="What we learned" aside={track.sims.toLocaleString("en-US") + " simulations"}>
        {[...track.lessons].sort((a, b) => b.date.localeCompare(a.date)).map((lesson, i) => (
          <p className={s.lesson} key={i}>
            <span>{lesson.date.slice(0, 10)} {lesson.slot}</span>{lesson.text}
          </p>
        ))}
        <div className={s.muted}>{track.notes.map((note, i) => <p key={i}>{note}</p>)}</div>
      </Section>
    </div>
  );
}
