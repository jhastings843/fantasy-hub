// The contest optimizer off the main thread: simulating the playoff and the
// field takes a second or two. The page asks for one run, then rescores
// (field size, objective) against the same sims, which is fast and stays here.

import { optimizeContest, rescoreContest, type ContestConfig, type ContestData, type ContestResult, type Objective } from "@/lib/contests";

/** The result without the sim tables (kept here for rescoring, never posted). */
export type ResultView = Omit<ContestResult, "state">;

export type ToWorker =
  | { type: "run"; id: number; config: ContestConfig; data: ContestData; fieldSize: number; objective: Objective; T: number; K: number; seed: number }
  | { type: "rescore"; id: number; fieldSize: number; objective: Objective };
export type FromWorker = { type: "result"; id: number; result: ResultView; ms: number } | { type: "error"; id: number; message: string };

let full: ContestResult | null = null;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

function view(r: ContestResult): ResultView {
  const { state: _state, ...rest } = r;
  void _state;
  return rest;
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    const t0 = performance.now();
    if (m.type === "run") {
      full = optimizeContest(m.config, m.data, { fieldSize: m.fieldSize, objective: m.objective, T: m.T, K: m.K, seed: m.seed });
    } else {
      if (!full) throw new Error("Optimizer not run yet");
      full = rescoreContest(full, m.fieldSize, { objective: m.objective });
    }
    post({ type: "result", id: m.id, result: view(full), ms: performance.now() - t0 });
  } catch (err) {
    post({ type: "error", id: m.id, message: err instanceof Error ? err.message : String(err) });
  }
};
