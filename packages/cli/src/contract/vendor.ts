import { toRegistryJson, validateRegistry, type RegistryIssue } from "@typedintl/core/errors";
import { isObj } from "@typedintl/shared";
import { generateErrors, type GenErrorsLang } from "../codegen/generate.js";
import {
  GENERATED_HEADER,
  GO_RUNTIME_FILES,
  isGoIdentifier,
  isGoPackageName,
  parseGoTypes,
} from "../codegen/go/generate.js";
import { checkProjectOutput, resolveProjectFile } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";
import {
  diffRegistries,
  type ChangeClass,
  type RegistryChange,
  type RegistryDiff,
} from "./diff.js";
import { legacyNumberIssues } from "./import-registry.js";
import {
  DERIVED_VERSION_HASH_BASE,
  derivedVersionMark,
  fileHash,
  normalizeEol,
  registryHash,
  textSha256,
} from "./registry-hash.js";
import {
  isUrlSpec,
  loadRegistrySource,
  type LoadedRegistrySource,
  type RegistrySourceOptions,
} from "./source.js";

/** `errors.registry.lock.json`: where a vendored registry came from and what it hashed to. */
export interface ContractLock {
  /**
   * The `--from` source: a path, an https URL or a git+https URL (a local checkout is recorded as
   * its https `origin` at the resolved commit when it has one).
   */
  readonly source: string;
  /** The commit a git source resolved to when pulled; `pull --frozen` refuses another. */
  readonly commit?: string | undefined;
  /** Format of `source` when it is not a typedintl registry (it was converted when pulled). */
  readonly sourceFormat?: "code-list-v3" | undefined;
  /**
   * SHA-256 (hex) of the source file as fetched, before any conversion, line endings normalized:
   * for a source with LF line endings, the same digest as its own `sha256sum`. `pull --frozen`
   * refuses a source whose bytes changed. Absent for a registry module.
   */
  readonly sourceSha256?: string | undefined;
  /**
   * Where `--keep-source` vendored the source file byte for byte; `contract check` holds it to
   * `sourceSha256` (line endings normalized, so a CRLF checkout passes).
   */
  readonly sourceFile?: string | undefined;
  /** Registry `name`. */
  readonly name: string;
  /** Registry `version`. */
  readonly version: string;
  /**
   * The version a converted code list was pulled at with `--contract-version`. A pull without the
   * flag, `--frozen` included, and `contract check` read the source at this version again, over
   * a `contractVersion` of the source's own, as the flag did. Pull with `--contract-version
   * <semver>` to change it, or `--contract-version derived` to drop it.
   */
  readonly contractVersion?: string | undefined;
  /**
   * {@link registryHash} of the vendored registry: the contract hash, of its wire contract only
   * (no titles, descriptions or extensions), as in the headers of generated files and as
   * `--expect-sha256` takes it. A version `contract pull` derived (marked
   * `extensions["x-code-list"].versionDerived: "<version>"` in the vendored file) is hashed as `1.0.0`, so
   * pulling the same source gives the same hash on every machine.
   */
  readonly sha256: string;
  /**
   * SHA-256 (hex) of the vendored registry file, line endings normalized: every byte of it,
   * titles and extensions included. `contract check` fails on any edit.
   */
  readonly fileSha256?: string | undefined;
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
  /** `false`: the generated module holds no code titles (`ts` only). Absent: it keeps them. */
  readonly titles?: false | undefined;
  /** `"none"`: contract data only, no problem runtime (`go` and `py`). Absent: the full runtime. */
  readonly runtime?: "none" | undefined;
  /** Existing type of the code constants (`go` with `runtime: "none"` only). */
  readonly codeType?: string | undefined;
  /** `"none"`: no params structs (`go` with `runtime: "none"` only). Absent: params structs. */
  readonly params?: "none" | undefined;
  /** Go types of params struct fields by registry param type (`go` with `runtime: "none"`). */
  readonly goTypes?: Readonly<Record<string, string>> | undefined;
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
  const optional = (key: string): string | undefined =>
    typeof raw[key] === "string" ? raw[key] : undefined;
  return {
    source: String(raw["source"]),
    commit: optional("commit"),
    sourceFormat: raw["sourceFormat"] === "code-list-v3" ? "code-list-v3" : undefined,
    sourceSha256: optional("sourceSha256"),
    sourceFile: optional("sourceFile"),
    fileSha256: optional("fileSha256"),
    name: String(raw["name"]),
    version: String(raw["version"]),
    contractVersion: optional("contractVersion"),
    sha256: String(raw["sha256"]),
    targets: targets.map((target) => parseLockTarget(target, file)),
    generated: Object.fromEntries(
      Object.entries(generated).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
  };
}

/** Whether a lock target's options fit its language. */
function validOptions(lang: unknown, raw: Readonly<Record<string, unknown>>): boolean {
  const { package: packageName, titles, runtime, codeType } = raw;
  const validPackage =
    packageName === undefined ||
    (lang === "go" && typeof packageName === "string" && isGoPackageName(packageName));
  // `true` is what an earlier version recorded for the now default; it is read as the default.
  return (
    validPackage &&
    validRuntimeOptions(lang, runtime, codeType) &&
    validParamsOptions(lang, raw) &&
    (titles === undefined || (lang === "ts" && typeof titles === "boolean"))
  );
}

/** Whether a lock target's `params` and `goTypes` fit its language and runtime. */
function validParamsOptions(lang: unknown, raw: Readonly<Record<string, unknown>>): boolean {
  const { runtime, params, goTypes } = raw;
  if (params === undefined && goTypes === undefined) return true;
  if (lang !== "go" || runtime !== "none") return false;
  if (goTypes === undefined) return params === "none";
  return params === undefined && goTypesOf(goTypes) !== undefined;
}

/** A recorded `goTypes` object, or undefined when it is not a valid mapping. */
function goTypesOf(raw: unknown): Readonly<Record<string, string>> | undefined {
  if (!isObj(raw)) return undefined;
  const entries = Object.entries(raw);
  if (entries.length === 0 || entries.some(([, type]) => typeof type !== "string")) {
    return undefined;
  }
  const parsed = parseGoTypes(entries.map(([key, type]) => `${key}=${String(type)}`));
  return "error" in parsed ? undefined : parsed.goTypes;
}

/** Whether a lock target's `runtime` and `codeType` fit its language. */
function validRuntimeOptions(lang: unknown, runtime: unknown, codeType: unknown): boolean {
  if (runtime === undefined) return codeType === undefined;
  if (runtime !== "none" || (lang !== "go" && lang !== "py")) return false;
  return (
    codeType === undefined ||
    (lang === "go" && typeof codeType === "string" && isGoIdentifier(codeType))
  );
}

function parseLockTarget(raw: unknown, file: string): LockTarget {
  const entry = isObj(raw) ? raw : {};
  const { lang, out, package: packageName, titles, runtime, codeType, params } = entry;
  if (
    typeof lang !== "string" ||
    !isGenLang(lang) ||
    typeof out !== "string" ||
    !validOptions(lang, entry)
  ) {
    throw new Error(`Invalid lock ${file}: bad targets entry ${JSON.stringify(raw)}.`);
  }
  return {
    lang,
    out,
    ...(typeof packageName === "string" ? { package: packageName } : {}),
    ...(titles === false ? { titles } : {}),
    ...(runtime === "none" ? { runtime } : {}),
    ...(typeof codeType === "string" ? { codeType } : {}),
    ...(params === "none" ? { params } : {}),
    ...(entry["goTypes"] === undefined ? {} : { goTypes: goTypesOf(entry["goTypes"]) }),
  };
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
  /** `false`: leave the code titles out of the generated module (`ts:<file>,no-titles`). */
  readonly titles?: false | undefined;
  /** `"none"`: contract data only (`go:<file>,runtime=none`, `py:<file>,runtime=none`). */
  readonly runtime?: "none" | undefined;
  /** Existing code type (`go:<file>,runtime=none,code-type=<Name>`). */
  readonly codeType?: string | undefined;
  /** `"none"`: no params structs (`go:<file>,runtime=none,params=none`). */
  readonly params?: "none" | undefined;
  /** Go types by param type (`go:<file>,runtime=none,go-type=datetime=time.Time;money=int64`). */
  readonly goTypes?: Readonly<Record<string, string>> | undefined;
}

const GEN_LANGS: ReadonlySet<string> = new Set<GenErrorsLang>(["ts", "json", "go", "py"]);
const GEN_USAGE =
  "Expected ts:<file>[,no-titles], json:<file>, go:<file>[,package=<name>][,runtime=none[,code-type=<Name>][,params=none|,go-type=<type>=<Go type>[;...]]] or py:<file>[,runtime=none].";

function isGenLang(lang: string): lang is GenErrorsLang {
  return GEN_LANGS.has(lang);
}

/**
 * Parse `--gen ts:src/errors.registry.ts` (or `json:<file>`, `go:<file>[,package=<name>]`,
 * `py:<file>`; `ts:<file>,no-titles` leaves the code titles out; `runtime=none` on `go` and `py`
 * generates the contract data only, and on `go` with it `code-type=<Name>` types the code
 * constants with an existing type, `params=none` leaves the params structs out and
 * `go-type=datetime=time.Time;money=int64` (`;`-separated, or repeated) maps param types).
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
  const goTypeSpecs = options.filter((option) => option.startsWith("go-type="));
  const set = genOptions(
    spec,
    lang,
    options.filter((option) => !goTypeSpecs.includes(option)),
  );
  const packageName = set.get("package");
  const codeType = set.get("code-type");
  // Each needs the runtime-less data file; the generator checks the rest.
  for (const key of ["code-type", "params"]) {
    if (set.has(key) && !set.has("runtime")) throw genOptionError(spec, `${key}=${set.get(key)}`);
  }
  const goTypes = genGoTypes(spec, lang, goTypeSpecs, set.has("runtime") && !set.has("params"));
  return {
    lang,
    file,
    ...(packageName === undefined ? {} : { package: packageName }),
    ...(set.has("no-titles") ? { titles: false as const } : {}),
    ...(set.has("runtime") ? { runtime: "none" as const } : {}),
    ...(codeType === undefined ? {} : { codeType }),
    ...(set.has("params") ? { params: "none" as const } : {}),
    ...(goTypes === undefined ? {} : { goTypes }),
  };
}

/** The `go-type=` options of a `--gen` target (`;`-separated mappings, or repeated). */
function genGoTypes(
  spec: string,
  lang: GenErrorsLang,
  options: readonly string[],
  allowed: boolean,
): Readonly<Record<string, string>> | undefined {
  if (options.length === 0) return undefined;
  const [first = ""] = options;
  if (lang !== "go" || !allowed) throw genOptionError(spec, first);
  const parsed = parseGoTypes(
    options.flatMap((option) => option.slice("go-type=".length).split(";")),
  );
  if ("error" in parsed) throw new Error(`Invalid --gen "${spec}": ${parsed.error}`);
  return parsed.goTypes;
}

const genOptionError = (spec: string, option: string): Error =>
  new Error(`Invalid --gen "${spec}": unsupported option "${option}". ${GEN_USAGE}`);

/** The options of a `--gen` target (`key=value` or a bare flag), checked against its language. */
function genOptions(
  spec: string,
  lang: GenErrorsLang,
  options: readonly string[],
): Map<string, string | undefined> {
  const set = new Map<string, string | undefined>();
  for (const option of options) {
    const eq = option.indexOf("=");
    const key = eq < 0 ? option : option.slice(0, eq);
    const value = eq < 0 ? undefined : option.slice(eq + 1);
    const check = Object.hasOwn(GEN_OPTIONS, key) ? GEN_OPTIONS[key] : undefined;
    if (check?.(lang, value) !== true) throw genOptionError(spec, option);
    set.set(key, value);
  }
  return set;
}

/** The options of a `--gen` target, by name: whether the language and value fit. */
const GEN_OPTIONS: Readonly<
  Record<string, (lang: GenErrorsLang, value: string | undefined) => boolean>
> = {
  "no-titles": (lang, value) => lang === "ts" && value === undefined,
  package: (lang, value) => lang === "go" && value !== undefined && isGoPackageName(value),
  runtime: (lang, value) => (lang === "go" || lang === "py") && value === "none",
  "code-type": (lang, value) => lang === "go" && value !== undefined && isGoIdentifier(value),
  params: (lang, value) => lang === "go" && value === "none",
};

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
    titles: target.titles,
    runtime: target.runtime,
    codeType: target.codeType,
    params: target.params,
    goTypes: target.goTypes,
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
  /**
   * Also vendor the source file byte for byte at this path (`--keep-source`), next to the
   * converted registry: the lock records it as `sourceFile`, and `contract check` holds it to
   * `sourceSha256`. Needs a source read as a file (not a registry module).
   */
  readonly keepSource?: string | undefined;
}

/** Result of {@link pullContract}. */
export interface PullResult {
  /** Registry issues; nothing is written when there are any. */
  readonly issues: readonly RegistryIssue[];
  /** The written lock (when `issues` is empty). */
  readonly lock: ContractLock | undefined;
  /** Number of codes in the vendored registry (transport codes merged on read not counted). */
  readonly codes: number;
  /** Every file written. */
  readonly written: readonly string[];
  /**
   * Files the previous lock listed that this pull no longer generates (a target dropped, moved
   * or switched to `runtime=none`), deleted as they were unchanged.
   */
  readonly removed?: readonly string[] | undefined;
  /** Such files left in place: changed since they were generated, or not deletable here. */
  readonly leftover?: readonly string[] | undefined;
}

function resolveFrom(
  options: PullOptions,
  lock: ContractLock | undefined,
  lockFile: string,
): string {
  if (options.from !== undefined && options.from.length > 0) return options.from;
  if (lock === undefined)
    throw new Error(
      `Pass --from <path|https URL|git+https URL|<repo path>#<ref>:<path>> (no ${lockFile} to read it from).`,
    );
  return lock.source;
}

const SHA256_PREFIX_RE = /^sha256:/iu;
/** `--contract-version derived`: drop the lock's `contractVersion`. */
const DERIVED = "derived";
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

/** What a pull would vendor, as the pins compare it. */
interface Pulled {
  /** {@link registryHash}. */
  readonly hash: string;
  /** SHA-256 of the file to vendor. */
  readonly fileSha256: string;
  /** The commit a git source resolved to. */
  readonly commit: string | undefined;
  /** SHA-256 of the source file, line endings normalized. */
  readonly sourceSha256: string | undefined;
}

/** Why the pulled registry is refused under `frozen` / `expectSha256`, if it is. */
function pinIssues(
  pulled: Pulled,
  options: PullOptions,
  pinned: {
    readonly lock: ContractLock | undefined;
    readonly lockFile: string;
    readonly spec: string;
  },
): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const { hash } = pulled;
  const expected = options.expectSha256?.replace(SHA256_PREFIX_RE, "").toLowerCase();
  if (expected !== undefined && expected !== hash) {
    issues.push({
      path: "sha256",
      message: `${pinned.spec} has sha256 ${hash}, not the expected ${expected} (--expect-sha256). Nothing was written.`,
    });
  }
  const { lock, lockFile, spec } = pinned;
  if (options.frozen !== true || lock === undefined) return issues;
  if (lock.commit !== undefined && pulled.commit !== undefined && lock.commit !== pulled.commit) {
    issues.push({
      path: "commit",
      message: `${spec} resolved to commit ${pulled.commit}, but ${lockFile} pins ${lock.commit} (--frozen). Nothing was written; pin the commit in the source (#<sha>:<path>), or pull without --frozen to update the lock.`,
    });
  }
  if (lock.sha256 !== hash) {
    issues.push({
      path: "sha256",
      message: `${spec} has sha256 ${hash}, but ${lockFile} pins ${lock.sha256} (--frozen). Nothing was written; pull without --frozen to update the lock.`,
    });
  } else if (lock.fileSha256 !== undefined && lock.fileSha256 !== pulled.fileSha256) {
    issues.push({
      path: "fileSha256",
      message: `${spec} would vendor a file with sha256 ${pulled.fileSha256}, but ${lockFile} pins ${lock.fileSha256} (--frozen): its titles, descriptions, extensions or formatting changed. Nothing was written; pull without --frozen to update the lock.`,
    });
  } else if (
    lock.sourceSha256 !== undefined &&
    pulled.sourceSha256 !== undefined &&
    lock.sourceSha256 !== pulled.sourceSha256
  ) {
    issues.push({
      path: "sourceSha256",
      message: `${spec} has sha256 ${pulled.sourceSha256} as a file, but ${lockFile} pins ${lock.sourceSha256} (--frozen): the source changed (formatting, order or fields the conversion keeps nowhere). Nothing was written; pull without --frozen to update the lock.`,
    });
  }
  return issues;
}

/** `version` raised by the strictest class of change, as semver (and, before 1.0.0, one place lower) asks. */
function bumpVersion(version: string, level: ChangeClass | "none"): string {
  const match = SEMVER_RE.exec(version);
  const [major, minor, patch] = [1, 2, 3].map((index) => Number(match?.[index] ?? 0));
  if (major === undefined || minor === undefined || patch === undefined) return version;
  const preStable = major === 0;
  if (level === "major" || level === "forbidden") {
    return preStable ? `0.${minor + 1}.0` : `${major + 1}.0.0`;
  }
  if (level === "minor") return preStable ? `0.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
  if (level === "patch") return `${major}.${minor}.${patch + 1}`;
  return version;
}

/**
 * `raw` at `version` with `extensions["x-code-list"].versionDerived` set to `mark` (keys kept
 * sorted), or removed when `mark` is `undefined`.
 */
function withMark(
  raw: Record<string, unknown>,
  version: unknown,
  mark: string | undefined,
): Record<string, unknown> {
  const extensions = isObj(raw["extensions"]) ? raw["extensions"] : {};
  const { versionDerived: _old, ...codeList } = isObj(extensions["x-code-list"])
    ? extensions["x-code-list"]
    : {};
  const marked = Object.fromEntries(
    Object.entries(mark === undefined ? codeList : { ...codeList, versionDerived: mark }).toSorted(
      ([left], [right]) => (left < right ? -1 : 1),
    ),
  );
  return { ...raw, version, extensions: { ...extensions, "x-code-list": marked } };
}

/** `raw` at `version`, marked as derived (see {@link isVersionDerived}). */
const markedDerived = (raw: Record<string, unknown>, version: string): Record<string, unknown> =>
  withMark(raw, version, version);

const jsonText = (raw: unknown): string => `${JSON.stringify(raw, null, 2)}\n`;

/**
 * A source with a version of its own, without a derived-version mark it may carry (a copy that
 * `contract pull` vendored elsewhere): the version is explicit here, and a version-only change
 * must move the contract hash. Vendored as JSON then, not byte for byte; `onWarning` says so.
 */
function withoutMark(
  loaded: LoadedRegistrySource,
  onWarning: ((message: string) => void) | undefined,
): LoadedRegistrySource {
  if (!isObj(loaded.raw) || derivedVersionMark(loaded.raw) === undefined) return loaded;
  const raw = withMark(loaded.raw, loaded.raw["version"], undefined);
  onWarning?.(
    `${loaded.spec} has its own version, so its extensions["x-code-list"].versionDerived mark is dropped.`,
  );
  return { ...loaded, raw, text: jsonText(raw) };
}

/**
 * How a source changed since a lock whose vendored file is gone: only the lock's hashes are left,
 * so `none` (the same file), `patch` (the same contract, another file) or `unknown`.
 */
function changeSinceLock(
  raw: Record<string, unknown>,
  lock: ContractLock,
): "none" | "patch" | "unknown" {
  // The lock's file was written either with a derived version or with an explicit one.
  const candidates = [markedDerived(raw, lock.version), { ...raw, version: lock.version }];
  if (!candidates.some((candidate) => registryHash(candidate) === lock.sha256)) return "unknown";
  const files = candidates.map((candidate) => textSha256(normalizeEol(jsonText(candidate))));
  return lock.fileSha256 === undefined || files.includes(lock.fileSha256) ? "none" : "patch";
}

/** A change to vendor data only: top-level `extensions`, or a code's `x-*` fields. */
const isVendorChange = (change: RegistryChange): boolean =>
  change.path === "extensions" ||
  change.path.startsWith("extensions.") ||
  // Code ids never hold a hyphen, so the first `.x-` starts a vendor field.
  /^codes\.[^-]*\.x-/u.test(change.path);

/**
 * A converted code list without a contract version of its own gets one derived from the vendored
 * copy it replaces: that copy's version, raised by the class of the changes since, and marked
 * derived (see {@link isVersionDerived}); a change to vendor data alone (`x-*` fields and
 * `extensions`, where a conversion keeps the fields it has no place for) keeps the version, so a
 * re-pull never moves `ContractVersion` or the contract header for it. Without a vendored copy,
 * the lock's version: as is when the lock's hashes match, a patch above when only the file
 * changed, and a major above when the contract changed (nothing is left to classify it against;
 * `onWarning` says so). Else `1.0.0`. Pulling the same source again keeps the version.
 */
function withDerivedVersion(
  loaded: LoadedRegistrySource,
  previous: unknown,
  context: {
    readonly lock: ContractLock | undefined;
    readonly out: string;
    readonly onWarning: ((message: string) => void) | undefined;
  },
): LoadedRegistrySource {
  if (loaded.versioned) return withoutMark(loaded, context.onWarning);
  if (!isObj(loaded.raw)) return loaded;
  const prior = isObj(previous) ? previous["version"] : undefined;
  const { lock } = context;
  let version = DERIVED_VERSION_HASH_BASE;
  if (isObj(previous) && typeof prior === "string" && SEMVER_RE.test(prior)) {
    // Both sides marked: the mark alone (a copy vendored at an explicit version) is no change.
    const before = markedDerived(previous, prior);
    const diff = diffRegistries(before, markedDerived(loaded.raw, prior));
    version = diff.changes.every(isVendorChange) ? prior : bumpVersion(prior, diff.level);
  } else if (lock !== undefined && SEMVER_RE.test(lock.version)) {
    const change = changeSinceLock(loaded.raw, lock);
    version = bumpVersion(lock.version, change === "unknown" ? "major" : change);
    if (change === "unknown") {
      context.onWarning?.(
        `${context.out} is missing, so the changes since ${lock.version} cannot be classified: the contract changed (its sha256 is not the lock's), so the version is raised to ${version}. Restore ${context.out} first, or pass --contract-version.`,
      );
    }
  }
  const raw = markedDerived(loaded.raw, version);
  return { ...loaded, raw, text: jsonText(raw) };
}

/** The vendored registry, parsed; `undefined` when it is missing, unreadable or not JSON. */
async function readVendored(sources: SourceProvider, file: string): Promise<unknown> {
  try {
    const text = await readOptional(sources, file, "Registry");
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Issues of a registry as written (what is vendored and what the generators read), then of its
 * canonical projection: the projection drops what it cannot read (a code that is not an object, a
 * `domains` that is not a list), so validating it alone accepts a broken file.
 */
function registryIssues(raw: unknown, json: unknown): readonly RegistryIssue[] {
  const issues = validateRegistry(raw);
  if (issues.length > 0) return issues;
  const projected = validateRegistry(json);
  return projected.length > 0 ? projected : legacyNumberIssues(raw);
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
      titles: target.titles,
      runtime: target.runtime,
      codeType: target.codeType,
      params: target.params,
      goTypes: target.goTypes,
    }));
  return targets.map((target): LockTarget => {
    const data = {
      ...(target.runtime === "none" ? { runtime: "none" as const } : {}),
      ...(target.codeType === undefined ? {} : { codeType: target.codeType }),
      ...(target.params === "none" ? { params: "none" as const } : {}),
      ...(target.goTypes === undefined ? {} : { goTypes: target.goTypes }),
    };
    if (target.lang === "go") {
      const base = { lang: target.lang, out: target.file, package: target.package ?? "apierrors" };
      return Object.assign(base, data);
    }
    if (target.lang === "py") return Object.assign({ lang: target.lang, out: target.file }, data);
    return target.lang === "ts" && target.titles === false
      ? { lang: target.lang, out: target.file, titles: false }
      : { lang: target.lang, out: target.file };
  });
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
 * `typedintl contract pull`: copy or fetch a registry, validate it, vendor it at `out` (and the
 * source file as is at `keepSource`), generate the `gen` targets from it and write the lock
 * (`source`, the `commit` a git source resolved to, `sourceSha256` of the source file, `name`,
 * `version`, the contract hash `sha256`, `fileSha256` of the vendored file, `generated`). A
 * converted code list without a contract version gets `contractVersion`, else the vendored copy's
 * version raised by the class of the changes since. Nothing is written when the registry is
 * invalid or a pin refuses it.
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
  const { keepSource } = options;
  const previous = await readPreviousLock(sources, lockFile, options.frozen === true);
  const loaded = await loadForPull(sources, options, { previous, lockFile, out });
  const json = toRegistryJson(loaded.raw);
  const issues = registryIssues(loaded.raw, json);
  if (issues.length > 0) return { issues, lock: undefined, codes: 0, written: [] };
  const hash = registryHash(loaded.raw);
  const fileSha256 = textSha256(normalizeEol(loaded.text));
  const sourceSha256 = sourceHash(loaded);
  const refused = pinIssues({ hash, fileSha256, commit: loaded.commit, sourceSha256 }, options, {
    lock: previous,
    lockFile,
    spec: loaded.spec,
  });
  if (refused.length > 0) return { issues: refused, lock: undefined, codes: 0, written: [] };
  // Generate everything in memory first, then refuse before writing anything when any output
  // (registry, kept source, lock, generated and runtime files) is a symlink or resolves outside
  // the workspace.
  const targets = lockTargets(options.gen, previous);
  const outputs = await generateTargets({ file: out, text: loaded.text }, targets);
  const kept = keepSource === undefined ? [] : [keepSource];
  const written = [out, ...kept, lockFile, ...outputs.keys()];
  await Promise.all(written.map((file) => checkProjectOutput(sources, file)));
  await sources.writeFile(out, loaded.text);
  if (keepSource !== undefined) await sources.writeFile(keepSource, loaded.sourceText ?? "");
  const generated: Record<string, string> = {};
  for (const [file, content] of outputs) {
    // oxlint-disable-next-line no-await-in-loop -- Generated files are written one by one.
    await sources.writeFile(file, content);
    generated[file] = fileHash(content);
  }
  const lock: ContractLock = {
    ...sourceFields(loaded, keepSource),
    name: typeof json["name"] === "string" ? json["name"] : "",
    version: typeof json["version"] === "string" ? json["version"] : "",
    ...(loaded.givenVersion === undefined ? {} : { contractVersion: loaded.givenVersion }),
    sha256: hash,
    fileSha256,
    targets,
    generated: Object.fromEntries(
      // Code-unit order (the keys are unique), never localeCompare: the lock must not depend on
      // the host locale.
      Object.entries(generated).toSorted(([left], [right]) => (left < right ? -1 : 1)),
    ),
  };
  await sources.writeFile(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
  const { removed, leftover } = await removeStale(sources, previous, written);
  const codes = codeCount(loaded.raw);
  const files = [out, ...kept, ...Object.keys(generated), lockFile];
  return { issues, lock, codes, written: files, removed, leftover };
}

/**
 * The files a lock's targets generate: each target's `out`, and the runtime files beside a Go
 * target with the full runtime. Never the free-form `generated` keys, which a hand-edited lock
 * could point anywhere.
 */
function targetFiles(targets: readonly LockTarget[]): Map<string, LockTarget["lang"]> {
  const files = new Map<string, LockTarget["lang"]>();
  for (const target of targets) {
    files.set(lockPath(target.out), target.lang);
    if (target.lang !== "go" || target.runtime === "none") continue;
    const dir = target.out.slice(0, target.out.lastIndexOf("/") + 1);
    for (const name of GO_RUNTIME_FILES) files.set(lockPath(`${dir}${name}`), "go");
  }
  return files;
}

/** First line of what each language's target generates. */
const GENERATED_FIRST_LINE: Readonly<Record<string, string>> = {
  go: GENERATED_HEADER,
  py: "# Code generated by typedintl gen errors. DO NOT EDIT.",
  ts: "// Generated by `typedintl gen errors`",
};

/** Whether `content` is what a target of `lang` generates: its header, or a valid registry. */
function looksGenerated(lang: LockTarget["lang"], content: string): boolean {
  const header = GENERATED_FIRST_LINE[lang];
  if (header !== undefined) return content.startsWith(header);
  try {
    return validateRegistry(JSON.parse(content)).length === 0;
  } catch {
    return false;
  }
}

/**
 * A path as a lock compares it: POSIX separators, empty and `.` segments dropped and `..` applied
 * (a leading `/` and leading `..` segments kept).
 */
function lockPath(file: string): string {
  const unix = file.replaceAll("\\", "/");
  const parts: string[] = [];
  for (const part of unix.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return `${unix.startsWith("/") ? "/" : ""}${parts.join("/")}`;
}

/** `file` as a case-insensitive, normalization-insensitive filesystem tells names apart. */
const sameName = (file: string): string => file.normalize("NFC").toLowerCase();

/**
 * Whether a pull may delete `file`: relative, inside the project root (whatever
 * --allow-outside-root says) and not under `.git`.
 */
function deletable(file: string): boolean {
  if (file.startsWith("/") || /^[A-Za-z]:/u.test(file)) return false;
  const parts = file.split("/");
  return parts[0] !== ".." && !parts.some((part) => part.toLowerCase() === ".git");
}

/**
 * Delete what the previous lock's targets generated and this pull no longer does (a target
 * dropped, moved or switched to `runtime=none`), when the file still holds what was generated
 * (its hash in that lock, and the generated header or a registry). A path outside the root or
 * under `.git`, a symlink and a changed file are never deleted: they are returned as left over,
 * never thrown. Nor is a file this pull writes, compared case-folded and NFC-normalized, as macOS
 * and Windows name files: there a target that only changed case is the same file.
 */
async function removeStale(
  sources: SourceProvider,
  previous: ContractLock | undefined,
  writes: readonly string[],
): Promise<{ readonly removed: string[]; readonly leftover: string[] }> {
  const hashes = new Map(
    Object.entries(previous?.generated ?? {}).map(([file, hash]) => [lockPath(file), hash]),
  );
  const written = new Set(writes.map((file) => sameName(lockPath(file))));
  const stale = [...targetFiles(previous?.targets ?? [])].filter(
    ([file]) => !written.has(sameName(file)) && hashes.has(file),
  );
  const removed: string[] = [];
  const leftover: string[] = [];
  for (const [file, lang] of stale) {
    // oxlint-disable-next-line no-await-in-loop -- Few files, each checked before it goes.
    const outcome = await removeOne(sources, file, { lang, hash: hashes.get(file) });
    if (outcome === "removed") removed.push(file);
    else if (outcome === "kept") leftover.push(file);
  }
  return { removed, leftover };
}

/** Delete one stale file if it may go and is unchanged; never throws. */
async function removeOne(
  sources: SourceProvider,
  file: string,
  expected: { readonly lang: LockTarget["lang"]; readonly hash: string | undefined },
): Promise<"removed" | "kept" | "missing"> {
  if (!deletable(file) || sources.deleteFile === undefined) return "kept";
  try {
    const content = await readOptional(sources, file, "Generated file");
    if (content === undefined) return "missing";
    if (fileHash(content) !== expected.hash || !looksGenerated(expected.lang, content)) {
      return "kept";
    }
    // Refuses a symlink, and a path that resolves outside the root through one.
    await checkProjectOutput(sources, file);
    await sources.deleteFile(file);
    return "removed";
  } catch {
    return "kept";
  }
}

/** SHA-256 of the source file, line endings normalized; `undefined` for a registry module. */
const sourceHash = (loaded: LoadedRegistrySource): string | undefined =>
  loaded.sourceText === undefined ? undefined : textSha256(normalizeEol(loaded.sourceText));

/** The codes a registry defines, without the transport codes its projection merges. */
function codeCount(raw: unknown): number {
  const codes = isObj(raw) ? raw["codes"] : undefined;
  return isObj(codes) ? Object.keys(codes).length : 0;
}

/**
 * The registry a pull vendors: read from `--from` (else the lock's source), checked against
 * `--keep-source` and `--contract-version`, with a derived version when it has none of its own.
 */
async function loadForPull(
  sources: SourceProvider,
  options: PullOptions,
  files: {
    readonly previous: ContractLock | undefined;
    readonly lockFile: string;
    readonly out: string;
  },
): Promise<LoadedRegistrySource> {
  const { keepSource } = options;
  // `derived` drops the lock's version: the source's own, else a derived one.
  const derived = options.contractVersion === DERIVED;
  const contractVersion = derived ? undefined : options.contractVersion;
  if (contractVersion !== undefined && !SEMVER_RE.test(contractVersion)) {
    throw new Error(
      `--contract-version "${contractVersion}" is not a semver version (1.2.0) or "derived".`,
    );
  }
  const from = resolveFrom(options, files.previous, files.lockFile);
  // A version given with --contract-version before is given again, as the flag gave it.
  const loaded = await loadRegistrySource(sources, from, {
    ...options,
    contractVersion,
    lockedContractVersion: derived ? undefined : files.previous?.contractVersion,
  });
  if (keepSource !== undefined && loaded.sourceText === undefined) {
    throw new Error(
      `--keep-source needs a source read as a file; ${loaded.spec} is a registry module.`,
    );
  }
  if (loaded.versioned) return withoutMark(loaded, options.onWarning);
  return withDerivedVersion(loaded, await readVendored(sources, files.out), {
    lock: files.previous,
    out: files.out,
    onWarning: options.onWarning,
  });
}

/** The lock fields that say where the registry came from, in lock order. */
function sourceFields(
  loaded: LoadedRegistrySource,
  keepSource: string | undefined,
): Pick<ContractLock, "source" | "commit" | "sourceFormat" | "sourceSha256" | "sourceFile"> {
  return {
    source: loaded.spec,
    ...(loaded.commit === undefined ? {} : { commit: loaded.commit }),
    ...(loaded.format === "code-list-v3" ? { sourceFormat: loaded.format } : {}),
    ...(loaded.sourceText === undefined ? {} : { sourceSha256: sourceHash(loaded) }),
    ...(keepSource === undefined ? {} : { sourceFile: keepSource }),
  };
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
  | "contract-generated-stray"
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
  for (const file of await strayRuntimeFiles(sources, lock.targets, expected)) {
    report({
      rule: "contract-generated-stray",
      file,
      message: `${file} is a generated Go runtime file that no target generates any more (the package will not compile with it). Delete it, or run "typedintl contract pull".`,
    });
  }
}

/**
 * Go runtime files (`problem.go`, ...) next to a Go target that does not generate them, as a
 * switch to `runtime=none` leaves them: they still carry the generated header.
 */
async function strayRuntimeFiles(
  sources: SourceProvider,
  targets: readonly LockTarget[],
  expected: ReadonlyMap<string, string>,
): Promise<string[]> {
  const candidates = targets
    .filter((target) => target.lang === "go")
    .flatMap((target) => {
      const dir = target.out.slice(0, target.out.lastIndexOf("/") + 1);
      return GO_RUNTIME_FILES.map((name) => `${dir}${name}`);
    })
    .filter((file, index, all) => !expected.has(file) && all.indexOf(file) === index);
  const contents = await Promise.all(
    candidates.map((file) => readOptional(sources, file, "Generated file")),
  );
  return candidates.filter((_, index) => contents[index]?.startsWith(GENERATED_HEADER) === true);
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
  // Neither a URL nor a local checkout (`<repo>#<ref>:<path>`) is read implicitly.
  if (lock.source.length === 0 || isUrlSpec(lock.source) || lock.source.includes("#")) {
    return undefined;
  }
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
    readonly registryText: string;
    readonly lock: ContractLock;
  },
  options: ContractCheckOptions & { readonly out: string },
  report: (finding: ContractFinding) => void,
): Promise<Pick<ContractCheckResult, "diff" | "against">> {
  const against = await againstSource(sources, options, compared.lock);
  if (against === undefined) return { diff: undefined };
  const { vendored } = compared;
  // What a pull would vendor now: the source at the version the lock says --contract-version
  // gave it, else with a version derived as the pull derives it.
  const loaded = await loadRegistrySource(sources, against, {
    ...options,
    lockedContractVersion: compared.lock.contractVersion,
  });
  const source = withDerivedVersion(loaded, vendored, {
    lock: compared.lock,
    out: options.out,
    onWarning: undefined,
  });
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
  // Drift is any difference from the file a pull would write: a classified change (titles and
  // extensions included), a new version, or formatting and order.
  if (normalizeEol(source.text) === normalizeEol(compared.registryText)) {
    return { diff: undefined, against };
  }
  const diff = diffRegistries(vendored, source.raw);
  let what = "formatting or order only";
  if (diff.changes.length > 0) what = `${diff.changes.length} change(s), ${diff.level}`;
  else if (diff.fromVersion !== diff.toVersion) {
    what = `version ${diff.fromVersion} -> ${diff.toVersion}, no contract changes`;
  }
  report({
    rule: "contract-drift",
    file: options.out,
    message: `${options.out} differs from ${against} (${what}). Run "typedintl contract pull --from ${against}".`,
  });
  return { diff: diff.changes.length > 0 ? diff : undefined, against };
}

/** Findings for the file `--keep-source` vendored next to the registry. */
async function checkKeptSource(
  sources: SourceProvider,
  lock: ContractLock,
  lockFile: string,
  report: (finding: ContractFinding) => void,
): Promise<void> {
  const file = lock.sourceFile;
  if (file === undefined) return;
  const text = await readOptional(sources, file, "Source");
  if (text === undefined) {
    report({
      rule: "contract-registry-missing",
      file,
      message: `${file} is missing. Run "typedintl contract pull".`,
    });
  } else if (textSha256(normalizeEol(text)) !== lock.sourceSha256) {
    report({
      rule: "contract-hash-mismatch",
      file,
      message: `${file} does not match the sourceSha256 in ${lockFile}: it was edited by hand. Run "typedintl contract pull".`,
    });
  }
}

/** Findings for the vendored file's hashes: every byte, then the contract hash. */
function checkHashes(
  vendored: { readonly text: string; readonly hash: string },
  files: { readonly lock: ContractLock; readonly lockFile: string; readonly out: string },
  report: (finding: ContractFinding) => void,
): void {
  const { lock, lockFile, out } = files;
  if (lock.fileSha256 === undefined) {
    report({
      rule: "contract-lock-mismatch",
      file: lockFile,
      message: `${lockFile} has no fileSha256 (typedintl 0.5 and earlier did not record it), so a hand edit of a title or an extension would pass. Run "typedintl contract pull --frozen" to record it.`,
    });
  } else if (textSha256(normalizeEol(vendored.text)) !== lock.fileSha256) {
    report({
      rule: "contract-hash-mismatch",
      file: out,
      message: `${out} does not match the fileSha256 in ${lockFile}: it was edited by hand (a title, an extension or any other byte) or pulled without the lock. Run "typedintl contract pull".`,
    });
    return;
  }
  if (vendored.hash !== lock.sha256) {
    report({
      rule: "contract-hash-mismatch",
      file: out,
      message: `${out} does not match the sha256 in ${lockFile}: it was edited by hand or pulled without the lock. Run "typedintl contract pull".`,
    });
  }
}

/**
 * `typedintl contract check`: CI drift check of a vendored registry. Reports a missing lock or
 * registry, an invalid registry, a registry (or kept source file) that differs from its hash in
 * the lock by any byte, a name and version that differ from the lock, generated files that are
 * missing, stale or edited, and a source from which a pull would vendor another file (with the
 * classified changes): `against`, or by default the lock's source when it is a local path that
 * exists (network sources and checkouts need an explicit `against`).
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
  checkHashes(
    { text: registryText, hash: registryHash(vendored) },
    { lock, lockFile, out },
    report,
  );
  await checkKeptSource(sources, lock, lockFile, report);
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
    { vendored, registryText, lock },
    { ...options, out },
    report,
  );
  return { findings, ...compared };
}
