import { Session } from "node:inspector";

export { heapAfterGc } from "./complexity.js";

const session = new Session();
session.connect();

/** A synchronous inspector call (an in-process session answers before `post` returns). */
function post(method: string, params?: object): unknown {
  let result: unknown;
  let failure: unknown;
  let answered = false;
  session.post(method, params, (error, value) => {
    answered = true;
    failure = error;
    result = value;
  });
  if (!answered) throw new Error(`inspector ${method} did not answer synchronously`);
  if (failure !== null && failure !== undefined) {
    throw failure instanceof Error
      ? failure
      : new Error(`inspector ${method} failed`, { cause: failure });
  }
  return result;
}

/**
 * Bytes allocated while `fn` runs `calls` times: V8's sampling heap profiler with a 1-byte
 * interval records every allocation (an allocation observer sees each one), and keeping the
 * samples of objects collected since makes the sum the total allocated, not what survived. Unlike
 * the young generation's used size, a scavenge cannot hide bytes, and the result is the same on
 * every run.
 */
export function allocatedBytes(fn: () => unknown, calls: number): number {
  post("HeapProfiler.enable");
  post("HeapProfiler.startSampling", {
    samplingInterval: 1,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  let sink = 0;
  for (let index = 0; index < calls; index++) sink += fn() === undefined ? 0 : 1;
  const stopped = post("HeapProfiler.stopSampling");
  post("HeapProfiler.disable");
  const samples: unknown =
    typeof stopped === "object" && stopped !== null
      ? Reflect.get(Reflect.get(stopped, "profile") ?? {}, "samples")
      : undefined;
  if (!Array.isArray(samples)) throw new TypeError("HeapProfiler.stopSampling: no samples");
  let total = 0;
  for (const sample of samples) {
    const size: unknown =
      typeof sample === "object" && sample !== null ? Reflect.get(sample, "size") : 0;
    total += typeof size === "number" ? size : 0;
  }
  // Read `sink` so the loop is not optimized away.
  return sink < 0 ? Number.NaN : total;
}

const noop = (): number => 1;

/**
 * Bytes allocated per call of `fn`, after a warm-up (so it runs optimized): the allocated bytes
 * of {@link allocatedBytes} minus those of a no-op loop, the median of five runs. A run that
 * (re)compiled code reads a few bytes per call more, so at least three runs must agree with the
 * median, within a byte or 3%.
 */
export function bytesPerCall(fn: () => unknown, calls = 20_000): number {
  for (let index = 0; index < 50_000; index++) fn();
  const runs: number[] = [];
  for (let run = 0; run < 5; run++) {
    runs.push((allocatedBytes(fn, calls) - allocatedBytes(noop, calls)) / calls);
  }
  const median = runs.toSorted((left, right) => left - right)[2] ?? Number.NaN;
  const tolerance = Math.max(1, median * 0.03);
  const agreeing = runs.filter((bytes) => Math.abs(bytes - median) <= tolerance).length;
  if (agreeing < 3) throw new Error(`bytesPerCall() runs disagree: ${runs.join(", ")} B/call`);
  return median;
}
