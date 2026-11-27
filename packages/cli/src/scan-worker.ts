import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { scanSourceFile, type FileScanResult, type ScanOptions } from "./scanner.js";

/** A file to scan. Omit `content` to have the scanner read it from `root` on disk. */
export interface ScanItem {
  readonly file: string;
  readonly content?: string | undefined;
}

/** Options for {@link scanSourceFiles}. */
export interface ScanBatchOptions extends ScanOptions {
  /** Use a `worker_threads` pool for batches of 16+ files (falls back to in-process on failure). */
  readonly useWorkers?: boolean | undefined;
  /** Upper bound on pool size; `1` disables workers. @default availableParallelism() */
  readonly maxWorkers?: number | undefined;
  /** Directory that relative `file` paths resolve against when `content` is omitted. */
  readonly root?: string | undefined;
}

interface WorkerResponse {
  readonly id: number;
  readonly result?: FileScanResult;
  readonly error?: string;
}

const WORKER_THRESHOLD = 16;

/** Maximum number of files read from disk at the same time. */
export const FILE_READ_CONCURRENCY = 64;

/** Map `items` through `task` with at most `limit` tasks in flight, preserving order. */
export async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results = Array.from<Result>({ length: items.length });
  let nextIndex = 0;
  const runLane = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      const item = items[index];
      if (item === undefined) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential per lane bounds concurrency
      results[index] = await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runLane));
  return results;
}

const WORKER_BOOTSTRAP = `
import { readFileSync } from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
const mod = await import(workerData.moduleUrl);
parentPort.on("message", (task) => {
  try {
    const content = task.content ?? readFileSync(path.resolve(workerData.root, task.file), "utf8");
    const result = mod.scanSourceFile(task.file, content, workerData.options);
    parentPort.postMessage({ id: task.id, result });
  } catch (err) {
    parentPort.postMessage({ id: task.id, error: err instanceof Error ? err.message : String(err) });
  }
});
`;

async function runWorkerPool(
  items: readonly ScanItem[],
  options: ScanOptions,
  root: string | undefined,
  workerCount: number,
): Promise<FileScanResult[]> {
  const moduleUrl = import.meta.url.endsWith(".ts")
    ? new URL("./scanner.ts", import.meta.url).href
    : new URL("./index.js", import.meta.url).href;

  const poolSize = Math.min(workerCount, items.length);
  const results = Array.from<FileScanResult>({ length: items.length });
  const workers: Worker[] = [];
  const state = { nextIndex: 0, completed: 0, settled: false };
  const dispatchNext = (worker: Worker): void => {
    if (state.settled) return;
    const index = state.nextIndex++;
    const item = items[index];
    if (!item) return;
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker_threads API, not window
    worker.postMessage({ id: index, file: item.file, content: item.content });
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (err: unknown): void => {
        if (state.settled) return;
        state.settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const attachWorker = (worker: Worker): void => {
        worker.on("message", (response: WorkerResponse) => {
          if (response.error !== undefined) {
            fail(new Error(response.error));
            return;
          }
          if (response.result) {
            results[response.id] = response.result;
          }
          state.completed++;
          if (state.completed === items.length) {
            state.settled = true;
            resolve();
          } else {
            dispatchNext(worker);
          }
        });
        worker.on("error", fail);
        dispatchNext(worker);
      };

      for (let workerIndex = 0; workerIndex < poolSize; workerIndex++) {
        const worker = new Worker(WORKER_BOOTSTRAP, {
          eval: true,
          workerData: { moduleUrl, options, root },
        });
        workers.push(worker);
        attachWorker(worker);
      }
    });
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }

  return results;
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
 * `worker_threads` pool.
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
  if (items.length === 0) return [];
  const shouldUseWorkers =
    options.useWorkers === true &&
    items.length >= WORKER_THRESHOLD &&
    (options.maxWorkers ?? 2) > 1 &&
    (options.root !== undefined || items.every((item) => item.content !== undefined));

  if (shouldUseWorkers) {
    const count = Math.max(2, Math.min(options.maxWorkers ?? availableParallelism(), items.length));
    try {
      return await runWorkerPool(items, options, options.root, count);
    } catch {
      // Fall back to the direct path if worker thread bootstrap is unavailable
    }
  }

  return mapWithConcurrency(items, FILE_READ_CONCURRENCY, (item) => scanDirect(item, options));
}
