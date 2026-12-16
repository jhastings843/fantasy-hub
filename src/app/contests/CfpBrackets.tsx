"use client";

// One bracket area with a switch between Jack's CFP pools: JLCS Event #1 and
// the $25 tailgate pool. Both views stay mounted, so the JLCS worker run is
// kept when switching. #tailgate in the URL opens the pool view.

import { useSyncExternalStore } from "react";
import type { ContestConfig, ContestData } from "@/lib/contests";
import type { TailgateFile } from "@/lib/contests/tailgate";
import ContestsView from "./ContestsView";
import TailgatePool from "./TailgatePool";
import c from "./contests.module.css";

type Pool = "jlcs" | "tailgate";

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

export default function CfpBrackets({ config, data, tailgate, stale }: { config: ContestConfig; data: ContestData; tailgate: TailgateFile; stale: boolean }) {
  const pool: Pool = useSyncExternalStore(subscribe, () => (window.location.hash === "#tailgate" ? "tailgate" : "jlcs"), () => "jlcs");

  const pick = (p: Pool) => {
    history.replaceState(null, "", p === "tailgate" ? "#tailgate" : window.location.pathname + window.location.search);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  const two = tailgate.scenarios[0];
  const POOLS: { id: Pool; label: string; sub: string }[] = [
    { id: "jlcs", label: "JLCS Event #1", sub: `${config.defaultFieldSize} entries est · points` },
    { id: "tailgate", label: "$25 tailgate pool", sub: `${two.nOpp + 1} brackets · cash` },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className={c.poolSwitch} role="tablist" aria-label="CFP pool">
        {POOLS.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={pool === p.id} onClick={() => pick(p.id)}>
            <span>{p.label}</span>
            <small>{p.sub}</small>
          </button>
        ))}
      </div>
      <div hidden={pool !== "jlcs"}>
        <ContestsView config={config} data={data} />
      </div>
      <div hidden={pool !== "tailgate"}>
        <TailgatePool run={tailgate} stale={stale} config={config} data={data} />
      </div>
    </div>
  );
}
