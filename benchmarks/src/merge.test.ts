import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeResults } from "./merge.ts";
import { renderResults, type Results } from "./report.ts";
import { STAGE_FIELDS, type Stage, type StageRun, STAGES } from "./stages.ts";

/** The committed results, as a fixture with every stage filled. */
const full = JSON.parse(
  readFileSync(new URL("../results/latest.json", import.meta.url), "utf8"),
) as Results;

const machine = (cpu: string, durationSec: number): StageRun => ({
  date: "2026-12-20T10:00:00.000Z",
  cpu,
  cores: 4,
  memoryGiB: 16,
  platform: "linux 6.11.0 (x64)",
  node: String(full.meta["node"]),
  loadAverageAtStart: [1, 1, 1],
  loadAverageAtEnd: [2, 2, 2],
  durationSec,
});

/** What a run with BENCH_STAGES=<stages> and BENCH_OUT writes: only its stages filled. */
function partial(stages: readonly Stage[], cpu: string, date: string): Results {
  const out: Results = {
    ...full,
    meta: {
      ...full.meta,
      date,
      cpu,
      durationSec: stages.length * 10,
      stages: Object.fromEntries(stages.map((stage) => [stage, machine(cpu, 10)])),
    },
    runtime: {},
    sizes: {},
    memory: {},
    typecheck: {},
    typecost: undefined,
    firstload: undefined,
    hydration: undefined,
  };
  for (const stage of stages) {
    Object.assign(out, { [STAGE_FIELDS[stage]]: full[STAGE_FIELDS[stage]] });
  }
  return out;
}

describe("mergeResults", () => {
  const groups: Stage[][] = [
    ["runtime"],
    ["size", "memory", "typecheck"],
    ["typecost"],
    ["firstload", "hydration"],
  ];
  const partials = groups.map((stages, i) =>
    partial(stages, `CPU ${i}`, `2026-12-20T10:0${i}:00.000Z`),
  );

  it("takes every stage whole from the partial that ran it", () => {
    const { results, missing } = mergeResults([...partials].reverse());
    expect(missing).toEqual([]);
    for (const stage of STAGES) {
      expect(results[STAGE_FIELDS[stage]]).toEqual(full[STAGE_FIELDS[stage]]);
    }
    expect(results.adapters).toEqual(full.adapters);
    expect(results.correctness).toEqual(full.correctness);
  });

  it("records each stage's machine, and the run's last start and slowest share", () => {
    const { results } = mergeResults(partials);
    expect(Object.keys(results.meta.stages ?? {})).toEqual([...STAGES]);
    expect(results.meta.stages?.runtime?.cpu).toBe("CPU 0");
    expect(results.meta.stages?.hydration?.cpu).toBe("CPU 3");
    expect(results.meta["cpu"]).toBe("CPU 0"); // the runtime share's machine
    expect(results.meta["date"]).toBe("2026-12-20T10:03:00.000Z");
    expect(results.meta["durationSec"]).toBe(30);
    expect(results.meta["partials"]).toBe(4);
  });

  it("lists every stage's machine in the README when the stages ran on several", () => {
    const text = renderResults(mergeResults(partials).results);
    expect(text).toContain("The stages ran on 4 machines");
    expect(text).toContain("- runtime: CPU 0 (4 cores, 16 GiB)");
    expect(text).toContain("- hydration: CPU 3 (4 cores, 16 GiB)");
    expect(renderResults(full)).toContain(`Last run: ${String(full.meta["date"]).slice(0, 10)} · `);
  });

  it("reports the stages no partial ran", () => {
    expect(mergeResults(partials.slice(0, 2)).missing).toEqual([
      "typecost",
      "firstload",
      "hydration",
    ]);
  });

  it("refuses a stage run twice, partials of different commits, and results with no stages", () => {
    expect(() => mergeResults([...partials, partial(["memory"], "CPU 9", "x")])).toThrow(
      "two partial results ran the memory stage",
    );
    const other = partial(["typecost"], "CPU 2", "x");
    other.meta["typedintlCommit"] = "0000000";
    expect(() => mergeResults([partials[0]!, other])).toThrow("differ in typedintlCommit");
    const unstaged: Results = { ...full, meta: { ...full.meta, stages: undefined } };
    expect(() => mergeResults([unstaged])).toThrow("records no stage");
  });
});
