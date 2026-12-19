import { execFile } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { runCli } from "../../src/cli.js";

const here = import.meta.dirname;
const fixtures = path.join(here, "../fixtures");
// Inside the package, not the OS temp dir: the copies resolve `@typedintl/core` and React's types
// from the repository's node_modules, and Node strips types only outside node_modules.
const scratch = path.join(here, "../../.tmp");
const tsc = path.join(here, "../../../../node_modules/typescript/bin/tsc");

const dirs: string[] = [];

/** Remove every copy made so far (an `afterAll`). */
export async function removeCopies(): Promise<void> {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
}

/**
 * A fresh copy of a fixture, with workspace packages linked into `node_modules` as pnpm would.
 *
 * @param name - The fixture's folder under `test/fixtures`.
 * @param links - `[from, to]`: `<from>/node_modules/<package>` links to the folder `to`.
 * @returns The copy's root.
 */
export async function copyFixture(
  name: string,
  links: readonly (readonly [string, string, string])[] = [],
): Promise<string> {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(path.join(scratch, `${name}-`));
  dirs.push(root);
  await cp(path.join(fixtures, name), root, { recursive: true });
  // Its own workspace: the repository around the copies is not one of the fixture's packages.
  const names = await readdir(root);
  const manifest = names.includes("package.json")
    ? await readFile(path.join(root, "package.json"), "utf8")
    : "";
  if (!names.includes("pnpm-workspace.yaml") && !manifest.includes('"workspaces"')) {
    await writeFile(path.join(root, "pnpm-workspace.yaml"), "packages: []\n");
  }
  for (const [from, packageName, to] of links) {
    const link = path.join(root, from, "node_modules", packageName);
    // oxlint-disable-next-line no-await-in-loop -- a few links, in order
    await mkdir(path.dirname(link), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- a few links, in order
    await symlink(path.relative(path.dirname(link), path.join(root, to)), link);
  }
  return root;
}

/** What a CLI run printed. */
export interface CliRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the CLI in-process. */
export async function cli(args: readonly string[]): Promise<CliRun> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli([...args], {
    stdout: (message) => {
      stdout.push(message);
    },
    stderr: (message) => {
      stderr.push(message);
    },
  });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

/** Run `typedintl migrate --to namespaces` in `cwd`. */
export const migrate = (cwd: string, ...args: string[]): Promise<CliRun> =>
  cli(["migrate", "--to", "namespaces", "--cwd", cwd, ...args]);

/** Run `typedintl check` in `cwd`. */
export const check = (cwd: string, ...args: string[]): Promise<CliRun> =>
  cli(["check", "--cwd", cwd, "--no-workers", ...args]);

/** A file of a copy, its line endings as `\n` (a Windows checkout has `\r\n`). */
export const read = async (root: string, file: string): Promise<string> =>
  (await readFile(path.join(root, file), "utf8")).replaceAll("\r\n", "\n");

/** A file of a copy, as it is on disk. */
export const readRaw = (root: string, file: string): Promise<string> =>
  readFile(path.join(root, file), "utf8");

export const exists = async (root: string, file: string): Promise<boolean> =>
  (await stat(path.join(root, file)).catch(() => undefined)) !== undefined;

/** Errors of a process that could not start: the runner was short of memory or processes. */
const NOT_STARTED = new Set(["ENOMEM", "EAGAIN"]);
/** How often, and how long apart, a check that could not start is started again. */
const STARTS = 4;
const START_DELAY_MS = 1500;

const notStarted = (error: unknown): boolean =>
  error instanceof Error && NOT_STARTED.has(String(Reflect.get(error, "code")));

/** One `tsc` run, or the error that kept it from starting. */
function runTsc(args: readonly string[]): Promise<{ readonly output: string } | Error> {
  return new Promise((resolve) => {
    try {
      execFile(process.execPath, args, { timeout: 120_000 }, (error, stdout) => {
        if (error !== null && notStarted(error)) resolve(error);
        else resolve({ output: error === null ? "" : stdout || error.message });
      });
    } catch (error) {
      if (!notStarted(error)) throw error;
      resolve(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/**
 * `tsc --noEmit` on a migrated project: the proof that no hand edit is left (`""`: clean). A
 * check that could not start (a loaded CI runner fails to spawn one now and then: `spawn ENOMEM`)
 * is started again a little later; its result is never retried.
 */
export async function typeCheck(dir: string): Promise<string> {
  const args = [tsc, "-p", dir, "--noEmit", "--pretty", "false"];
  for (let start = 1; ; start++) {
    // oxlint-disable-next-line no-await-in-loop -- One start at a time, after the last failed.
    const result = await runTsc(args);
    if (!(result instanceof Error)) return result.output;
    if (start === STARTS) throw result;
    // oxlint-disable-next-line no-await-in-loop -- The runner's memory frees up between starts.
    await new Promise((resolve) => {
      setTimeout(resolve, START_DELAY_MS * start);
    });
  }
}

/** The findings lines a run printed, without the error prefix, paths from its `--cwd`. */
export const findingLines = (run: CliRun): string[] =>
  run.stderr
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^\S+ /u, ""));
