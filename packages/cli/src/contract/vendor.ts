import { toRegistryJson, validateRegistry, type RegistryIssue } from "@typedintl/core/errors";
import { isObj } from "@typedintl/shared";
import {
  escapeControls,
  escapeGithubMessage,
  escapeGithubProp,
  toReportPath,
} from "../check/formatters.js";
import { generateErrors, type GenErrorsLang } from "../codegen/generate.js";
import { isGoPackageName } from "../codegen/go/generate.js";
import { checkProjectOutput, resolveProjectFile } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";
import { diffRegistries, type RegistryDiff } from "./diff.js";
import { fileHash, normalizeEol, registryHash } from "./registry-hash.js";
import {
  isUrlSpec,
  loadRegistrySource,
  type LoadedRegistrySource,
  type RegistrySourceOptions,
} from "./source.js";

/** `errors.registry.lock.json`: where a vendored registry came from and what it hashed to. */
export interface ContractLock {
  /** The `--from` source: a path, an https URL or a git+https URL. */
  readonly source: string;
  /** Format of `source` when it is not a typedintl registry (it was converted when pulled). */
  readonly sourceFormat?: "code-list-v3" | undefined;
  /** Registry `name`. */
  readonly name: string;
  /** Registry `version`. */
  readonly version: string;
  /** {@link registryHash} of the vendored registry. */
  readonly sha256: string;
  /** The `--gen` targets; `contract check` regenerates each and compares every file it produces. */
  readonly targets: readonly LockTarget[];
  /** Every generated file (runtime files included) and the `sha256:<hex>` of its content. */
  readonly generated: Readonly<Record<string, string>>;
}

/** A `--gen` target as the lock records it. */
export interface LockTarget {
  /** Output language. */
  readonly lang: GenErrorsLang;
  /** Output file, relative to the project root. */
  readonly out: string;
  /** Go package name (`go` only). */
  readonly package?: string | undefined;
}

/** Default vendored registry path. */
export const DEFAULT_REGISTRY_FILE = "errors.registry.json";
/** Default lock path. */
export const DEFAULT_LOCK_FILE = "errors.registry.lock.json";

export { fileHash, registryHash } from "./registry-hash.js";

function parseLock(text: string, file: string): ContractLock {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Cannot read lock ${file}: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }
  const fields = ["source", "name", "version", "sha256"] as const;
  if (!isObj(raw) || fields.some((field) => typeof raw[field] !== "string")) {
    throw new Error(`Invalid lock ${file}: expected { source, name, version, sha256, generated }.`);
  }
  const generated = isObj(raw["generated"]) ? raw["generated"] : {};
  const targets: unknown[] = Array.isArray(raw["targets"]) ? raw["targets"] : [];
  return {
    source: String(raw["source"]),
    name: String(raw["name"]),
    version: String(raw["version"]),
    sha256: String(raw["sha256"]),
    targets: targets.map((target) => parseLockTarget(target, file)),
    generated: Object.fromEntries(
      Object.entries(generated).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
  };
}

function parseLockTarget(raw: unknown, file: string): LockTarget {
  const lang = isObj(raw) ? raw["lang"] : undefined;
  const out = isObj(raw) ? raw["out"] : undefined;
  const packageName = isObj(raw) ? raw["package"] : undefined;
  const validPackage =
    packageName === undefined ||
    (lang === "go" && typeof packageName === "string" && isGoPackageName(packageName));
  if (typeof lang !== "string" || !isGenLang(lang) || typeof out !== "string" || !validPackage) {
    throw new Error(`Invalid lock ${file}: bad targets entry ${JSON.stringify(raw)}.`);
  }
  return typeof packageName === "string" ? { lang, out, package: packageName } : { lang, out };
}

async function readOptional(
  sources: SourceProvider,
  file: string,
  what: string,
): Promise<string | undefined> {
  const resolved = await resolveProjectFile(sources, file, what);
  try {
    return await sources.readFile(resolved);
  } catch {
    return undefined;
  }
}

/** One `--gen <lang>:<file>` target. */
export interface GenTarget {
  /** Output language. */
  readonly lang: GenErrorsLang;
  /** Output file, relative to the project root. */
  readonly file: string;
  /** Go package name (`go:` only). @default "apierrors" */
  readonly package?: string | undefined;
}

const GEN_LANGS: ReadonlySet<string> = new Set<GenErrorsLang>(["ts", "json", "go", "py"]);
const GEN_USAGE = "Expected ts:<file>, json:<file>, go:<file>[,package=<name>] or py:<file>.";

function isGenLang(lang: string): lang is GenErrorsLang {
  return GEN_LANGS.has(lang);
}

/**
 * Parse `--gen ts:src/errors.registry.ts` (or `json:<file>`, `go:<file>[,package=<name>]`,
 * `py:<file>`).
 *
 * @param spec - The flag value.
 * @returns The target.
 * @throws When the language, file or an option is missing or unsupported.
 */
export function parseGenTarget(spec: string): GenTarget {
  const colon = spec.indexOf(":");
  const lang = spec.slice(0, colon);
  const [file = "", ...options] = spec.slice(colon + 1).split(",");
  if (colon < 0 || !isGenLang(lang) || file.length === 0) {
    throw new Error(`Invalid --gen "${spec}". ${GEN_USAGE}`);
  }
  let packageName: string | undefined;
  for (const option of options) {
    const name = option.startsWith("package=") ? option.slice("package=".length) : undefined;
    if (lang !== "go" || name === undefined || !isGoPackageName(name)) {
      throw new Error(`Invalid --gen "${spec}": unsupported option "${option}". ${GEN_USAGE}`);
    }
    packageName = name;
  }
  return packageName === undefined ? { lang, file } : { lang, file, package: packageName };
}

/**
 * A target's files (the Go runtime files too) with their content, generated from the vendored
 * registry text (named `registry` in the generated headers).
 */
async function generate(
  registry: { readonly file: string; readonly text: string },
  target: LockTarget,
): Promise<ReadonlyMap<string, string>> {
  // Only the registry text is readable: generation never touches the project.
  const vendored: SourceProvider = {
    kind: "memory",
    listFiles: () => Promise.resolve([]),
    readFile: (file) =>
      file === registry.file
        ? Promise.resolve(registry.text)
        : Promise.reject(new Error(`Cannot read ${file} while generating.`)),
    writeFile: () => Promise.reject(new Error("Generating writes nothing.")),
  };
  const result = await generateErrors(vendored, {
    lang: target.lang,
    registry: registry.file,
    out: target.out,
    package: target.package,
  });
  if (result.issues.length > 0)
    throw new Error(`Cannot generate ${target.out}: the registry is invalid.`);
  return new Map([
    [target.out, result.content],
    ...result.files.map((file): [string, string] => [file.name, file.content]),
  ]);
}

/** Options for {@link pullContract}. */
export interface PullOptions extends RegistrySourceOptions {
  /** Source; defaults to the lock's `source`. */
  readonly from?: string | undefined;
  /** Vendored registry path. @default "errors.registry.json" */
  readonly out?: string | undefined;
  /** Lock path. @default "errors.registry.lock.json" */
  readonly lock?: string | undefined;
  /**
   * Files to generate from the vendored registry. `undefined` regenerates the targets the lock
   * records; `[]` generates none (and records none).
   */
  readonly gen?: readonly GenTarget[] | undefined;
  /**
   * Refuse a registry whose hash differs from the one the lock pins (`--frozen`, for CI): nothing
   * is written. Needs the lock.
   */
  readonly frozen?: boolean | undefined;
  /**
   * Refuse a registry whose {@link registryHash} is not this hex digest (`--expect-sha256`; a
   * `sha256:` prefix is allowed): nothing is written.
   */
  readonly expectSha256?: string | undefined;
}

/** Result of {@link pullContract}. */
export interface PullResult {
  /** Registry issues; nothing is written when there are any. */
  readonly issues: readonly RegistryIssue[];
  /** The written lock (when `issues` is empty). */
  readonly lock: ContractLock | undefined;
  /** Number of codes in the canonical projection. */
  readonly codes: number;
  /** Every file written. */
  readonly written: readonly string[];
}

function resolveFrom(
  options: PullOptions,
  lock: ContractLock | undefined,
  lockFile: string,
): string {
  if (options.from !== undefined && options.from.length > 0) return options.from;
  if (lock === undefined)
    throw new Error(`Pass --from <path|https URL|git+https URL> (no ${lockFile} to read it from).`);
  return lock.source;
}

const SHA256_PREFIX_RE = /^sha256:/iu;

/** Why the pulled registry is refused under `frozen` / `expectSha256`, if it is. */
function pinIssues(
  hash: string,
  options: PullOptions,
  pinned: {
    readonly lock: ContractLock | undefined;
    readonly lockFile: string;
    readonly spec: string;
  },
): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const expected = options.expectSha256?.replace(SHA256_PREFIX_RE, "").toLowerCase();
  if (expected !== undefined && expected !== hash) {
    issues.push({
      path: "sha256",
      message: `${pinned.spec} has sha256 ${hash}, not the expected ${expected} (--expect-sha256). Nothing was written.`,
    });
  }
  if (options.frozen === true && pinned.lock !== undefined && pinned.lock.sha256 !== hash) {
    issues.push({
      path: "sha256",
      message: `${pinned.spec} has sha256 ${hash}, but ${pinned.lockFile} pins ${pinned.lock.sha256} (--frozen). Nothing was written; pull without --frozen to update the lock.`,
    });
  }
  return issues;
}

/**
 * Issues of a registry as written (what is vendored and what the generators read), then of its
 * canonical projection: the projection drops what it cannot read (a code that is not an object, a
 * `domains` that is not a list), so validating it alone accepts a broken file.
 */
function registryIssues(raw: unknown, json: unknown): readonly RegistryIssue[] {
  const issues = validateRegistry(raw);
  return issues.length > 0 ? issues : validateRegistry(json);
}

/**
 * Validate a loaded registry as written and as projected (`contract diff` inputs).
 *
 * @param raw - The parsed registry.
 * @returns Its issues; empty when valid.
 */
export function loadedRegistryIssues(raw: unknown): readonly RegistryIssue[] {
  return registryIssues(raw, toRegistryJson(raw));
}

/** The lock as it is before the pull; `--frozen` requires one. */
async function readPreviousLock(
  sources: SourceProvider,
  lockFile: string,
  frozen: boolean,
): Promise<ContractLock | undefined> {
  const lockText = await readOptional(sources, lockFile, "Lock");
  const previous = lockText === undefined ? undefined : parseLock(lockText, lockFile);
  if (frozen && previous === undefined) {
    throw new Error(`--frozen needs ${lockFile}: it pins the registry hash to accept.`);
  }
  return previous;
}

/**
 * The targets to generate and record. No `gen` (no --gen flag) regenerates what the lock records,
 * so a re-pull never drops targets.
 */
function lockTargets(
  gen: readonly GenTarget[] | undefined,
  previous: ContractLock | undefined,
): LockTarget[] {
  const targets: readonly GenTarget[] =
    gen ??
    (previous?.targets ?? []).map((target) => ({
      lang: target.lang,
      file: target.out,
      package: target.package,
    }));
  return targets.map((target): LockTarget =>
    target.lang === "go"
      ? { lang: target.lang, out: target.file, package: target.package ?? "apierrors" }
      : { lang: target.lang, out: target.file },
  );
}

/** Every file the targets generate from the vendored registry, in memory. */
async function generateTargets(
  registry: { readonly file: string; readonly text: string },
  targets: readonly LockTarget[],
): Promise<Map<string, string>> {
  const outputs = new Map<string, string>();
  for (const target of targets) {
    // oxlint-disable-next-line no-await-in-loop -- Targets are generated in order.
    for (const [file, content] of await generate(registry, target)) outputs.set(file, content);
  }
  return outputs;
}

/**
 * `typedintl contract pull`: copy or fetch a registry, validate it, vendor it at `out`, generate
 * the `gen` targets from it and write the lock (`source`, `name`, `version`, `sha256`,
 * `generated`). Nothing is written when the registry is invalid.
 *
 * @param sources - Project file access (writes go through it).
 * @param options - Source, output paths, generators and network limits.
 * @returns Issues, the lock and the files written.
 */
export async function pullContract(
  sources: SourceProvider,
  options: PullOptions = {},
): Promise<PullResult> {
  const out = options.out ?? DEFAULT_REGISTRY_FILE;
  const lockFile = options.lock ?? DEFAULT_LOCK_FILE;
  const previous = await readPreviousLock(sources, lockFile, options.frozen === true);
  const loaded = await loadRegistrySource(
    sources,
    resolveFrom(options, previous, lockFile),
    options,
  );
  const json = toRegistryJson(loaded.raw);
  const issues = registryIssues(loaded.raw, json);
  if (issues.length > 0) return { issues, lock: undefined, codes: 0, written: [] };
  const hash = registryHash(loaded.raw);
  const refused = pinIssues(hash, options, { lock: previous, lockFile, spec: loaded.spec });
  if (refused.length > 0) return { issues: refused, lock: undefined, codes: 0, written: [] };
  // Generate everything in memory first, then refuse before writing anything when any output
  // (registry, lock, generated and runtime files) is a symlink or resolves outside the workspace.
  const targets = lockTargets(options.gen, previous);
  const outputs = await generateTargets({ file: out, text: loaded.text }, targets);
  const written = [out, lockFile, ...outputs.keys()];
  await Promise.all(written.map((file) => checkProjectOutput(sources, file)));
  await sources.writeFile(out, loaded.text);
  const generated: Record<string, string> = {};
  for (const [file, content] of outputs) {
    // oxlint-disable-next-line no-await-in-loop -- Generated files are written one by one.
    await sources.writeFile(file, content);
    generated[file] = fileHash(content);
  }
  const lock: ContractLock = {
    source: loaded.spec,
    ...(loaded.format === "code-list-v3" ? { sourceFormat: loaded.format } : {}),
    name: typeof json["name"] === "string" ? json["name"] : "",
    version: typeof json["version"] === "string" ? json["version"] : "",
    sha256: hash,
    targets,
    generated: Object.fromEntries(
      // Code-unit order (the keys are unique), never localeCompare: the lock must not depend on
      // the host locale.
      Object.entries(generated).toSorted(([left], [right]) => (left < right ? -1 : 1)),
    ),
  };
  await sources.writeFile(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
  const codes = isObj(json["codes"]) ? Object.keys(json["codes"]).length : 0;
  return { issues, lock, codes, written: [out, ...Object.keys(generated), lockFile] };
}

/** Rule ids of `typedintl contract check` findings. */
export type ContractRule =
  | "contract-lock-missing"
  | "contract-registry-missing"
  | "contract-registry-invalid"
  | "contract-hash-mismatch"
  | "contract-lock-mismatch"
  | "contract-generated-missing"
  | "contract-generated-stale"
  | "contract-generated-modified"
  | "contract-drift";

/** One `typedintl contract check` finding. */
export interface ContractFinding {
  /** What kind of drift. */
  readonly rule: ContractRule;
  /** File the finding applies to. */
  readonly file: string;
  /** Human-readable description. */
  readonly message: string;
}

/** Options for {@link checkContract}. */
export interface ContractCheckOptions extends RegistrySourceOptions {
  /** Vendored registry path. @default "errors.registry.json" */
  readonly out?: string | undefined;
  /** Lock path. @default "errors.registry.lock.json" */
  readonly lock?: string | undefined;
  /**
   * Source to compare the vendored registry with (path or URL). Defaults to the lock's `source`
   * when that is a project path that exists; network sources are only fetched when passed here.
   */
  readonly against?: string | undefined;
}

/** Result of {@link checkContract}. */
export interface ContractCheckResult {
  /** Every finding; empty when the vendored contract is in sync. */
  readonly findings: readonly ContractFinding[];
  /** Classified changes from the vendored registry to `against`, when they differ. */
  readonly diff: RegistryDiff | undefined;
  /** The source the vendored registry was compared with (`against` or the lock's local source). */
  readonly against?: string | undefined;
}

async function checkGenerated(
  sources: SourceProvider,
  files: {
    readonly lock: ContractLock;
    readonly lockFile: string;
    readonly registryFile: string;
    readonly registryText: string;
  },
  report: (finding: ContractFinding) => void,
): Promise<void> {
  const { lock, lockFile, registryFile, registryText } = files;
  // Every file the recorded targets produce, runtime files included: none can be left out.
  const expected = new Map<string, string>();
  for (const target of lock.targets) {
    // oxlint-disable-next-line no-await-in-loop -- Few targets, generated in order.
    const generated = await generate({ file: registryFile, text: registryText }, target);
    for (const [name, text] of generated) expected.set(name, text);
  }
  for (const [file, text] of expected) {
    // oxlint-disable-next-line no-await-in-loop -- Few files, read in order.
    const content = await readOptional(sources, file, "Generated file");
    const hash = lock.generated[file];
    if (content === undefined) {
      report({
        rule: "contract-generated-missing",
        file,
        message: `${file} is missing. Run "typedintl contract pull".`,
      });
    } else if (normalizeEol(text) !== normalizeEol(content)) {
      report({
        rule: "contract-generated-stale",
        file,
        message: `${file} is stale: it does not match ${registryFile}. Run "typedintl contract pull".`,
      });
    } else if (hash !== undefined && fileHash(content) !== hash) {
      report({
        rule: "contract-generated-modified",
        file,
        message: `${file} does not match its hash in ${lockFile}. Run "typedintl contract pull".`,
      });
    }
    if (hash === undefined) {
      report({
        rule: "contract-lock-mismatch",
        file,
        message: `${lockFile} does not list ${file}, which its targets generate. Run "typedintl contract pull".`,
      });
    }
  }
  for (const file of Object.keys(lock.generated)) {
    if (expected.has(file)) continue;
    report({
      rule: "contract-lock-mismatch",
      file,
      message: `${lockFile} lists ${file}, which no target in it generates. Run "typedintl contract pull".`,
    });
  }
}

/**
 * The source to compare with: `--against`, else the lock's source when it is a project path that
 * exists (a URL is never fetched implicitly).
 */
async function againstSource(
  sources: SourceProvider,
  options: ContractCheckOptions,
  lock: ContractLock,
): Promise<string | undefined> {
  if (options.against !== undefined) return options.against;
  if (lock.source.length === 0 || isUrlSpec(lock.source)) return undefined;
  try {
    await sources.readFile(await resolveProjectFile(sources, lock.source, "Source"));
    return lock.source;
  } catch {
    return undefined;
  }
}

async function checkAgainst(
  sources: SourceProvider,
  compared: {
    readonly vendored: unknown;
    readonly vendoredHash: string;
    readonly lock: ContractLock;
  },
  options: ContractCheckOptions & { readonly out: string },
  report: (finding: ContractFinding) => void,
): Promise<Pick<ContractCheckResult, "diff" | "against">> {
  const against = await againstSource(sources, options, compared.lock);
  if (against === undefined) return { diff: undefined };
  const source: LoadedRegistrySource = await loadRegistrySource(sources, against, options);
  const invalid = registryIssues(source.raw, toRegistryJson(source.raw));
  if (invalid.length > 0) {
    // A diff of what the projection could read would hide the broken parts.
    for (const issue of invalid) {
      report({
        rule: "contract-registry-invalid",
        file: against,
        message: `${against}: ${issue.path}: ${issue.message}`,
      });
    }
    return { diff: undefined, against };
  }
  const { vendored } = compared;
  const diff = diffRegistries(vendored, source.raw);
  // Drift is a different registryHash with a classified change or a new version between the
  // canonical forms (anything else, such as a reordered set, is no drift); documentation-only
  // differences are informational.
  const versionChanged = diff.fromVersion !== diff.toVersion;
  if (diff.changes.length === 0 && !versionChanged) return { diff: undefined, against };
  if (registryHash(source.raw) === compared.vendoredHash) {
    return { diff: diff.changes.length > 0 ? diff : undefined, against };
  }
  const what =
    diff.changes.length > 0
      ? `${diff.changes.length} change(s), ${diff.level}`
      : `version ${diff.fromVersion} -> ${diff.toVersion}, no contract changes`;
  report({
    rule: "contract-drift",
    file: options.out,
    message: `${options.out} differs from ${against} (${what}). Run "typedintl contract pull --from ${against}".`,
  });
  return { diff, against };
}

/**
 * `typedintl contract check`: CI drift check of a vendored registry. Reports a missing lock or
 * registry, an invalid registry, a registry whose hash (or name and version) differs from the lock,
 * generated files that are missing, stale or edited, and a source that differs from the vendored
 * copy (with the classified changes): `against`, or by default the lock's source when it is a
 * local path that exists (network sources need an explicit `against`).
 *
 * @param sources - Project file access.
 * @param options - Paths and the optional `against` source.
 * @returns Findings and the diff against the source.
 */
export async function checkContract(
  sources: SourceProvider,
  options: ContractCheckOptions = {},
): Promise<ContractCheckResult> {
  const out = options.out ?? DEFAULT_REGISTRY_FILE;
  const lockFile = options.lock ?? DEFAULT_LOCK_FILE;
  const findings: ContractFinding[] = [];
  const report = (finding: ContractFinding): void => {
    findings.push(finding);
  };
  const lockText = await readOptional(sources, lockFile, "Lock");
  const registryText = await readOptional(sources, out, "Registry");
  if (lockText === undefined) {
    report({
      rule: "contract-lock-missing",
      file: lockFile,
      message: `${lockFile} is missing. Run "typedintl contract pull --from <source>".`,
    });
  }
  if (registryText === undefined) {
    report({
      rule: "contract-registry-missing",
      file: out,
      message: `${out} is missing. Run "typedintl contract pull".`,
    });
  }
  if (lockText === undefined || registryText === undefined) return { findings, diff: undefined };
  const lock = parseLock(lockText, lockFile);
  let vendored: unknown;
  try {
    vendored = JSON.parse(registryText);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    report({
      rule: "contract-registry-invalid",
      file: out,
      message: `${out} is not valid JSON: ${reason}`,
    });
    return { findings, diff: undefined };
  }
  // Canonicalized and hashed once: a large registry costs milliseconds per pass.
  const json = toRegistryJson(vendored);
  for (const issue of registryIssues(vendored, json)) {
    report({
      rule: "contract-registry-invalid",
      file: out,
      message: `${out}: ${issue.path}: ${issue.message}`,
    });
  }
  if (findings.length > 0) return { findings, diff: undefined };
  const vendoredHash = registryHash(vendored);
  if (vendoredHash !== lock.sha256) {
    report({
      rule: "contract-hash-mismatch",
      file: out,
      message: `${out} does not match the sha256 in ${lockFile}: it was edited by hand or pulled without the lock. Run "typedintl contract pull".`,
    });
  }
  if (json["name"] !== lock.name || json["version"] !== lock.version) {
    report({
      rule: "contract-lock-mismatch",
      file: lockFile,
      message: `${lockFile} records ${lock.name}@${lock.version}, ${out} is ${JSON.stringify(json["name"])}@${JSON.stringify(json["version"])}.`,
    });
  }
  await checkGenerated(sources, { lock, lockFile, registryFile: out, registryText }, report);
  const compared = await checkAgainst(
    sources,
    { vendored, vendoredHash, lock },
    { ...options, out },
    report,
  );
  return { findings, ...compared };
}

/** Output format of the contract commands. */
export type ContractFormat = "pretty" | "json" | "github";

/** One line per change: `  major  codes.auth.x.params.y: added required param`. */
export function formatDiffLines(diff: RegistryDiff): string[] {
  return diff.changes.map(
    (change) =>
      `  ${change.class.padEnd(9)} ${escapeControls(change.path)}: ${escapeControls(change.message)}`,
  );
}

function githubLine(
  level: "error" | "warning" | "notice",
  file: string | undefined,
  message: string,
): string {
  const props = file === undefined ? "" : ` file=${escapeGithubProp(file)}`;
  return `::${level}${props}::${escapeGithubMessage(message)}`;
}

/**
 * Render `contract check` results.
 *
 * @param result - Findings and diff.
 * @param format - `pretty`, `json` or `github`.
 * @param options - `pathPrefix`: prepended to `github` file paths (see `resolveReportPaths`).
 * @returns The report.
 */
export function formatContractCheck(
  result: ContractCheckResult,
  format: ContractFormat,
  options?: { readonly pathPrefix?: string | undefined },
): string {
  if (format === "json") {
    return JSON.stringify({ passed: result.findings.length === 0, ...result }, null, 2);
  }
  if (format === "github") {
    const lines = result.findings.map((finding) =>
      githubLine(
        "error",
        toReportPath(finding.file, options?.pathPrefix),
        `[${finding.rule}] ${finding.message}`,
      ),
    );
    for (const change of result.diff?.changes ?? []) {
      lines.push(
        githubLine("notice", undefined, `[${change.class}] ${change.path}: ${change.message}`),
      );
    }
    return lines.join("\n");
  }
  if (result.findings.length === 0) {
    const docs =
      result.diff === undefined
        ? []
        : [
            escapeControls(
              `Documentation differs from ${result.against ?? "the source"} (informational):`,
            ),
            ...formatDiffLines(result.diff),
          ];
    return ["Error contract is in sync with its lock.", ...docs].join("\n");
  }
  const lines = result.findings.map(
    (finding) => `✖ [${finding.rule}] ${escapeControls(finding.message)}`,
  );
  if (result.diff !== undefined) lines.push("Changes:", ...formatDiffLines(result.diff));
  return lines.join("\n");
}

/**
 * Render `contract diff` results.
 *
 * @param diff - The classified changes.
 * @param format - `pretty`, `json` or `github`.
 * @param requireBump - Whether the bump is enforced (adds the verdict).
 * @returns The report.
 */
export function formatContractDiff(
  diff: RegistryDiff,
  format: ContractFormat,
  requireBump: boolean,
): string {
  if (format === "json") return JSON.stringify(diff, null, 2);
  const verdict =
    requireBump && !diff.bumpOk
      ? `version ${diff.fromVersion} -> ${diff.toVersion} is a ${diff.bump} bump, but the changes are ${diff.level}.`
      : undefined;
  const forbidden =
    diff.level === "forbidden"
      ? "forbidden changes: codes are never renamed or reused."
      : undefined;
  if (format === "github") {
    const lines = diff.changes.map((change) =>
      githubLine(
        change.class === "forbidden" ? "error" : "notice",
        undefined,
        `[${change.class}] ${change.path}: ${change.message}`,
      ),
    );
    if (verdict !== undefined) lines.push(githubLine("error", undefined, verdict));
    return lines.join("\n");
  }
  if (diff.changes.length === 0) {
    return escapeControls(`No contract changes (${diff.fromVersion} -> ${diff.toVersion}).`);
  }
  return [
    escapeControls(
      `${diff.changes.length} change(s), ${diff.level} (${diff.fromVersion} -> ${diff.toVersion}, ${diff.bump} bump):`,
    ),
    ...formatDiffLines(diff),
    ...[forbidden, verdict]
      .filter((line): line is string => line !== undefined)
      .map((line) => escapeControls(`✖ ${line}`)),
  ].join("\n");
}
