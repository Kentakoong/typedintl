// Runs the BUILT packages on the oldest Node version they support (engines.node of
// packages/typedintl). Dependency-free and erasable TypeScript, so CI runs it on that Node with
// `node --experimental-strip-types` and no tooling.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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
function exportTargets(manifest: Manifest): URL[] {
  const targets: URL[] = [];
  for (const [subpath, entry] of Object.entries(manifest.exports)) {
    if (subpath === "./package.json" || typeof entry === "string") continue;
    for (const file of [branchFile(entry["react-server"]), branchFile(entry)]) {
      if (file !== undefined) targets.push(new URL(file, typedintlDir));
    }
  }
  return targets;
}

const typedintl = readManifest(typedintlDir);
const imports: Promise<unknown>[] = exportTargets(typedintl).map(
  (target): Promise<unknown> => import(target.href),
);
await Promise.all(imports);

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

console.log(`min-node smoke passed on Node ${process.version}`);
