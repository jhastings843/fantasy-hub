import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, validToken } from "@/lib/auth/session";
import { loadRecord, loadRecords, saveRecord, SHARPEN_SECTIONS, type SectionReport, type SharpenRecord } from "@/lib/learning/refine";
import { cutsKey, DECLINE_DAYS, keepIt, restart, seasonFor, switchBack, type Refinement } from "@/lib/learning/refine-core";
import { loadSection, setSliceSharpen } from "@/lib/learning/store";
import type { SliceSharpen } from "@/lib/learning/engine";
import { MIN_BETS, MIN_WINS, type Stats } from "@/lib/learning/sharpen";
import { sectionName } from "@/lib/notify/golive";
import { PageHead, Section, Spotlight, Row, Chip, Disclosure, Num, Empty } from "@/components/hh/ui";
import { whenEt } from "../picks/ui";
import s from "../picks/picks.module.css";

// Sharpen (Jack, 2026-12-06): every slice is checked once a slate for a version
// that makes as much or more on fewer bets (lib/learning/sharpen.ts). A live
// market switches to it at once as a trial; here Jack keeps it or switches back.

export const metadata: Metadata = { title: "Sharpen · Hobby Hub", robots: { index: false } };
export const dynamic = "force-dynamic";

const unlocked = async () => validToken(process.env.HH_SESSION_SECRET, (await cookies()).get(SESSION_COOKIE)?.value);

/** Keep, switch back or restart: each re-checks the unlock cookie (the page's own check is not enough). */
async function act(form: FormData) {
  "use server";
  if (!(await unlocked())) redirect("/unlock");
  const section = String(form.get("section") ?? "");
  const id = String(form.get("id") ?? "");
  const what = String(form.get("what") ?? "");
  const rec = await loadRecord(section);
  const now = new Date();
  const season = seasonFor(section, now);
  if (what === "keep" && rec.active?.id === id) {
    // Kept: the cut becomes part of the slice (the learner's record, rollback and the next check all use it).
    const slice = rec.active.slice;
    const had = (await loadSection(section, season)).entries[slice]?.sharpen;
    const k = keepIt(rec, id, now, had);
    if (k && (await setSliceSharpen(section, season, slice, k.cut))) await saveRecord(k.rec);
  } else if (what === "full") {
    // Take a kept cut off the slice: the full slice again, and the cut isn't suggested again for 30 days.
    const slice = String(form.get("slice") ?? "");
    const had = (await loadSection(section, season)).entries[slice]?.sharpen;
    if (had && (await setSliceSharpen(section, season, slice, null)))
      await saveRecord({ ...rec, declined: [...rec.declined, { key: cutsKey(had.cuts), until: new Date(now.getTime() + DECLINE_DAYS * 86_400_000).toISOString() }] });
  } else {
    const next = what === "back" ? switchBack(rec, id, now) : what === "restart" ? restart(rec, now) : rec;
    if (next !== rec) await saveRecord(next);
  }
  redirect(`/sharpen?done=${encodeURIComponent(what)}#${section}`);
}

const u = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}u`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

function Numbers({ label, st, strong }: { label: string; st: Stats; strong?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-xs text-hh-muted">{label}</span>
      <span className={`text-[15px] ${strong ? "font-semibold text-hh-ink" : "text-hh-ink-2"}`}>
        <Num tone={st.units >= 0 ? "pos" : "neg"}>{u(st.units)}</Num>
        {" on "}
        <Num>{st.bets}</Num>
        {" bets"}
      </span>
      <span className="text-xs text-hh-muted">
        <Num>{st.perSlate.toFixed(1)}</Num>
        {" a slate, most "}
        <Num>{st.maxSlate}</Num>
        {" · halves "}
        <Num tone={st.half1.units >= 0 ? "pos" : "neg"}>{u(st.half1.units)}</Num>
        {" / "}
        <Num tone={st.half2.units >= 0 ? "pos" : "neg"}>{u(st.half2.units)}</Num>
      </span>
    </div>
  );
}

function Button({ section, id, slice, what, children, quiet }: { section: string; id?: string; slice?: string; what: "keep" | "back" | "restart" | "full"; children: string; quiet?: boolean }) {
  return (
    <form action={act}>
      <input type="hidden" name="section" value={section} />
      {id && <input type="hidden" name="id" value={id} />}
      {slice && <input type="hidden" name="slice" value={slice} />}
      <input type="hidden" name="what" value={what} />
      <button
        type="submit"
        className={
          quiet
            ? "h-11 cursor-pointer rounded-[6px] border border-hh-line px-4 font-semibold text-hh-ink transition-colors hover:border-hh-accent focus-visible:outline-2 focus-visible:outline-hh-accent"
            : "h-11 cursor-pointer rounded-[6px] bg-hh-accent px-4 font-semibold text-[var(--hh-on-accent)] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-hh-accent"
        }
      >
        {children}
      </button>
    </form>
  );
}

function CutCard({ r, canAct, children }: { r: Refinement; canAct: boolean; children?: React.ReactNode }) {
  return (
    <div id={r.section} className="flex flex-col gap-3 scroll-mt-20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-hh-ink">{sectionName(r.section)}</b>
        <Chip tone={r.status === "trial" ? "gold" : "pos"}>{r.status === "trial" ? "trial, waiting for you" : `kept ${r.decidedAt ? day(r.decidedAt) : ""}`}</Chip>
      </div>
      <p className="text-[15px] text-hh-ink">
        Bets <b>{r.label}</b>
        <span className="text-hh-muted">{` from the ${day(r.from)} slate`}</span>
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Numbers label={`Before: ${r.evidence.beforeLabel}`} st={r.evidence.before} />
        <Numbers label="With the cut (same games, this season)" st={r.evidence.after} strong />
      </div>
      {children && (canAct ? <div className="flex flex-wrap gap-2">{children}</div> : <p className="text-sm text-hh-muted"><Link href="/unlock" className="font-semibold text-hh-accent-ink underline-offset-2 hover:underline">Unlock this device</Link> to keep or switch back.</p>)}
    </div>
  );
}

function Report({ rec, canAct }: { rec: SharpenRecord; canAct: boolean }) {
  const r: SectionReport | undefined = rec.report;
  if (!r) return null;
  const last = rec.history.at(-1);
  return (
    <Row className="!block">
      <div id={rec.active ? undefined : rec.section} className="flex flex-wrap items-center justify-between gap-2 scroll-mt-20">
        <b className="text-hh-ink">{sectionName(rec.section)}</b>
        {r.live ? <Chip tone="live">live</Chip> : <Chip>collecting</Chip>}
      </div>
      <p className="mt-1 text-sm text-hh-ink-2">
        <span className="text-hh-muted">{r.live ? "Live slice: " : "Closest to going live: "}</span>
        {r.sliceLabel}
      </p>
      {r.skipped ? (
        <p className="mt-1 text-sm text-hh-muted">{r.skipped}</p>
      ) : (
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          {r.current && <Numbers label={`Now: ${r.current.label}`} st={r.current.stats} />}
          {r.best ? <Numbers label={`Better: ${r.best.label}`} st={r.best.stats} strong /> : <span className="self-center text-sm text-hh-muted">No cut beats it.</span>}
        </div>
      )}
      <p className="mt-2 text-xs text-hh-muted">{`Checked ${whenEt(r.at)}: ${r.did}.`}</p>
      {r.top.length > 0 && (
        <Disclosure summary="Best cuts on the menu">
          <ul className="flex flex-col gap-1">
            {r.top.map((t) => (
              <li key={t.label} className="flex flex-wrap justify-between gap-x-3">
                <span>
                  {t.label}
                  {!t.live && <span className="text-hh-muted"> (needs a daily lock, report only)</span>}
                  {t.pass && <span className="text-hh-pos"> · passes</span>}
                </span>
                <span className="text-hh-muted">
                  <Num tone={t.stats.units >= 0 ? "pos" : "neg"}>{u(t.stats.units)}</Num> on <Num>{t.stats.bets}</Num> · halves <Num>{u(t.stats.half1.units)}</Num> / <Num>{u(t.stats.half2.units)}</Num>
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {!rec.active && last && canAct && (
        <div className="mt-2">
          <Button section={rec.section} what="restart" quiet>{`Restart ${last.label}`}</Button>
        </div>
      )}
    </Row>
  );
}

function KeptRow({ section, sliceLabel, slice, cut, canAct }: { section: string; sliceLabel: string; slice: string; cut: SliceSharpen; canAct: boolean }) {
  return (
    <Row className="!block">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-hh-ink">{sectionName(section)}</b>
        <span className="text-xs text-hh-muted">{`kept ${day(cut.keptAt)}`}</span>
      </div>
      <p className="mt-1 text-sm text-hh-ink-2">
        {sliceLabel}
        <span className="text-hh-muted">{", bet only at "}</span>
        <b className="text-hh-ink">{cut.label}</b>
      </p>
      {cut.before && cut.after && (
        <p className="mt-1 text-xs text-hh-muted">
          {"When kept: "}
          <Num>{cut.before.perSlate.toFixed(1)}</Num>
          {" → "}
          <Num>{cut.after.perSlate.toFixed(1)}</Num>
          {" a slate, "}
          <Num tone={cut.before.units >= 0 ? "pos" : "neg"}>{u(cut.before.units)}</Num>
          {" → "}
          <Num tone={cut.after.units >= 0 ? "pos" : "neg"}>{u(cut.after.units)}</Num>
        </p>
      )}
      {canAct && (
        <Disclosure summary="Take it off">
          <p className="mb-2">The slice goes back to every bet it keeps from the next slate, and this cut isn&apos;t suggested again for 30 days.</p>
          <Button section={section} slice={slice} what="full" quiet>Back to the full slice</Button>
        </Disclosure>
      )}
    </Row>
  );
}

export default async function SharpenPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const q = await searchParams;
  const [recs, canAct, states] = await Promise.all([
    loadRecords(),
    unlocked(),
    Promise.all(SHARPEN_SECTIONS.map((sec) => loadSection(sec, seasonFor(sec)).catch(() => null))),
  ]);
  const waiting = recs.filter((r) => r.active?.status === "trial");
  // Kept cuts live in the slice itself (learner state), so they read from there.
  const kept = SHARPEN_SECTIONS.flatMap((sec, i) =>
    Object.values(states[i]?.entries ?? {}).flatMap((e) => (e.sharpen && (e.status === "active" || e.activatedAt) ? [{ section: sec, slice: e.id, sliceLabel: e.label, cut: e.sharpen }] : [])),
  );
  const reported = recs.filter((r) => r.report);
  const done =
    q.done === "keep"
      ? "Kept: it's part of the slice now."
      : q.done === "back"
        ? "Switched off: the slice as it was from the next slate."
        : q.done === "full"
          ? "Taken off: the full slice from the next slate."
          : q.done === "restart"
            ? "Restarted as a trial from the next slate."
            : null;
  return (
    <main className={s.page}>
      <div className="mx-auto flex w-full min-w-0 max-w-[1104px] flex-col gap-8">
        <PageHead title="Sharpen" sub="Every slice is checked each slate for a version that makes as much or more on fewer bets. A live market switches to it at once; you keep it or switch back." />
        {done && <p className="text-sm text-hh-pos" role="status">{done}</p>}
        {waiting.length > 0 && (
          <Spotlight label={`Waiting for you · ${waiting.length}`}>
            <div className="flex flex-col gap-6">
              {waiting.map((r) => (
                <CutCard key={r.section} r={r.active!} canAct={canAct}>
                  <Button section={r.section} id={r.active!.id} what="keep">Keep it</Button>
                  <Button section={r.section} id={r.active!.id} what="back" quiet>Switch back</Button>
                </CutCard>
              ))}
            </div>
          </Spotlight>
        )}
        <Section label="Part of the slice now" aside="kept cuts, judged like any slice">
          {kept.length ? kept.map((k) => <KeptRow key={`${k.section}|${k.slice}`} {...k} canAct={canAct} />) : <Empty>No slice has a kept cut yet.</Empty>}
        </Section>
        <Section label="Latest check, every market" aside="once a slate, after each review">
          {reported.length ? reported.map((r) => <Report key={r.section} rec={r} canAct={canAct} />) : <Empty>No check has run yet. Each market is checked after its next review.</Empty>}
        </Section>
        <Disclosure summary="How a cut is judged">
          <p>
            Each check takes every graded bet the slice keeps this season and tries a fixed menu of narrower versions: price caps and floors, edge and chance floors,
            one bet per game, and price cap with edge floor pairs. Top N a slate is shown but never switched to, because it needs a daily lock.
          </p>
          <p className="mt-2">
            A version passes when both halves of the season made money, it kept {MIN_BETS}+ bets and {MIN_WINS}+ winners, it drops at least 10% of the bets, and it
            either makes more units (by 1u or 5%) or keeps 75%+ of the units on half the bets or fewer. A market changes its cut at most once a week; a cut you switch
            back from is not tried again for 30 days. Once kept, a cut is part of the slice: the learner&apos;s record, its rollback rule and the next check all
            use the cut bets, and the next check looks for a sharper version on top of it.
          </p>
        </Disclosure>
      </div>
    </main>
  );
}
