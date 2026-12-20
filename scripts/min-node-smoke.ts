// Runs the BUILT packages on the oldest Node version they support (engines.node of
// packages/typedintl). Dependency-free and erasable TypeScript, so CI runs it on that Node with
// `node --experimental-strip-types` and no tooling.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type ExportBranch = { readonly import?: string; readonly default?: string | ExportBranch };
type ExportEntry = ExportBranch & { readonly "react-server"?: ExportBranch };
type Manifest = {
  readonly version: string;
  readonly exports: Readonly<Record<string, ExportEntry | string>>;
  readonly bin?: Readonly<Record<string, string>>;
};
type CoreModule = {
  readonly TYPEDINTL_VERSION: string;
  readonly createIntl: (options: {
    defaultLocale: string;
    locales: Record<string, Record<string, string>>;
  }) => { readonly t: (key: string, params: Record<string, string>) => unknown };
};

const typedintlDir = new URL("../packages/typedintl/", import.meta.url);
const cliDir = new URL("../packages/cli/", import.meta.url);

function fail(message: string): never {
  throw new Error(`[typedintl] min-node smoke: ${message}`);
}

function readManifest(dir: URL): Manifest {
  const parsed: unknown = JSON.parse(readFileSync(new URL("package.json", dir), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("exports" in parsed)) {
    fail(`invalid package.json in ${fileURLToPath(dir)}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shape checked above; plain script with no validator dependency
  return parsed as Manifest;
}

/** Resolves a conditions object to its runtime file, following a nested `default` branch. */
function branchFile(branch: ExportBranch | undefined): string | undefined {
  if (branch === undefined) return undefined;
  if (branch.import !== undefined) return branch.import;
  return typeof branch.default === "object" ? branchFile(branch.default) : branch.default;
}

/** Every runtime file the exports map points at, including the react-server branch. */
function exportTargets(manifest: Manifest, dir: URL): URL[] {
  const targets: URL[] = [];
  for (const [subpath, entry] of Object.entries(manifest.exports)) {
    if (subpath === "./package.json" || typeof entry === "string") continue;
    for (const file of [branchFile(entry["react-server"]), branchFile(entry)]) {
      if (file !== undefined) targets.push(new URL(file, dir));
    }
  }
  return targets;
}

const typedintl = readManifest(typedintlDir);
const imports: Promise<unknown>[] = exportTargets(typedintl, typedintlDir).map(
  (target): Promise<unknown> => import(target.href),
);
await Promise.all(imports);

// CommonJS callers: Node 22.12 is the first release that can `require()` these ES modules unflagged.
const require = createRequire(import.meta.url);
for (const target of [
  ...exportTargets(typedintl, typedintlDir),
  ...exportTargets(readManifest(cliDir), cliDir),
]) {
  // `node --import @typedintl/cli/register` hooks: a side effect with top-level await (it reads
  // the config before the app's first import), never `require()`d and with no exports.
  if (target.pathname.endsWith("/register.js")) continue;
  const loaded: unknown = require(fileURLToPath(target));
  if (typeof loaded !== "object" || loaded === null || Object.keys(loaded).length === 0) {
    fail(`require(${fileURLToPath(target)}) returned no exports`);
  }
}

const rootEntry = typedintl.exports["."];
const rootFile = typeof rootEntry === "string" ? rootEntry : branchFile(rootEntry);
if (rootFile === undefined) fail('no "." export');
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- dynamic import of the built entry; checked below
const core = (await import(new URL(rootFile, typedintlDir).href)) as CoreModule;
if (core.TYPEDINTL_VERSION !== typedintl.version) {
  fail(`TYPEDINTL_VERSION is ${core.TYPEDINTL_VERSION}, expected ${typedintl.version}`);
}
const intl = core.createIntl({ defaultLocale: "en", locales: { en: { greeting: "Hi {name}" } } });
if (intl.t("greeting", { name: "Node" }) !== "Hi Node")
  fail("createIntl().t() returned the wrong text");

const cli = readManifest(cliDir);
const binPath = cli.bin?.["typedintl"];
if (binPath === undefined) fail("@typedintl/cli has no typedintl bin");
const reported = execFileSync(
  process.execPath,
  [fileURLToPath(new URL(binPath, cliDir)), "--version"],
  {
    encoding: "utf8",
  },
).trim();
if (reported !== cli.version) fail(`CLI reported ${reported}, expected ${cli.version}`);

// `typedintl check` on a small project: loads the config, parses catalogs and scans source with
// oxc-parser (a native binding) on worker threads. The pool starts at 500 files, hence 520.
const project = mkdtempSync(join(tmpdir(), "typedintl-min-node-"));
try {
  mkdirSync(join(project, "locales"));
  mkdirSync(join(project, "src"));
  writeFileSync(join(project, "locales/en.ts"), 'export default { hello: "Hello {name}" };\n');
  writeFileSync(join(project, "locales/de.ts"), 'export default { hello: "Hallo {name}" };\n');
  writeFileSync(
    join(project, "typedintl.config.json"),
    JSON.stringify({ locales: ["en", "de"], include: ["src/**/*.tsx"], workers: 2 }),
  );
  for (let idx = 0; idx < 520; idx += 1) {
    writeFileSync(
      join(project, `src/c${idx}.tsx`),
      `export const C${idx} = () => <p>{t("hello", { name: "${idx}" })}</p>;\n`,
    );
  }
  const checked = spawnSync(
    process.execPath,
    [fileURLToPath(new URL(binPath, cliDir)), "check", "--format", "json", "--verbose"],
    { cwd: project, encoding: "utf8" },
  );
  if (checked.status !== 0) {
    fail(`typedintl check exited ${String(checked.status)}:\n${checked.stdout}\n${checked.stderr}`);
  }
  if (!/on \d+ worker threads/u.test(checked.stderr) || /falling back/u.test(checked.stderr)) {
    fail(`typedintl check did not scan on worker threads:\n${checked.stderr}`);
  }
  const report: unknown = JSON.parse(checked.stdout);
  const scanned =
    typeof report === "object" && report !== null && "stats" in report ? report.stats : undefined;
  if (
    typeof scanned !== "object" ||
    scanned === null ||
    !("filesScanned" in scanned) ||
    scanned.filesScanned !== 520
  ) {
    fail(`typedintl check reported unexpected stats: ${checked.stdout.slice(0, 500)}`);
  }
} finally {
  rmSync(project, { recursive: true, force: true });
}

console.log(`min-node smoke passed on Node ${process.version}`);
