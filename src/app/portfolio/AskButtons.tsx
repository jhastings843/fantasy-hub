"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Clock } from "lucide-react";

// Yes / Remind me (Jack, 2026-12-22): the nightly advisor kept asking whether
// the old $609.11 VOO limit was canceled, with no way to answer. Each question
// (an advisor action's `ask`, or a cash-plan step past its backstop) gets two
// buttons. The answer goes to Redis; Jack's Mac claims it within a minute,
// files it for the advisor (never asks again on "done") and reposts the page.

type Answer = "done" | "remind";
type State = { kind: "idle" } | { kind: "sending"; answer: Answer } | { kind: "saved"; answer: Answer } | { kind: "error" };

const SAVED: Record<Answer, string> = {
  done: "Got it. Tonight's review won't ask again.",
  remind: "OK, it'll ask again tomorrow.",
};

export function AskButtons({
  k,
  kind,
  symbol,
  question,
  answered,
}: {
  k: string;
  kind: "action" | "cash";
  symbol?: string;
  question: string;
  answered?: string | null;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>(answered === "remind" ? { kind: "saved", answer: "remind" } : { kind: "idle" });

  async function send(answer: Answer) {
    setState({ kind: "sending", answer });
    try {
      const res = await fetch("/api/portfolio/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: k, kind, symbol, text: question, answer }),
      });
      if (res.status === 401) {
        router.push("/unlock");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setState({ kind: "saved", answer });
    } catch {
      setState({ kind: "error" });
    }
  }

  if (answered === "done" || (state.kind === "saved" && state.answer === "done")) {
    return (
      <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-hh-pos" aria-live="polite">
        <Check size={14} strokeWidth={2.6} aria-hidden />
        {answered === "done" ? "You said done" : SAVED.done}
      </div>
    );
  }

  const busy = state.kind === "sending";
  const btn =
    "inline-flex h-9 items-center gap-1.5 rounded-[6px] border px-3 text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hh-accent disabled:cursor-wait disabled:opacity-60";
  return (
    <div className="mt-1.5 flex flex-col gap-2 rounded-[6px] border border-hh-line bg-hh-panel px-3 py-2.5">
      <span className="text-sm font-semibold leading-snug text-hh-ink">{question}</span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => send("done")}
          className={`${btn} border-hh-pos bg-hh-pos/10 text-hh-pos hover:bg-hh-pos/20`}
        >
          <Check size={14} strokeWidth={2.6} aria-hidden />
          {busy && state.answer === "done" ? "Saving" : "Yes, done"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => send("remind")}
          className={`${btn} border-hh-line bg-transparent text-hh-ink-2 hover:border-hh-ink-2`}
        >
          <Clock size={14} strokeWidth={2.4} aria-hidden />
          {busy && state.answer === "remind" ? "Saving" : "Not yet, remind me"}
        </button>
        {(state.kind === "saved" || state.kind === "error") && (
          <span aria-live="polite" className={`text-xs ${state.kind === "error" ? "text-hh-neg" : "text-hh-muted"}`}>
            {state.kind === "error" ? "Couldn't save. Try again in a moment." : SAVED[state.answer]}
          </span>
        )}
      </div>
    </div>
  );
}
