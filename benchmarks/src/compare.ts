/**
 * `pnpm bench:compare`: prepare every library's catalogs, verify every output, then measure
 * runtime (one fresh process per library × scenario × round), bundle size, retained memory and
 * type-checking cost. Writes `results/latest.json` and the tables in `README.md`.
 *
 * Environment: BENCH_ROUNDS (default 5), BENCH_MIN_CPU_MS (default 300 per sample run),
 * BENCH_ONLY (comma-separated library ids and/or stage names: only those run),
 * BENCH_SKIP (comma-separated stage names). Stages: runtime, size, memory, typecheck (the library
 * comparison), typecost, firstload, hydration (typedintl's namespace benches).
 *
 * For a run split across machines (the release workflow runs stage groups on separate runners):
 * BENCH_STAGES (comma-separated stage names) is the share of this process, narrowed further by
 * BENCH_ONLY and BENCH_SKIP; BENCH_OUT is a file to write the partial results to, leaving
 * `results/latest.json` and the README alone. `pnpm --filter @typedintl/benchmarks report --merge
 * <dir>` then merges every partial under <dir> (see merge.ts).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import type { Adapter } from "./adapter.ts";
import { ADAPTERS, type AdapterId } from "./adapters/index.ts";
import { scaleCatalog } from "./messages.ts";
import { GEN, RESULTS, ROOT, writeFile } from "./paths.ts";
import { compileParaglide, prepareCatalogs } from "./prepare.ts";
import { rankChanges, writeReadme } from "./report.ts";
import { SCENARIOS, type ScenarioId } from "./scenarios.ts";
import { measureSizes } from "./sizes.ts";
import { isStage, LIBRARY_STAGES, type Stage, type StageRun, STAGES } from "./stages.ts";
import {
  projectDir,
  runTsc,
  TYPED_LIBS,
  verifyTyped,
  writeTypecheckProjects,
} from "./typecheck.ts";
import type { CheckResult, MemoryStats, RuntimeStats } from "./worker.ts";
import { bundleWorkers, runWorker } from "./workers.ts";

const env = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const ROUNDS = env("BENCH_ROUNDS", 5);
const MEMORY_RUNS = 3;
const TSC_RUNS = 3;
export { STAGES } from "./stages.ts";
const list = (name: string): string[] =>
  (process.env[name] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const skip = new Set(list("BENCH_SKIP"));
const only = list("BENCH_ONLY");
const share = list("BENCH_STAGES");
for (const item of [...skip, ...only, ...share]) {
  if (!isStage(item) && (share.includes(item) || !ADAPTERS.includes(item as AdapterId))) {
    throw new Error(`unknown stage or library "${item}" (stages: ${STAGES.join(", ")})`);
  }
}
const onlyStages = only.filter(isStage);
const onlyLibs = only.filter((item) => ADAPTERS.includes(item as AdapterId));
const runs = (stage: Stage): boolean =>
  !skip.has(stage) &&
  (share.length === 0 || share.includes(stage)) &&
  (onlyStages.length === 0 || onlyStages.includes(stage));
const LIBS: readonly AdapterId[] =
  onlyLibs.length > 0 ? ADAPTERS.filter((id) => onlyLibs.includes(id)) : ADAPTERS;
const OUT = process.env["BENCH_OUT"] ?? "";

const log = (line: string): void => {
  process.stderr.write(`[bench] ${line}\n`);
};

export interface RuntimeCell {
  status: "ok";
  opsPerSec: number;
  /** Best (lowest) per-round median, ns per call. */
  median: number;
  /** p75 and RME of the round with the best median. */
  p75: number;
  rme: number;
  /** (slowest − fastest round median) / fastest, percent. */
  spread: number;
  rounds: number[];
}
export type RuntimeEntry = RuntimeCell | Exclude<CheckResult, { status: "ok" }>;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};
const rotate = <T>(list: readonly T[], by: number): T[] =>
  list.map((_, i) => list[(i + by) % list.length] as T);

/** Every package whose version is recorded (libraries, then the measuring tools). */
const PACKAGES = [
  "@typedintl/core",
  "@typedintl/cli",
  "i18next",
  "i18next-icu",
  "intl-messageformat",
  "@formatjs/intl",
  "@formatjs/cli",
  "use-intl",
  "@lingui/core",
  "@lingui/cli",
  "@inlang/paraglide-js",
  "@inlang/plugin-message-format",
  "typesafe-i18n",
  "rosetta",
  "esbuild",
  "mitata",
  "typescript",
  "typescript-5.9",
  "vite",
];

function packageVersion(name: string): string {
  const file = realpathSync(join(ROOT, "node_modules", name, "package.json"));
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
}

/**
 * The commit that was benchmarked: the workflow passes the SHA it checked out (`github.sha`), and a
 * local run reads HEAD. A run on a branch that is later squash-merged records the branch commit:
 * update `typedintlCommit` in results/latest.json to the merged commit when committing the results.
 */
function gitCommit(): string {
  const fromCi = process.env["BENCH_COMMIT"];
  if (fromCi !== undefined && fromCi !== "") return fromCi.slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

async function adapterMeta(): Promise<
  Record<string, Pick<Adapter, "label" | "packages" | "notes" | "na">>
> {
  const out: Record<string, Pick<Adapter, "label" | "packages" | "notes" | "na">> = {};
  for (const id of ADAPTERS) {
    const adapter = (await import(`./adapters/${id}.ts`)) as { default: Adapter };
    const { label, packages, notes, na } = adapter.default;
    out[id] = { label, packages, notes: notes ?? {}, na: na ?? {} };
  }
  return out;
}

function machine() {
  const cpus = os.cpus();
  return {
    date: new Date().toISOString(),
    node: process.version,
    v8: process.versions.v8,
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    cpu: cpus[0]?.model ?? "unknown",
    cores: cpus.length,
    memoryGiB: Math.round(os.totalmem() / 2 ** 30),
    loadAverageAtStart: os.loadavg().map((n) => Math.round(n * 100) / 100),
    typedintlCommit: gitCommit(),
    rounds: ROUNDS,
    minCpuMsPerSample: env("BENCH_MIN_CPU_MS", 300),
  };
}

function correctness(): Record<string, Record<ScenarioId, CheckResult>> {
  const out: Record<string, Record<ScenarioId, CheckResult>> = {};
  for (const id of LIBS) {
    out[id] = runWorker<Record<ScenarioId, CheckResult>>(id, ["check"]);
    const bad = Object.entries(out[id]).filter(
      ([, r]) => r.status === "mismatch" || r.status === "error",
    );
    log(
      `check ${id}: ${bad.length === 0 ? "ok" : `EXCLUDED ${bad.map(([s, r]) => `${s} (${JSON.stringify(r)})`).join(", ")}`}`,
    );
  }
  return out;
}

function runtime(
  checks: Record<string, Record<ScenarioId, CheckResult>>,
): Record<string, Partial<Record<ScenarioId, RuntimeEntry>>> {
  const samples: Record<string, Partial<Record<ScenarioId, RuntimeStats[]>>> = {};
  const out: Record<string, Partial<Record<ScenarioId, RuntimeEntry>>> = {};
  for (const id of LIBS) {
    out[id] = {};
    samples[id] = {};
    for (const scenario of SCENARIOS) {
      const verdict = checks[id]?.[scenario];
      if (verdict !== undefined && verdict.status !== "ok") out[id][scenario] = verdict;
    }
  }
  for (let round = 0; round < ROUNDS; round++) {
    // Alternate scenario order and rotate library order every round, so drift in machine load
    // does not systematically favour whoever runs first.
    const scenarios = round % 2 === 0 ? [...SCENARIOS] : [...SCENARIOS].reverse();
    for (const scenario of scenarios) {
      const libs = rotate(LIBS, round % LIBS.length);
      for (const id of round % 2 === 0 ? libs : libs.reverse()) {
        if (out[id]?.[scenario] !== undefined) continue; // N/A or excluded
        const result = runWorker<RuntimeStats | CheckResult>(id, ["runtime", scenario]);
        if (result.status !== "ok" || !("median" in result)) {
          throw new Error(
            `${id}/${scenario} passed the check but failed in its timing run: ${JSON.stringify(result)}`,
          );
        }
        (samples[id]![scenario] ??= []).push(result);
      }
      log(`round ${round + 1}/${ROUNDS} ${scenario}`);
    }
  }
  for (const id of LIBS) {
    for (const scenario of SCENARIOS) {
      const runs = samples[id]?.[scenario];
      if (runs === undefined || runs.length === 0) continue;
      const best = runs.reduce((a, b) => (b.median < a.median ? b : a));
      const medians = runs.map((r) => r.median);
      out[id]![scenario] = {
        status: "ok",
        opsPerSec: 1e9 / best.median,
        median: best.median,
        p75: best.p75,
        rme: best.rme,
        spread: ((Math.max(...medians) - best.median) / best.median) * 100,
        rounds: medians,
      };
    }
  }
  return out;
}

function memory(): Record<string, { afterLoad: number; afterFormat: number; runs: MemoryStats[] }> {
  const runs: Record<string, MemoryStats[]> = {};
  for (let run = 0; run < MEMORY_RUNS; run++) {
    const libs = rotate(LIBS, run);
    for (const id of run % 2 === 0 ? libs : libs.reverse()) {
      (runs[id] ??= []).push(runWorker<MemoryStats>(id, ["memory", "scale5000"], true));
    }
    log(`memory run ${run + 1}/${MEMORY_RUNS}`);
  }
  return Object.fromEntries(
    Object.entries(runs).map(([id, list]) => [
      id,
      {
        afterLoad: median(list.map((r) => r.afterLoad)),
        afterFormat: median(list.map((r) => r.afterFormat)),
        runs: list,
      },
    ]),
  );
}

async function typecheck(): Promise<
  Record<string, { keys10: number; keys2000: number; delta: number }>
> {
  await writeTypecheckProjects([10, 2000], async (dir, messages) => {
    const nested: Record<string, Record<string, unknown>> = {};
    for (const [key, value] of Object.entries(scaleCatalog("paraglide", messages, "en"))) {
      const [section = "", item = ""] = key.split("_");
      (nested[section] ??= {})[item] = value;
    }
    await compileParaglide({
      work: join(GEN, "tmp", "paraglide-tsc", String(messages.length)),
      out: dir,
      messages: { en: nested },
      target: "browser",
    });
  });
  for (const lib of TYPED_LIBS) verifyTyped(lib, 10);
  const times: Record<string, { 10: number[]; 2000: number[] }> = {};
  for (let run = 0; run < TSC_RUNS; run++) {
    for (const lib of rotate(TYPED_LIBS, run)) {
      const entry = (times[lib] ??= { 10: [], 2000: [] });
      entry[10].push(runTsc(projectDir(lib, 10)));
      entry[2000].push(runTsc(projectDir(lib, 2000)));
    }
    log(`typecheck run ${run + 1}/${TSC_RUNS}`);
  }
  return Object.fromEntries(
    Object.entries(times).map(([lib, t]) => {
      const keys10 = median(t[10]);
      const keys2000 = median(t[2000]);
      return [lib, { keys10, keys2000, delta: keys2000 - keys10 }];
    }),
  );
}

const loadAverage = (): number[] => os.loadavg().map((n) => Math.round(n * 100) / 100);

/** Every stage that ran, with its machine, load and duration (`meta.stages`). */
const stageRuns: Partial<Record<Stage, StageRun>> = {};

/** Runs a stage when it is selected and records where and how long it ran. */
async function stage<T, F>(name: Stage, measure: () => T | Promise<T>, skipped: F): Promise<T | F> {
  if (!runs(name)) return skipped;
  const loadAverageAtStart = loadAverage();
  const started = performance.now();
  const result = await measure();
  const cpus = os.cpus();
  stageRuns[name] = {
    date: new Date().toISOString(),
    cpu: cpus[0]?.model ?? "unknown",
    cores: cpus.length,
    memoryGiB: Math.round(os.totalmem() / 2 ** 30),
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    node: process.version,
    loadAverageAtStart,
    loadAverageAtEnd: loadAverage(),
    durationSec: Math.round((performance.now() - started) / 100) / 10,
  };
  log(`stage ${name} done in ${stageRuns[name].durationSec}s`);
  return result;
}

async function main(): Promise<void> {
  if (!STAGES.some(runs)) {
    log("no stage selected (BENCH_STAGES, BENCH_ONLY, BENCH_SKIP): nothing to run");
    return;
  }
  const started = performance.now();
  const latest = join(RESULTS, "latest.json");
  const previous: unknown = existsSync(latest)
    ? JSON.parse(readFileSync(latest, "utf8"))
    : undefined;

  const libraries = LIBRARY_STAGES.some(runs);
  if (libraries) {
    log("preparing catalogs (Lingui, Paraglide, formatjs, typedintl compilers)");
    await prepareCatalogs();
    await bundleWorkers();
  }
  const meta = machine();
  const versions = Object.fromEntries(PACKAGES.map((name) => [name, packageVersion(name)]));

  if (libraries) log("correctness check");
  const checks = libraries ? correctness() : {};
  if (libraries) log(`prepared in ${Math.round((performance.now() - started) / 1000)}s`);
  const results = {
    meta: { ...meta, versions },
    adapters: await adapterMeta(),
    correctness: checks,
    runtime: await stage("runtime", () => runtime(checks), {}),
    sizes: await stage("size", measureSizes, {}),
    memory: await stage("memory", memory, {}),
    typecheck: await stage("typecheck", typecheck, {}),
    typecost: await stage(
      "typecost",
      async () => (await import("./typecost.ts")).measureTypecost(log),
      undefined,
    ),
    firstload: await stage(
      "firstload",
      async () => (await import("./firstload.ts")).measureFirstLoad(),
      undefined,
    ),
    hydration: await stage(
      "hydration",
      async () => (await import("./hydration.ts")).measureHydration(log),
      undefined,
    ),
  };
  log("stages done");
  const finished = {
    ...results,
    meta: {
      ...results.meta,
      loadAverageAtEnd: loadAverage(),
      durationSec: Math.round((performance.now() - started) / 1000),
      stages: stageRuns,
    },
  };
  if (OUT !== "") {
    writeFile(OUT, `${JSON.stringify(finished, null, 2)}\n`);
    log(`wrote the partial results to ${OUT} in ${finished.meta.durationSec}s`);
    return;
  }
  writeFile(latest, `${JSON.stringify(finished, null, 2)}\n`);
  writeReadme(finished);
  if (previous !== undefined) {
    for (const line of rankChanges(previous, finished)) log(line);
  }
  log(`wrote ${latest} and README.md tables in ${finished.meta.durationSec}s`);
}

await main();
