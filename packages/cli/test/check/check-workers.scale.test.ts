/**
 * The real `worker_threads` scan pool, from the built CLI (`pnpm build` first): from src the
 * worker bootstrap cannot load the TypeScript scanner and falls back to in-thread scanning.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inSequence } from "../../../typedintl/test/helpers/complexity.js";
import type * as CliModule from "../../src/index.js";
import { generateProject, readJsonObject } from "../helpers/project-gen.js";

const DIST = fileURLToPath(new URL("../../dist/", import.meta.url));
const BIN = path.join(DIST, "bin.js");
const FILES = 640;
const TIMEOUT = 180_000;

let root = "";
let cli: typeof CliModule;

/** `typedintl check` in a child process; a hang (pool not shut down) hits the spawn timeout. */
function runCheck(args: readonly string[]): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const run = spawnSync(
    process.execPath,
    [BIN, "check", "--format", "json", "--cwd", root, ...args],
    {
      encoding: "utf8",
      timeout: 60_000,
      killSignal: "SIGKILL",
    },
  );
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/**
 * Records every pool worker (they all receive a batch) and, with `crashFirst`, terminates the first
 * one instead of sending it work, as if the thread died. `stopped()` is true once every recorded
 * worker's thread has exited (`threadId` becomes -1): a leaked worker keeps it false.
 */
function trackWorkers(crashFirst = false) {
  const original: unknown = Reflect.get(Worker.prototype, "postMessage");
  if (typeof original !== "function") throw new TypeError("Worker#postMessage not found");
  const seen = new Set<Worker>();
  const crashed = new Set<Worker>();
  Worker.prototype.postMessage = function postMessage(
    this: Worker,
    ...args: Parameters<Worker["postMessage"]>
  ) {
    seen.add(this);
    if (crashFirst && seen.size === 1 && !crashed.has(this)) {
      crashed.add(this);
      void this.terminate();
      return;
    }
    Reflect.apply(original, this, args);
  };
  return {
    count: () => seen.size,
    stopped: () => [...seen].every((worker) => worker.threadId === -1),
    restore: () => {
      Reflect.set(Worker.prototype, "postMessage", original);
    },
  };
}

/** The scan items of the generated source files. */
const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    file: `src/f${index % 20}/file${index}.${index % 3 === 0 ? "ts" : "tsx"}`,
  }));

const isCliModule = (value: unknown): value is typeof CliModule =>
  typeof value === "object" &&
  value !== null &&
  "scanSourceFiles" in value &&
  "checkProject" in value;

beforeAll(async () => {
  if (!existsSync(BIN) || !existsSync(path.join(DIST, "index.js"))) {
    throw new Error("packages/cli/dist is missing: run `pnpm build` before `pnpm test:scale`");
  }
  const loaded: unknown = await import(pathToFileURL(path.join(DIST, "index.js")).href);
  if (!isCliModule(loaded)) throw new TypeError("packages/cli/dist/index.js is not the CLI module");
  cli = loaded;
  root = mkdtempSync(path.join(tmpdir(), "typedintl-workers-"));
  generateProject(root, {
    files: FILES,
    locales: ["en", "de", "fr", "ja"],
    keys: 2000,
    namespaces: 8,
    codes: 40,
    seed: 42,
    padding: 10,
  });
  const config = readJsonObject(path.join(root, "typedintl.config.json"));
  for (const workers of [1, 2, 4, 8]) {
    writeFileSync(
      path.join(root, `workers-${workers}.json`),
      JSON.stringify({ ...config, workers }),
    );
  }
}, TIMEOUT);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("typedintl check on the worker pool (built CLI)", () => {
  it(
    "prints byte-identical output for 1, 2, 4 and 8 workers and --no-workers, and exits",
    { timeout: TIMEOUT },
    () => {
      const baseline = runCheck(["--no-workers", "--verbose"]);
      expect(baseline.status).toBe(1);
      expect(baseline.stderr).toContain(`Scanning ${FILES} files in-thread.`);
      expect(baseline.stdout.length).toBeGreaterThan(10_000);
      for (const workers of [1, 2, 4, 8]) {
        const run = runCheck(["-c", `workers-${workers}.json`, "--verbose"]);
        // A non-null status means the process exited on its own: no leaked worker kept it alive.
        expect(run.status, `workers: ${workers}`).toBe(1);
        expect(run.stdout, `workers: ${workers}`).toBe(baseline.stdout);
        const pooled =
          workers > 1
            ? `Scanning ${FILES} files on ${workers} worker threads.`
            : `Scanning ${FILES} files in-thread.`;
        expect(run.stderr).toContain(pooled);
        expect(run.stderr).not.toContain("Worker pool failed");
      }
    },
  );

  it("prints byte-identical output across 5 repeated pooled runs", { timeout: TIMEOUT }, () => {
    const outputs = new Set<string>();
    for (let run = 0; run < 5; run++) {
      const result = runCheck(["-c", "workers-4.json"]);
      expect(result.status).toBe(1);
      outputs.add(result.stdout);
    }
    expect(outputs.size).toBe(1);
  });
});

describe("scan worker pool robustness", () => {
  it("shuts the pool down without leaking handles", { timeout: TIMEOUT }, async () => {
    const tracker = trackWorkers();
    const debug: string[] = [];
    try {
      const results = await cli.scanSourceFiles(items(FILES), {
        root,
        useWorkers: true,
        maxWorkers: 4,
        onDebug: (line) => {
          debug.push(line);
        },
      });
      expect(debug).toEqual([`Scanning ${FILES} files on 4 worker threads.`]);
      expect(results).toHaveLength(FILES);
    } finally {
      tracker.restore();
    }
    expect(tracker.count()).toBe(4);
    expect(tracker.stopped()).toBe(true);
  });

  it(
    "falls back to in-thread scanning when a worker dies, with identical results",
    { timeout: TIMEOUT },
    async () => {
      const inThread = await cli.scanSourceFiles(items(FILES), { root });
      const tracker = trackWorkers(true);
      const debug: string[] = [];
      try {
        const results = await cli.scanSourceFiles(items(FILES), {
          root,
          useWorkers: true,
          maxWorkers: 4,
          onDebug: (line) => {
            debug.push(line);
          },
        });
        expect(results).toEqual(inThread);
      } finally {
        tracker.restore();
      }
      expect(debug[1]).toMatch(
        /^Worker pool failed \(Scan worker exited with code \d+ before finishing\); falling back to in-thread scanning\.$/u,
      );
      expect(tracker.count()).toBe(4);
      expect(tracker.stopped()).toBe(true);
    },
  );

  it(
    "reports files that disappear mid-scan with the same error every run",
    { timeout: TIMEOUT },
    async () => {
      const disk = cli.createDiskSourceProvider(root);
      const withGhosts: CliModule.SourceProvider = {
        kind: disk.kind,
        root: disk.root,
        listFiles: async (patterns, ignore) => {
          const listed = await disk.listFiles(patterns, ignore);
          // Listed, then gone before the scanners read them.
          return patterns.some((pattern) => pattern.startsWith("src"))
            ? [...listed, "src/ghost-a.ts", "src/zz/ghost-b.ts"]
            : listed;
        },
        readFile: (file) => disk.readFile(file),
        writeFile: (file, content) => disk.writeFile(file, content),
      };
      const tracker = trackWorkers();
      const config = cli.parseCliConfig(readJsonObject(path.join(root, "workers-4.json")));
      const runs = await inSequence(3, async () => {
        const debug: string[] = [];
        const error: unknown = await cli
          .checkProject(withGhosts, config, {
            onDebug: (line) => {
              debug.push(line);
            },
          })
          .catch((caught: unknown) => caught);
        return { error, debug };
      });
      const messages = new Set<string>();
      for (const { error, debug } of runs) {
        expect(error).toBeInstanceOf(Error);
        messages.add(error instanceof Error ? error.message : String(error));
        expect(debug.some((line) => line.startsWith("Worker pool failed (ENOENT"))).toBe(true);
      }
      expect([...messages]).toHaveLength(1);
      expect([...messages][0]).toContain("ghost-a.ts");
      tracker.restore();
      expect(tracker.count()).toBeGreaterThan(0);
      expect(tracker.stopped()).toBe(true);
    },
  );

  it(
    "scans very large and binary files on workers exactly like in-thread",
    { timeout: TIMEOUT },
    async () => {
      const big =
        'export const big = (t: (k: string) => string) => t("ns0.section0.item0_0.label");\n'.repeat(
          60_000,
        );
      writeFileSync(path.join(root, "src/huge.ts"), big);
      let state = 7;
      const binary = Buffer.from(
        Array.from({ length: 256 * 1024 }, () => {
          state = (state * 1_103_515_245 + 12_345) >>> 0;
          return state >>> 24;
        }),
      );
      writeFileSync(path.join(root, "src/blob.ts"), binary);
      const list = [...items(FILES), { file: "src/huge.ts" }, { file: "src/blob.ts" }];
      const inThread = await cli.scanSourceFiles(list, { root });
      const pooled = await cli.scanSourceFiles(list, { root, useWorkers: true, maxWorkers: 4 });
      expect(pooled).toEqual(inThread);
      expect(pooled.at(-2)?.references).toHaveLength(60_000);
      rmSync(path.join(root, "src/huge.ts"));
      rmSync(path.join(root, "src/blob.ts"));
    },
  );
});
