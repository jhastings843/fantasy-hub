import { BAD, GOOD, PALETTE, card, emailPage, escapeHtml, label, money, paragraph, small, statRow } from "@/lib/email/shell";
import type { SavedSeasonReview } from "./season-review-build";
import type { Route } from "./season-review";

// The one email a season review sends. Leads with how it ended, then the one
// question that matters (was there a better route), then what changes next
// year. The page has the week-by-week detail; this has to read on a phone.

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

export function seasonSubject(s: SavedSeasonReview): string {
  const r = s.review;
  return r.choppedWeek === null
    ? `${s.leagueName}: season review, ${ordinal(r.place)} of ${r.teams}`
    : `Season review: chopped week ${r.choppedWeek}, ${ordinal(r.place)} of ${r.teams}`;
}

function routeRow(r: Route, real: boolean, hideSpent = false): string {
  const fate = r.choppedWeek === null ? `<span style="color:${PALETTE.good};font-weight:600;">Survives</span>` : `Chopped wk ${r.choppedWeek}`;
  return `<tr>
    <td style="padding:6px 8px 6px 0;border-top:1px solid ${PALETTE.hairline};font:${real ? 600 : 400} 13px/1.4 'Avenir Next',Avenir,'Segoe UI',sans-serif;color:${PALETTE.ink};">${escapeHtml(r.label)}</td>
    <td style="padding:6px 8px;border-top:1px solid ${PALETTE.hairline};font:400 13px/1.4 'Avenir Next',Avenir,'Segoe UI',sans-serif;color:${PALETTE.body};text-align:right;white-space:nowrap;">${hideSpent ? "&middot;" : money(r.spent)}</td>
    <td style="padding:6px 8px;border-top:1px solid ${PALETTE.hairline};font:400 13px/1.4 'Avenir Next',Avenir,'Segoe UI',sans-serif;color:${PALETTE.body};text-align:right;white-space:nowrap;">${r.added >= 0 ? "+" : ""}${r.added}</td>
    <td style="padding:6px 0 6px 8px;border-top:1px solid ${PALETTE.hairline};font:400 13px/1.4 'Avenir Next',Avenir,'Segoe UI',sans-serif;color:${PALETTE.body};text-align:right;white-space:nowrap;">${fate}</td>
  </tr>`;
}

export function renderSeasonEmail(s: SavedSeasonReview, appUrl: string): string {
  const r = s.review;
  const link = `${appUrl.replace(/\/$/, "")}/l/${s.leagueId}/season`;
  const chopWeek = r.timeline.find((t) => t.chopped);
  const blocks: string[] = [];

  blocks.push(
    `<div style="padding-bottom:16px;">` +
    statRow([
      { name: "Finish", value: `${ordinal(r.place)} of ${r.teams}` },
      { name: "Spent", value: `${money(r.spent)} of ${money(r.budget)}` },
      { name: chopWeek ? "Short by" : "Last week", value: chopWeek ? `${(chopWeek.lowestOther - chopWeek.points).toFixed(1)} pts` : `Week ${r.lastWeek}` },
    ]) +
    `</div>`,
  );

  if (r.lastMoney) {
    const m = r.lastMoney;
    const text = m.best
      ? m.wouldHaveSaved
        ? `We had ${money(m.faab)} left. ${m.best.name} went through that week's waiver run (${money(m.best.cost)} would have won him) and added ${m.best.added} points. He alone would have saved it.`
        : `We had ${money(m.faab)} left. The best player it could have bought in that week's run (${m.best.name}) would have added ${m.best.added}, short of the ${m.short} we needed.`
      : `We had ${money(m.faab)} left, and nobody in that week's run was both affordable and an upgrade.`;
    blocks.push(card(label(`Week ${r.choppedWeek}, the week it ended`) + paragraph(text), m.wouldHaveSaved ? BAD : undefined));
  }

  const head = `<tr>
      <td style="padding:0 8px 4px 0;font:600 10px/1.3 'Avenir Next',Avenir,'Segoe UI',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:${PALETTE.muted};">Route</td>
      <td style="padding:0 8px 4px;font:600 10px/1.3 'Avenir Next',Avenir,'Segoe UI',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:${PALETTE.muted};text-align:right;white-space:nowrap;">Spent</td>
      <td style="padding:0 8px 4px;font:600 10px/1.3 'Avenir Next',Avenir,'Segoe UI',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:${PALETTE.muted};text-align:right;">Pts</td>
      <td style="padding:0 0 4px 8px;font:600 10px/1.3 'Avenir Next',Avenir,'Segoe UI',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:${PALETTE.muted};text-align:right;">Result</td>
    </tr>`;
  const table = (caption: string, realSpent: number | null, realAdded: number, routes: Route[]) =>
    `<div style="font:600 12px/1.4 'Avenir Next',Avenir,'Segoe UI',sans-serif;color:${PALETTE.body};padding-top:10px;">${escapeHtml(caption)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:4px;">${head}
      ${routeRow({ id: "real", label: "What we really did", spent: realSpent ?? 0, added: realAdded, choppedWeek: r.choppedWeek } as Route, true, realSpent === null)}
      ${routes.map((x) => routeRow(x, false)).join("")}
    </table>`;
  const first = s.cardWeeks[0];
  blocks.push(
    card(
      label("Was there a better route?") +
        table(`Whole season, through week ${r.lastWeek}`, r.spent, r.hindsight.realAdded, [r.hindsight]) +
        (r.cardRoutes.length ? table(`Following the advisor's card, weeks ${first} to ${r.lastWeek}`, null, r.cardRoutes[0].realAdded, r.cardRoutes) : "") +
        small(
          `Points are what the buys added to our best possible lineup, all estimates. Hindsight spends the full ${money(r.budget)} on players who really went through waivers, at $1 over the best rival bid, with no more claims than we made. No cards were saved before week ${first ?? "8"}.`,
        ),
    ),
  );

  const top = [...r.buys].sort((a, b) => b.added - a.added).slice(0, 3);
  const worst = r.buys.filter((b) => b.paid >= 20 && !top.includes(b)).sort((a, b) => (a.perDollar ?? 0) - (b.perDollar ?? 0)).slice(0, 3);
  const buyLine = (b: (typeof r.buys)[number]) => {
    const fc = s.fc[b.playerId];
    return `<div style="padding:4px 0;font:400 13px/1.5 'Avenir Next',Avenir,'Segoe UI',sans-serif;color:${PALETTE.body};"><strong style="color:${PALETTE.ink};">${escapeHtml(b.name)}</strong> · from wk ${b.week} · ${money(b.paid)} · +${b.added} pts${fc ? ` · FantasyCalc #${fc.overallRank} now` : ""}</div>`;
  };
  if (top.length) {
    blocks.push(
      card(
        label("Best buys") + top.map(buyLine).join("") + (worst.length ? `<div style="height:10px"></div>${label("Least for the money")}${worst.map(buyLine).join("")}` : ""),
      ),
    );
  }

  if (r.notes.length) {
    blocks.push(
      card(
        label("For next year") + r.notes.map((n) => paragraph(n)).join(""),
        r.applied ? GOOD : undefined,
      ),
    );
  }

  const heading = r.choppedWeek === null ? `${ordinal(r.place)} of ${r.teams}. The season, looked back on.` : `Chopped in week ${r.choppedWeek}. ${ordinal(r.place)} of ${r.teams}.`;
  return emailPage({
    title: seasonSubject(s),
    kicker: `${s.leagueName} · ${s.season} season review`,
    heading,
    preheader: r.lastMoney?.wouldHaveSaved
      ? `One affordable buy would have saved week ${r.choppedWeek}. Here's the whole season.`
      : `Every week, every bid, and what changes next year.`,
    body: blocks.join(""),
    cta: { href: link, text: "Open the full review" },
    footnote: `Built from Sleeper's waiver record and weekly points, the advisor's saved cards, and FantasyCalc values as of ${escapeHtml(new Date(s.builtAt).toLocaleDateString("en-US", { timeZone: "America/New_York" }))}.`,
  });
}
