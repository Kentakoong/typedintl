/**
 * Merges partial results, each from a run of some stages on its own machine (`BENCH_STAGES`,
 * `BENCH_OUT`), into one results file. A stage's numbers come whole from one partial, so every
 * table still comes from one machine; `meta.stages` records each stage's machine.
 */
import type { Results } from "./report.ts";
import { STAGE_FIELDS, type Stage, STAGES } from "./stages.ts";

export interface MergeOutcome {
  results: Results;
  /** Stages no partial ran (filtered out, or a job that failed to upload). */
  missing: Stage[];
}

export function mergeResults(partials: readonly Results[]): MergeOutcome {
  const owners = new Map<Stage, Results>();
  for (const partial of partials) {
    const ran = STAGES.filter((stage) => partial.meta.stages?.[stage] !== undefined);
    if (ran.length === 0) {
      throw new Error("a partial result records no stage in meta.stages (written by BENCH_OUT)");
    }
    for (const stage of ran) {
      if (owners.has(stage)) throw new Error(`two partial results ran the ${stage} stage`);
      owners.set(stage, partial);
    }
  }
  const base = owners.get("runtime") ?? partials[0];
  if (base === undefined) throw new Error("no partial results to merge");
  for (const partial of partials) {
    for (const key of ["typedintlCommit", "node"] as const) {
      if (partial.meta[key] !== base.meta[key]) {
        throw new Error(
          `partial results differ in ${key}: ${String(partial.meta[key])} and ${String(base.meta[key])}`,
        );
      }
    }
    if (JSON.stringify(partial.meta.versions) !== JSON.stringify(base.meta.versions)) {
      throw new Error("partial results measured different package versions");
    }
  }

  const merged: Results = {
    ...base,
    meta: {
      ...base.meta,
      // The run's measuring time is its slowest share; its date the last share to finish.
      date: partials.map((p) => String(p.meta["date"])).sort((a, b) => b.localeCompare(a))[0],
      durationSec: Math.max(...partials.map((p) => Number(p.meta["durationSec"] ?? 0))),
      stages: {},
      /** How many machines ran the stages: the report then lists each stage's machine. */
      partials: partials.length,
    },
    correctness:
      base.correctness ??
      partials.find((p) => Object.keys(p.correctness ?? {}).length > 0)?.correctness,
    runtime: {},
    sizes: {},
    memory: {},
    typecheck: {},
    typecost: undefined,
    firstload: undefined,
    hydration: undefined,
  };
  const missing: Stage[] = [];
  for (const stage of STAGES) {
    const owner = owners.get(stage);
    if (owner === undefined) {
      missing.push(stage);
      continue;
    }
    const field = STAGE_FIELDS[stage];
    Object.assign(merged, { [field]: owner[field] });
    merged.meta.stages = { ...merged.meta.stages, [stage]: owner.meta.stages?.[stage] };
  }
  return { results: merged, missing };
}
