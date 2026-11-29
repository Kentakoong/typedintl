/**
 * Runs inside one process per library (bundled per adapter by `compare.ts`, libraries external).
 *
 *   node worker.mjs check                   formats every scenario twice, reports outputs
 *   node worker.mjs runtime <scenario>      correctness check, warm-up, then mitata `measure`
 *   node --expose-gc worker.mjs memory <set>  retained heap after load and after formatting all
 */
import { do_not_optimize, measure } from "mitata";
import type { Adapter } from "./adapter.ts";
import { scaleMessages } from "./messages.ts";
import type { CatalogSet } from "./paths.ts";
import { EXPECTED, SCENARIOS, type ScenarioId } from "./scenarios.ts";

export const RESULT_MARKER = "@@BENCH_RESULT ";

/** Shape of a `runtime` result line. */
export interface RuntimeStats {
  status: "ok";
  /** Nanoseconds per call. */
  median: number;
  p75: number;
  mean: number;
  min: number;
  /** Relative margin of error of the mean at 95% confidence, in percent. */
  rme: number;
  samples: number;
}

export type CheckResult =
  | { status: "ok"; output: string }
  | { status: "na"; reason: string }
  | { status: "mismatch"; output: string; expected: string }
  | { status: "error"; error: string };

export interface MemoryStats {
  /** Bytes retained after loading the catalogs into an instance (both locales). */
  afterLoad: number;
  /** Bytes retained after formatting every key once in both locales. */
  afterFormat: number;
}

const env = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

function emit(value: unknown): void {
  process.stdout.write(`${RESULT_MARKER}${JSON.stringify(value)}\n`);
}

function checkOne(adapter: Adapter, id: ScenarioId, fn: (() => string) | undefined): CheckResult {
  if (fn === undefined) return { status: "na", reason: adapter.na?.[id] ?? "not supported" };
  try {
    // Twice: a case that leaves state behind (locale switches) must still be correct.
    const first = fn();
    const second = fn();
    const output = first === second ? first : `${first} ≠ ${second}`;
    return output === EXPECTED[id]
      ? { status: "ok", output }
      : { status: "mismatch", output, expected: EXPECTED[id] };
  } catch (error) {
    return { status: "error", error: error instanceof Error ? error.message : String(error) };
  }
}

async function check(adapter: Adapter): Promise<void> {
  const cases = await adapter.cases();
  const out: Partial<Record<ScenarioId, CheckResult>> = {};
  for (const id of SCENARIOS) out[id] = checkOne(adapter, id, cases[id]);
  emit(out);
}

function stats(samples: readonly number[], p50: number, p75: number, min: number): RuntimeStats {
  const n = samples.length;
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1);
  const rme = ((1.96 * Math.sqrt(variance / n)) / mean) * 100;
  return { status: "ok", median: p50, p75, mean, min, rme, samples: n };
}

async function runtime(adapter: Adapter, id: ScenarioId): Promise<void> {
  const cases = await adapter.cases();
  const fn = cases[id];
  const verdict = checkOne(adapter, id, fn);
  if (verdict.status !== "ok" || fn === undefined) {
    emit(verdict);
    return;
  }
  const run = (): void => do_not_optimize(fn());
  // Explicit warm-up so every library reaches its optimized tier before sampling.
  const warmupMs = env("BENCH_WARMUP_MS", 150);
  const started = performance.now();
  for (let i = 0; i < 1000 || performance.now() - started < warmupMs; i++) run();
  const result = await measure(run, {
    min_cpu_time: env("BENCH_MIN_CPU_MS", 300) * 1e6,
    min_samples: 24,
  });
  emit(stats(result.samples, result.p50, result.p75, result.min));
}

declare const gc: (() => void) | undefined;

function heapAfterGc(): number {
  if (typeof gc !== "function") throw new Error("memory mode needs node --expose-gc");
  for (let i = 0; i < 3; i++) gc();
  return process.memoryUsage().heapUsed;
}

const retained: unknown[] = [];

async function memory(adapter: Adapter, set: CatalogSet): Promise<void> {
  const messages = scaleMessages(set === "scale5000" ? 5000 : 200);
  // Warm the library first (lazy internals, Intl objects) so the baseline includes them.
  const cases = await adapter.cases();
  for (const fn of Object.values(cases)) fn();
  retained.push(cases);
  const base = heapAfterGc();
  const instance = await adapter.scale(set, messages);
  retained.push(instance.retain);
  const afterLoad = heapAfterGc() - base;
  retained.push(instance.formatAll());
  const afterFormat = heapAfterGc() - base;
  emit({ afterLoad, afterFormat } satisfies MemoryStats);
}

export async function main(adapter: Adapter): Promise<void> {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "check") await check(adapter);
  else if (mode === "runtime" && SCENARIOS.includes(arg as ScenarioId)) {
    await runtime(adapter, arg as ScenarioId);
  } else if (mode === "memory") await memory(adapter, (arg ?? "scale5000") as CatalogSet);
  else throw new Error(`unknown worker mode: ${String(mode)} ${String(arg)}`);
}
