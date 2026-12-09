// `node scripts/release-plan.ts <outDir>`: the `build` job of `.github/workflows/release.yml`.
//
// Decides what a release run does and writes it to `<outDir>/plan.json` (and, for each package,
// its release notes), for the `publish` job, which never checks out the repository:
//
// - Nothing while changesets are waiting for `pnpm version-packages`.
// - A package at a version that is not on npm, or whose `<name>@<version>` GitHub release is
//   missing, is released. A re-run after a partial failure therefore finishes the job: versions
//   already on npm are not published again, but their tag and GitHub release are still created.
// - The npm dist-tag: a prerelease goes to its prerelease channel (the changesets pre-mode tag,
//   else its first identifier, such as `beta`), never to `latest`. A stable version goes to
//   `latest` when it is newer than the current `latest`, else to `release-<major>.<minor>`.
// - Packages are listed in dependency order: `@typedintl/core` before `@typedintl/cli`.
//
// Uses only Node built-ins so it runs before `pnpm install` (Node strips the types).

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

/** Published packages, in publish order (a package after the packages it depends on). */
export const RELEASE_PACKAGES = ["packages/typedintl", "packages/cli"] as const;

/** One package to release. */
export interface PlannedRelease {
  readonly dir: string;
  readonly name: string;
  readonly version: string;
  /** `pnpm pack` output file name. */
  readonly tarball: string;
  /** Git tag and GitHub release name. */
  readonly tag: string;
  /** npm dist-tag to publish under. */
  readonly distTag: string;
  /** Whether the version is already on npm (only the GitHub release is missing). */
  readonly onNpm: boolean;
  /** GitHub release flags. */
  readonly prerelease: boolean;
  readonly githubLatest: boolean;
  /** File name of the release notes, next to `plan.json`. */
  readonly notes: string;
}

interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: readonly string[];
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;
const NUMERIC_RE = /^\d+$/u;

/**
 * Parse a semver version.
 *
 * @param version - `1.2.3`, `1.2.3-beta.1`, …
 * @returns Its parts.
 */
export function parseVersion(version: string): SemVer {
  const match = SEMVER_RE.exec(version);
  if (!match) throw new Error(`Not a semver version: "${version}"`);
  const [, major = "", minor = "", patch = "", pre] = match;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    pre: pre === undefined ? [] : pre.split("."),
  };
}

function compareIdentifiers(left: string, right: string): number {
  const leftNumeric = NUMERIC_RE.test(left);
  const rightNumeric = NUMERIC_RE.test(right);
  if (leftNumeric && rightNumeric) return Math.sign(Number(left) - Number(right));
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * Semver precedence.
 *
 * @returns Negative, zero or positive, like a sort comparator.
 */
export function compareVersions(left: string, right: string): number {
  const older = parseVersion(left);
  const newer = parseVersion(right);
  const core = older.major - newer.major || older.minor - newer.minor || older.patch - newer.patch;
  if (core !== 0) return Math.sign(core);
  // A stable version ranks above its prereleases.
  if (older.pre.length === 0 && newer.pre.length === 0) return 0;
  if (older.pre.length === 0) return 1;
  if (newer.pre.length === 0) return -1;
  for (let index = 0; index < Math.max(older.pre.length, newer.pre.length); index++) {
    const mine = older.pre[index];
    const theirs = newer.pre[index];
    if (mine === undefined) return -1;
    if (theirs === undefined) return 1;
    const order = compareIdentifiers(mine, theirs);
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * The npm dist-tag for `version`.
 *
 * @param version - The version to publish.
 * @param latest - The package's current `latest` dist-tag, if any.
 * @param preTag - The changesets pre-mode tag (`.changeset/pre.json`), if in pre mode.
 * @returns `latest`, a prerelease channel, or `release-<major>.<minor>` for an older line.
 */
export function distTagFor(version: string, latest: string | undefined, preTag?: string): string {
  const parsed = parseVersion(version);
  if (parsed.pre.length > 0) {
    const first = parsed.pre[0] ?? "";
    const channel = preTag ?? (NUMERIC_RE.test(first) ? "next" : first);
    if (channel === "latest") throw new Error(`Prerelease ${version} cannot be tagged "latest".`);
    return channel;
  }
  if (latest === undefined || compareVersions(version, latest) > 0) return "latest";
  return `release-${parsed.major}.${parsed.minor}`;
}

/** `pnpm pack` file name: `@scope/name` → `scope-name-<version>.tgz`. */
export const tarballName = (name: string, version: string): string =>
  `${name.replace(/^@/u, "").replace("/", "-")}-${version}.tgz`;

/**
 * This version's section of a changesets `CHANGELOG.md` (without its heading).
 *
 * @returns The notes, or `undefined` when the changelog has no `## <version>` section.
 */
export function changelogSection(changelog: string, version: string): string | undefined {
  const lines = changelog.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start < 0) return undefined;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const notes = lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
  return notes.length > 0 ? notes : undefined;
}

/** What npm and GitHub already have for one package. */
export interface PublishedState {
  /** Versions on npm (empty for a new package). */
  readonly versions: readonly string[];
  /** The `latest` dist-tag. */
  readonly latest: string | undefined;
  /** Whether the `<name>@<version>` GitHub release exists. */
  readonly hasRelease: boolean;
}

/**
 * Plan one package.
 *
 * @returns The release, or `undefined` when there is nothing left to do for it.
 */
export function planPackage(
  pkg: {
    readonly dir: string;
    readonly name: string;
    readonly version: string;
    readonly private?: boolean;
  },
  state: PublishedState,
  preTag?: string,
): PlannedRelease | undefined {
  if (pkg.private === true || pkg.version === "0.0.0") return undefined;
  const onNpm = state.versions.includes(pkg.version);
  if (onNpm && state.hasRelease) return undefined;
  const distTag = distTagFor(pkg.version, state.latest, preTag);
  const prerelease = parseVersion(pkg.version).pre.length > 0;
  return {
    dir: pkg.dir,
    name: pkg.name,
    version: pkg.version,
    tarball: tarballName(pkg.name, pkg.version),
    tag: `${pkg.name}@${pkg.version}`,
    distTag,
    onNpm,
    prerelease,
    githubLatest: pkg.name === "@typedintl/core" && distTag === "latest",
    notes: `${pkg.name.replace("/", "__")}.notes.md`,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stderrOf = (error: unknown): string =>
  isRecord(error) && typeof error["stderr"] === "string" ? error["stderr"] : "";

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((item) => typeof item === "string");

function readJson(file: string): Record<string, unknown> {
  const data: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(data)) throw new Error(`${file}: expected a JSON object`);
  return data;
}

function npmState(name: string): Pick<PublishedState, "versions" | "latest"> {
  try {
    const raw = execFileSync("npm", ["view", name, "versions", "dist-tags", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) throw new Error(`npm view ${name}: unexpected output`);
    const tags = data["dist-tags"];
    const latest =
      isRecord(tags) && typeof tags["latest"] === "string" ? tags["latest"] : undefined;
    return { versions: data["versions"] === undefined ? [] : strings(data["versions"]), latest };
  } catch (error) {
    if (stderrOf(error).includes("E404")) return { versions: [], latest: undefined };
    throw error;
  }
}

function hasGithubRelease(tag: string): boolean {
  try {
    execFileSync("gh", ["release", "view", tag, "--json", "tagName"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return true;
  } catch (error) {
    if (stderrOf(error).includes("release not found")) return false;
    throw error;
  }
}

/** Changesets not yet consumed by `changeset version` (in pre mode, those not in `pre.json`). */
function pendingChangesets(preChangesets: readonly string[]): string[] {
  return readdirSync(".changeset")
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .map((file) => file.slice(0, -3))
    .filter((id) => !preChangesets.includes(id));
}

function main(outDir: string): void {
  const pre = existsSync(".changeset/pre.json") ? readJson(".changeset/pre.json") : undefined;
  const preTag = pre?.["mode"] === "pre" && typeof pre["tag"] === "string" ? pre["tag"] : undefined;
  const preChangesets = pre?.["changesets"] === undefined ? [] : strings(pre["changesets"]);
  const pending = pendingChangesets(preChangesets);
  const output = process.env["GITHUB_OUTPUT"];
  const setOutput = (value: string): void => {
    if (output !== undefined) appendFileSync(output, `publish=${value}\n`);
  };
  if (pending.length > 0) {
    console.log(
      `::notice::${pending.length} changeset(s) not yet versioned. Run 'pnpm version-packages' in a pull request to release.`,
    );
    setOutput("");
    return;
  }
  mkdirSync(outDir, { recursive: true });
  const plan: PlannedRelease[] = [];
  for (const dir of RELEASE_PACKAGES) {
    const manifest = readJson(join(dir, "package.json"));
    const pkg = {
      dir,
      name: String(manifest["name"]),
      version: String(manifest["version"]),
      private: manifest["private"] === true,
    };
    const release =
      pkg.private || pkg.version === "0.0.0"
        ? undefined
        : planPackage(
            pkg,
            { ...npmState(pkg.name), hasRelease: hasGithubRelease(`${pkg.name}@${pkg.version}`) },
            preTag,
          );
    if (release === undefined) {
      console.log(`${pkg.name}@${pkg.version}: nothing to do.`);
      continue;
    }
    const changelog = join(dir, "CHANGELOG.md");
    const notes = existsSync(changelog)
      ? changelogSection(readFileSync(changelog, "utf8"), release.version)
      : undefined;
    writeFileSync(join(outDir, release.notes), notes ?? `Release ${release.tag}.`);
    console.log(
      `${release.tag}: ${release.onNpm ? "already on npm; GitHub release only" : `publish under "${release.distTag}"`}.`,
    );
    plan.push(release);
  }
  writeFileSync(join(outDir, "plan.json"), `${JSON.stringify(plan, null, 2)}\n`);
  setOutput(plan.map((release) => release.dir).join(" "));
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const [outDir] = process.argv.slice(2);
  if (outDir === undefined) {
    console.error("Usage: node scripts/release-plan.ts <outDir>");
    process.exit(2);
  }
  main(outDir);
}
