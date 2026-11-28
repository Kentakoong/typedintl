/**
 * Shared helpers for concurrency, scaling and robustness tests.
 *
 * Scaling checks compare CPU time (`process.cpuUsage()`), never wall-clock time: other processes
 * competing for cores do not inflate it. Sizes are alternated and the best of N rounds is kept, so
 * a load spike hits both sizes or neither. Thresholds sit between the expected and the failing
 * growth (see {@link midpoint}), as the simpleSyntax ReDoS check in security.test.ts does.
 */

/** CPU time (µs) this process spends running `work`. */
export function cpuMicros(work: () => unknown): number {
  const start = process.cpuUsage();
  work();
  const used = process.cpuUsage(start);
  return used.user + used.system;
}

/** Best-of-N CPU time for a small and a large input size, and their ratio. */
export interface Growth {
  readonly small: number;
  readonly large: number;
  readonly ratio: number;
}

/** Options for {@link measureGrowth}. */
export interface GrowthOptions {
  /**
   * Rounds per size; the lowest time of each size is kept.
   * @default 5
   */
  readonly rounds?: number | undefined;
  /**
   * Lower bound (µs) for the small time, so timer resolution cannot inflate the ratio.
   * @default 500
   */
  readonly floor?: number | undefined;
}

/**
 * Best-of-N CPU time of `run(small)` and `run(large)`, alternating the two sizes after a JIT
 * warm-up of each.
 */
export function measureGrowth(
  run: (size: number) => unknown,
  sizes: readonly [small: number, large: number],
  options: GrowthOptions = {},
): Growth {
  const { rounds = 5, floor = 500 } = options;
  const [smallSize, largeSize] = sizes;
  run(smallSize);
  run(largeSize);
  let small = Number.POSITIVE_INFINITY;
  let large = Number.POSITIVE_INFINITY;
  for (let round = 0; round < rounds; round++) {
    small = Math.min(
      small,
      cpuMicros(() => run(smallSize)),
    );
    large = Math.min(
      large,
      cpuMicros(() => run(largeSize)),
    );
  }
  return { small, large, ratio: large / Math.max(small, floor) };
}

/**
 * Geometric midpoint between the growth a correct implementation shows and the growth of the
 * regression to catch: `midpoint(4, 16)` is 8 for a linear-vs-quadratic check at 4x the size,
 * `midpoint(1, 10)` ≈ 3.2 for a constant-vs-linear check at 10x.
 */
export function midpoint(expected: number, failing: number): number {
  return Math.sqrt(expected * failing);
}

/**
 * {@link measureGrowth}, re-measured (up to `attempts` times) while the ratio is at or above
 * `threshold`. A real complexity regression fails every attempt; a one-off scheduling blip does
 * not. Returns the best attempt so the caller asserts on it.
 */
export function growthBelow(
  run: (size: number) => unknown,
  sizes: readonly [small: number, large: number],
  threshold: number,
  options: GrowthOptions & { readonly attempts?: number | undefined; readonly label?: string } = {},
): Growth {
  const { attempts = 3, label } = options;
  let best = measureGrowth(run, sizes, options);
  for (let attempt = 1; attempt < attempts && best.ratio >= threshold; attempt++) {
    const next = measureGrowth(run, sizes, options);
    if (next.ratio < best.ratio) best = next;
  }
  logGrowth(label, best, threshold);
  return best;
}

/** {@link cpuMicros} for async work (only meaningful when nothing else runs in the process). */
export async function cpuMicrosAsync(work: () => Promise<unknown>): Promise<number> {
  const start = process.cpuUsage();
  await work();
  const used = process.cpuUsage(start);
  return used.user + used.system;
}

/** Runs `run(0)`, `run(1)`, … one after another (never overlapping) and collects the results. */
export function inSequence<TResult>(
  count: number,
  run: (index: number) => Promise<TResult>,
): Promise<TResult[]> {
  return Array.from({ length: count }, (_, index) => index).reduce<Promise<TResult[]>>(
    async (previous, index) => [...(await previous), await run(index)],
    Promise.resolve([]),
  );
}

/** {@link measureGrowth} for async work. */
async function measureGrowthAsync(
  run: (size: number) => Promise<unknown>,
  sizes: readonly [small: number, large: number],
  options: GrowthOptions,
): Promise<Growth> {
  const { rounds = 5, floor = 500 } = options;
  const [smallSize, largeSize] = sizes;
  await run(smallSize);
  await run(largeSize);
  // Even indexes measure the small size, odd ones the large size: alternated.
  const times = await inSequence(rounds * 2, (index) =>
    cpuMicrosAsync(() => run(index % 2 === 0 ? smallSize : largeSize)),
  );
  const small = Math.min(...times.filter((_, index) => index % 2 === 0));
  const large = Math.min(...times.filter((_, index) => index % 2 === 1));
  return { small, large, ratio: large / Math.max(small, floor) };
}

/** {@link growthBelow} for async work: sizes alternated, best of N, re-measured over threshold. */
export async function growthBelowAsync(
  run: (size: number) => Promise<unknown>,
  sizes: readonly [small: number, large: number],
  threshold: number,
  options: GrowthOptions & { readonly label?: string } = {},
): Promise<Growth> {
  const attempts = await inSequence(3, () => measureGrowthAsync(run, sizes, options));
  const best = attempts.reduce((min, next) => (next.ratio < min.ratio ? next : min));
  logGrowth(options.label, best, threshold);
  return best;
}

function logGrowth(label: string | undefined, growth: Growth, threshold: number): void {
  if (label === undefined || process.env["TYPEDINTL_SCALE_LOG"] === undefined) return;
  process.stdout.write(
    `[scale] ${label}: ${growth.ratio.toFixed(2)}x (limit ${threshold.toFixed(1)}x; ${Math.round(growth.small)}µs -> ${Math.round(growth.large)}µs)\n`,
  );
}

/** Heap in use after full garbage collections. Needs `--expose-gc` (vitest.scale.config.ts). */
export function heapAfterGc(): number {
  const { gc } = globalThis;
  if (gc === undefined) throw new Error("heapAfterGc() needs node --expose-gc");
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}

/** Deterministic PRNG (mulberry32): the same seed gives the same sequence on every run. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A random element of `items` (which must not be empty). */
export function pick<TItem>(random: () => number, items: readonly TItem[]): TItem {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() from an empty list");
  return item;
}

/**
 * Yields to the event loop in a random way: not at all, a few microtasks, a macrotask
 * (`setImmediate`) or a short timer. Interleaves concurrent async flows differently per call.
 */
export async function randomYield(random: () => number): Promise<void> {
  const roll = random();
  if (roll < 0.25) return;
  if (roll < 0.55) {
    const ticks = 1 + Math.floor(random() * 4);
    for (let tick = 0; tick < ticks; tick++) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential microtask hops are the point
      await Promise.resolve();
    }
    return;
  }
  if (roll < 0.85) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, Math.floor(random() * 3));
  });
}
