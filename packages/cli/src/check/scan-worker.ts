import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { linkEncoderCodes } from "./form-encoders.js";
import { scanSourceFile, type FileScanResult, type ScanOptions } from "./scanner.js";

/** A file to scan. Omit `content` to have the scanner read it from `root` on disk. */
export interface ScanItem {
  readonly file: string;
  readonly content?: string | undefined;
}

/** Options for {@link scanSourceFiles}. */
export interface ScanBatchOptions extends ScanOptions {
  /**
   * Use a `worker_threads` pool for batches of at least `workerThreshold` files (falls back to
   * in-process scanning on failure). Below it, thread start-up costs more than it saves.
   */
  readonly useWorkers?: boolean | undefined;
  /** Upper bound on pool size; `1` disables workers. @default min(availableParallelism() - 1, 8) */
  readonly maxWorkers?: number | undefined;
  /** Smallest batch scanned on workers. @default 500, or 64 with a shared `pool` */
  readonly workerThreshold?: number | undefined;
  /** Directory that relative `file` paths resolve against when `content` is omitted. */
  readonly root?: string | undefined;
  /** Receives debug lines (pool size, fallbacks), e.g. for `typedintl check --verbose`. */
  readonly onDebug?: ((message: string) => void) | undefined;
  /**
   * Threads to scan on, kept running between calls (`typedintl check --workspace` scans every
   * package on one pool). Without it each call starts its own threads and stops them after.
   */
  readonly pool?: ScanPool | undefined;
}

/**
 * Scan threads shared by several {@link scanSourceFiles} calls. Create one with
 * {@link createScanPool} and `close()` it when done: running threads keep the process alive.
 */
export interface ScanPool {
  /** Most threads the pool starts; threads start on the first batch big enough to need them. */
  readonly size: number;
  /** Stops every thread. The pool can be used again: it starts new threads on demand. */
  close(): Promise<void>;
}

const RUN_EVENTS = ["message", "error", "exit"] as const;

/** Each pool's threads, `count` of them at most (`size` when `count` exceeds it), started on demand. */
const poolThreads = new WeakMap<ScanPool, (count: number) => Worker[]>();

interface WorkerResponse {
  readonly id: number;
  readonly results?: readonly FileScanResult[];
  readonly error?: string;
}

const WORKER_THRESHOLD = 500;
/**
 * Threshold when the caller shares a pool (`checkWorkspace`): its threads outlive one package, so
 * a small package's scan need not stay on the main thread, where it delays the catalog checks.
 */
const POOLED_WORKER_THRESHOLD = 64;
const MAX_DEFAULT_WORKERS = 8;
/**
 * Young-generation cap per scan worker. V8 sizes it from physical memory, which across eight
 * threads of short-lived ASTs cost ~250 MB of peak RSS for no measurable speed-up.
 */
const WORKER_YOUNG_GENERATION_MB = 16;
/** Files per worker message: enough to amortise the round trip, small enough to balance load. */
const MAX_BATCH_SIZE = 16;

/** Maximum number of files read from disk at the same time. */
export const FILE_READ_CONCURRENCY = 64;

/**
 * Map `items` through `task` with at most `limit` tasks in flight, preserving order. On failure no
 * new task starts, and once the tasks in flight settle it rejects with the error of the first
 * failing item in input order (not the first to fail in time), so errors are deterministic.
 */
export async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results = Array.from<Result>({ length: items.length });
  let nextIndex = 0;
  // Index of the first failing item so far (in input order), and its error.
  let failedAt = Number.POSITIVE_INFINITY;
  let failure: unknown;
  const runLane = async (): Promise<void> => {
    while (failedAt === Number.POSITIVE_INFINITY && nextIndex < items.length) {
      const index = nextIndex++;
      const item = items[index];
      if (item === undefined) continue;
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- sequential per lane bounds concurrency
        results[index] = await task(item);
      } catch (error) {
        if (index < failedAt) {
          failedAt = index;
          failure = error;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runLane));
  if (failedAt !== Number.POSITIVE_INFINITY) throw failure;
  return results;
}

const WORKER_BOOTSTRAP = `
import { readFileSync } from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
const mod = await import(workerData.moduleUrl);
parentPort.on("message", (batch) => {
  try {
    const results = batch.tasks.map((task) => {
      const content = task.content ?? readFileSync(path.resolve(batch.root, task.file), "utf8");
      return mod.scanSourceFile(task.file, content, batch.options);
    });
    parentPort.postMessage({ id: batch.id, results });
  } catch (err) {
    parentPort.postMessage({ id: batch.id, error: err instanceof Error ? err.message : String(err) });
  }
});
`;

/**
 * The module scan workers import: the build's small `scanner` entry rather than the whole CLI
 * index, which would load every command into every thread (`scanner.ts` when run from source).
 */
function scannerModuleUrl(): string {
  return import.meta.url.endsWith(".ts")
    ? new URL("./scanner.ts", import.meta.url).href
    : new URL("./scanner.js", import.meta.url).href;
}

/** `items` split into consecutive batches of at most `size`. */
function toBatches(items: readonly ScanItem[], size: number): ScanItem[][] {
  const batches: ScanItem[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
}

async function runWorkerPool(
  items: readonly ScanItem[],
  options: ScanBatchOptions,
  root: string | undefined,
  workerCount: number,
): Promise<FileScanResult[]> {
  const poolSize = Math.min(workerCount, items.length);
  const batchSize = Math.min(MAX_BATCH_SIZE, Math.ceil(items.length / (poolSize * 4)));
  const batches = toBatches(items, batchSize);
  const results = Array.from<FileScanResult>({ length: items.length });
  const owned = options.pool === undefined;
  const pool = options.pool ?? createScanPool(poolSize);
  const take = poolThreads.get(pool);
  if (!take) throw new Error("Not a scan pool from createScanPool().");
  const workers = take(poolSize);
  const scanOptions = workerScanOptions(options);
  const state = { nextIndex: 0, completed: 0, settled: false, failed: false };
  const dispatchNext = (worker: Worker): void => {
    if (state.settled) return;
    const index = state.nextIndex++;
    const batch = batches[index];
    if (!batch) return;
    const tasks = batch.map((item) => ({ file: item.file, content: item.content }));
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker_threads API, not window
    worker.postMessage({ id: index, tasks, root, options: scanOptions });
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (err: unknown): void => {
        if (state.settled) return;
        state.settled = true;
        state.failed = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const attachWorker = (worker: Worker): void => {
        worker.on("message", (response: WorkerResponse) => {
          if (response.error !== undefined) {
            fail(new Error(response.error));
            return;
          }
          const start = response.id * batchSize;
          for (const [offset, result] of (response.results ?? []).entries()) {
            results[start + offset] = result;
          }
          state.completed++;
          if (state.completed === batches.length) {
            state.settled = true;
            resolve();
          } else {
            dispatchNext(worker);
          }
        });
        worker.on("error", fail);
        // A worker that dies without an error event (OOM, process.exit) must not hang the run.
        worker.on("exit", (code) => {
          fail(new Error(`Scan worker exited with code ${code} before finishing`));
        });
        // Two batches in flight per worker: it keeps scanning while the main thread is busy.
        dispatchNext(worker);
        dispatchNext(worker);
      };

      for (const worker of workers) attachWorker(worker);
    });
  } finally {
    if (owned || state.failed) {
      // Listeners stay until the threads stop: another thread's late `error` event with no
      // listener would crash the process. A failed run's in-flight replies die with its threads.
      await pool.close();
    } else {
      // Pool threads outlive this run: only this run's listeners go (the pool adds none).
      for (const worker of workers)
        for (const event of RUN_EVENTS) worker.removeAllListeners(event);
    }
  }

  return results;
}

/**
 * Start scan threads that several {@link scanSourceFiles} calls share through `options.pool`.
 *
 * @param size - Most threads to run. @default min(availableParallelism() - 1, 8)
 * @returns The pool; `close()` it when done.
 * @example
 * ```ts
 * const pool = createScanPool();
 * try {
 *   for (const pkg of packages) await scanSourceFiles(pkg.items, { useWorkers: true, pool });
 * } finally {
 *   await pool.close();
 * }
 * ```
 */
export function createScanPool(size = defaultPoolSize()): ScanPool {
  let threads: Worker[] = [];
  const take = (count: number): Worker[] => {
    const wanted = Math.min(count, size);
    // A thread that exited since the last run (`threadId` -1) would never answer.
    threads = threads.filter((worker) => worker.threadId !== -1);
    while (threads.length < wanted) {
      threads.push(
        new Worker(WORKER_BOOTSTRAP, {
          eval: true,
          workerData: { moduleUrl: scannerModuleUrl() },
          resourceLimits: { maxYoungGenerationSizeMb: WORKER_YOUNG_GENERATION_MB },
        }),
      );
    }
    return threads.slice(0, wanted);
  };
  const pool: ScanPool = {
    size,
    close: async () => {
      const stopping = threads;
      threads = [];
      await Promise.all(stopping.map((worker) => worker.terminate()));
    },
  };
  poolThreads.set(pool, take);
  return pool;
}

const defaultPoolSize = (): number =>
  Math.max(1, Math.min(availableParallelism() - 1, MAX_DEFAULT_WORKERS));

/** Only the scanner's options cross the thread boundary (callbacks cannot be cloned). */
function workerScanOptions(options: ScanOptions): ScanOptions {
  return {
    allowedStrings: options.allowedStrings,
    ignoreComponents: options.ignoreComponents,
    translationFunctions: options.translationFunctions,
    translationHooks: options.translationHooks,
    deferKeyTypes: options.deferKeyTypes,
  };
}

/** Explicit `maxWorkers`, else one thread per CPU minus the main one, at most 8. */
function resolvePoolSize(options: ScanBatchOptions, itemCount: number): number {
  const limit = options.maxWorkers ?? options.pool?.size ?? defaultPoolSize();
  return Math.min(limit, itemCount);
}

async function scanDirect(item: ScanItem, options: ScanBatchOptions): Promise<FileScanResult> {
  if (item.content !== undefined) return scanSourceFile(item.file, item.content, options);
  if (options.root === undefined) {
    throw new Error(`Cannot read "${item.file}": no content or root directory provided.`);
  }
  const content = await readFile(path.resolve(options.root, item.file), "utf8");
  return scanSourceFile(item.file, content, options);
}

/**
 * Scan source files for translation key references and hardcoded UI text, in-process or on a
 * `worker_threads` pool. Codes that only the whole batch resolves are added to the references of
 * the file that passes them: codes passed to a `formErrors<…>()` encoder another file exports, to
 * a helper's parameter that callers hand encoders, or as a `const` string another file exports.
 *
 * @param items - Files to scan; omit `content` to read each from `options.root`.
 * @param options - Scan options plus worker settings.
 * @returns One result per item, in input order.
 * @throws When an item has no `content` and no `root` is given, or a file cannot be read.
 * @example
 * ```ts
 * const [result] = await scanSourceFiles([
 *   { file: "src/App.tsx", content: 'const t = useTranslations(); t("home.title");' },
 * ]);
 * result?.references.map((ref) => ref.key); // ["home.title"]
 * ```
 */
export async function scanSourceFiles(
  items: readonly ScanItem[],
  options: ScanBatchOptions = {},
): Promise<FileScanResult[]> {
  return linkEncoderCodes(await scanEachFile(items, options));
}

async function scanEachFile(
  items: readonly ScanItem[],
  options: ScanBatchOptions,
): Promise<FileScanResult[]> {
  if (items.length === 0) return [];
  const debug = (message: string): void => {
    options.onDebug?.(message);
  };
  const threshold =
    options.workerThreshold ??
    (options.pool === undefined ? WORKER_THRESHOLD : POOLED_WORKER_THRESHOLD);
  const count = resolvePoolSize(options, items.length);
  const belowThreshold = items.length < threshold;
  const shouldUseWorkers =
    options.useWorkers === true &&
    !belowThreshold &&
    count > 1 &&
    (options.root !== undefined || items.every((item) => item.content !== undefined));

  if (shouldUseWorkers) {
    debug(`Scanning ${items.length} files on ${count} worker threads.`);
    try {
      return await runWorkerPool(items, options, options.root, count);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      debug(`Worker pool failed (${reason}); falling back to in-thread scanning.`);
    }
  } else {
    const why = options.useWorkers === true && belowThreshold;
    debug(
      `Scanning ${items.length} files in-thread${why ? ` (below the ${threshold}-file worker threshold)` : ""}.`,
    );
  }

  return mapWithConcurrency(items, FILE_READ_CONCURRENCY, (item) => scanDirect(item, options));
}
