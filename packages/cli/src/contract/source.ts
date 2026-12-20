import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { toRegistryJson } from "@typedintl/core/errors";
import { isObj } from "@typedintl/shared";
import { loadRegistryFile } from "../codegen/generate.js";
import { outsideRoot, resolveProjectFile } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";
import { importCodeListV3, isCodeListV3 } from "./import-registry.js";

interface RunOptions {
  readonly timeout?: number | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** Largest stdout accepted. @default 1 MB */
  readonly maxBuffer?: number | undefined;
}

/** Run a command without a shell; resolves with its stdout, rejects with stderr on failure. */
function run(file: string, args: readonly string[], options: RunOptions = {}): Promise<string> {
  const { maxBuffer = 1024 * 1024, ...rest } = options;
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...rest, maxBuffer }, (error, stdout, stderr) => {
      if (error === null) resolve(stdout);
      else reject(new Error(`${error.message.trim()} ${stderr.trim()}`.trim(), { cause: error }));
    });
  });
}

/** Format of a registry source: canonical typedintl, code-list v3, or `auto` (detected). */
export type RegistrySourceFormat = "auto" | "typedintl" | "code-list-v3";

/** Source format, network limits and test seams for {@link loadRegistrySource}. */
export interface RegistrySourceOptions {
  /**
   * Format of the source. `code-list-v3` sources (a schema v3 registry with a list of codes) are
   * converted to the canonical registry as `import-registry --from code-list-v3` does; `auto`
   * detects them by their numeric `"version": 3`. @default "auto"
   */
  readonly sourceFormat?: RegistrySourceFormat | undefined;
  /** Receives the lossy mappings of a converted (code-list-v3) source. */
  readonly onWarning?: ((message: string) => void) | undefined;
  /**
   * Contract version of a converted code-list source (`--contract-version`): the code-list
   * `version` is its schema version, so without `contractVersion` in the source the converted
   * registry has none of its own (see {@link LoadedRegistrySource.versioned}).
   */
  readonly contractVersion?: string | undefined;
  /**
   * The contract version a lock recorded for a converted code-list source (its
   * `contractVersion`, given with `--contract-version` before), used when
   * {@link contractVersion} is not given. Like the flag, it wins over the source's own
   * `contractVersion`; a typedintl source ignores it. Precedence: `contractVersion` > this > the
   * source's own > none (a derived version).
   */
  readonly lockedContractVersion?: string | undefined;
  /** `fetch` implementation. @default globalThis.fetch */
  readonly fetch?: typeof fetch | undefined;
  /** Largest accepted registry, in bytes. @default 10 MB */
  readonly maxBytes?: number | undefined;
  /** Timeout of one HTTPS request or git command, in milliseconds. @default 30 s (git: 120 s) */
  readonly timeoutMs?: number | undefined;
}

/** A registry read from a path, an HTTPS URL or a git repository. */
export interface LoadedRegistrySource {
  /**
   * The source to record in the lock: as written (`--from`), except a local checkout with an
   * https-reachable `origin`, recorded as that remote (`git+https://...#<ref>:<path>`).
   */
  readonly spec: string;
  /** The parsed registry, not yet validated. */
  readonly raw: unknown;
  /**
   * The file content to vendor: JSON sources byte for byte, module registries as their canonical
   * projection; converted (code-list-v3) sources as their canonical projection.
   */
  readonly text: string;
  /** Format the source was read as; for `code-list-v3`, `raw` and `text` are the conversion. */
  readonly format: "typedintl" | "code-list-v3";
  /** The commit a git source resolved to (its ref, or the default branch). */
  readonly commit?: string | undefined;
  /** The source file as read, before any conversion; absent for a registry module. */
  readonly sourceText?: string | undefined;
  /**
   * `false` for a converted code list with no contract version of its own (no `contractVersion`
   * and no {@link RegistrySourceOptions.contractVersion}): its `version` is a placeholder.
   */
  readonly versioned: boolean;
  /**
   * The version a converted code list was given by {@link RegistrySourceOptions.contractVersion}
   * or {@link RegistrySourceOptions.lockedContractVersion}, when one was applied; `undefined`
   * when its version is its own `contractVersion`, or a placeholder.
   */
  readonly givenVersion?: string | undefined;
}

/** What {@link readSource} reads, before any conversion. */
type ReadSource = Omit<LoadedRegistrySource, "format" | "versioned" | "givenVersion">;

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const GIT_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 5;
const REDIRECT_MIN = 300;
const REDIRECT_MAX = 399;
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u;
const GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u;
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const BACKSLASH_RE = /\\/gu;

/** `true` when `spec` is a URL (`https://`, `git+https://`, ...) rather than a path. */
export const isUrlSpec = (spec: string): boolean => SCHEME_RE.test(spec);

const JSON_POSITION_RE = /\bposition (\d+)/u;

/**
 * Parse a registry. The error gives the position only: the engine's message quotes the text it
 * read, and a fetched body (an HTML error page, a proxy's reply) must not reach logs.
 */
function parseJson(text: string, spec: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    const position = JSON_POSITION_RE.exec(reason)?.[1];
    const at = position === undefined ? "" : ` (at position ${position})`;
    // oxlint-disable-next-line eslint/preserve-caught-error -- The cause quotes the body.
    throw new Error(`Registry "${spec}" is not valid JSON${at}.`);
  }
}

/** Query parameters that carry a secret (`?token=`, `?access_token=`, `?X-Amz-Signature=`). */
const SECRET_PARAM_RE = /token|secret|password|passwd|pwd|auth|key|sig|credential|session/iu;

/**
 * Refuse a URL with credentials, which would be written to the lock file: a user or password, or
 * (`query`, for the source as written) a query parameter named like a secret.
 */
function assertNoCredentials(url: URL, spec: string, query = true): void {
  const secret = query
    ? [...url.searchParams.keys()].find((name) => SECRET_PARAM_RE.test(name))
    : undefined;
  if (url.username.length > 0 || url.password.length > 0 || secret !== undefined) {
    const where = secret === undefined ? "" : ` (the query parameter "${secret}")`;
    throw new Error(
      `"${spec}" contains credentials${where}. They would be written to the lock file; use a git credential helper or a token-free URL.`,
    );
  }
}

async function readLimited(response: Response, maxBytes: number, spec: string): Promise<string> {
  const length = Number(response.headers.get("content-length") ?? "0");
  const tooLarge = (): Error => new Error(`Registry "${spec}" is larger than ${maxBytes} bytes.`);
  if (length > maxBytes) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body !== null) {
    for await (const chunk of response.body) {
      total += chunk.byteLength;
      if (total > maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

/** GET an HTTPS URL: redirects are followed only to HTTPS, the body is size-limited. */
async function fetchHttps(spec: string, options: RegistrySourceOptions): Promise<string> {
  const fetchFn = options.fetch ?? globalThis.fetch;
  let url = new URL(spec);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== "https:") {
      throw new Error(
        `Refusing to fetch "${url.href}" from "${spec}": only https URLs are allowed.`,
      );
    }
    // The lock records `spec`, not a redirect target: a signed redirect URL may carry a query.
    assertNoCredentials(url, spec, hop === 0);
    // oxlint-disable-next-line no-await-in-loop -- Redirects are followed one hop at a time.
    const response = await fetchFn(url, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    const location = response.headers.get("location");
    if (response.status >= REDIRECT_MIN && response.status <= REDIRECT_MAX && location !== null) {
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new Error(`Cannot fetch "${spec}": HTTP ${response.status}.`);
    return readLimited(response, options.maxBytes ?? DEFAULT_MAX_BYTES, spec);
  }
  throw new Error(`Cannot fetch "${spec}": more than ${MAX_REDIRECTS} redirects.`);
}

/** A `git+https://host/repo.git#[ref:]path/in/repo.json` source. */
export interface GitSource {
  /** Repository URL passed to `git clone` (a local checkout: its path, as written). */
  readonly repo: string;
  /** Branch, tag or commit SHA, when given. */
  readonly ref: string | undefined;
  /** File path inside the repository. */
  readonly file: string;
}

/** `true` for a full commit SHA (40 hex digits, or 64 in a SHA-256 repository). */
const isCommitSha = (ref: string): boolean => COMMIT_RE.test(ref);

/**
 * Parse a `git+https://host/org/repo.git#path/to/registry.json` source (optionally
 * `#<ref>:<path>` for a branch, a tag or a full commit SHA).
 *
 * @param spec - The source.
 * @returns Its repository, ref and file.
 * @throws When the URL is not `git+https`, has credentials, or the path escapes the repository.
 */
export function parseGitSource(spec: string): GitSource {
  const hash = spec.indexOf("#");
  const repo = spec.slice("git+".length, hash < 0 ? undefined : hash);
  const url = URL.canParse(repo) ? new URL(repo) : undefined;
  if (url?.protocol !== "https:") {
    throw new Error(`"${spec}" must be git+https://<host>/<repo>#<path> (only https is allowed).`);
  }
  assertNoCredentials(url, spec);
  return { repo: url.href, ...parseFragment(spec, hash) };
}

/** The `[ref:]path` after the `#` of a git source. */
function parseFragment(spec: string, hash: number): Omit<GitSource, "repo"> {
  let fragment = "";
  try {
    fragment = hash < 0 ? "" : decodeURIComponent(spec.slice(hash + 1));
  } catch {
    throw new Error(`"${spec}" has a malformed %-escape in its #<path>.`);
  }
  const colon = fragment.indexOf(":");
  const ref = colon < 0 ? undefined : fragment.slice(0, colon);
  const file = (colon < 0 ? fragment : fragment.slice(colon + 1)).replaceAll(BACKSLASH_RE, "/");
  const segments = file.split("/");
  if (
    file.length === 0 ||
    file.startsWith("/") ||
    file.includes("\0") ||
    segments.some((segment) => segment === ".." || segment === "." || segment.length === 0)
  ) {
    throw new Error(`"${spec}" needs a file path inside the repository after "#".`);
  }
  if (ref !== undefined && !GIT_REF_RE.test(ref)) {
    throw new Error(`"${spec}": "${ref}" is not a branch, tag or commit.`);
  }
  return { ref, file };
}

/**
 * Variables that point git at another repository, work tree, index or object store: inherited
 * from a hook or a script, they would make git read something other than the source.
 */
const REPOSITORY_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
] as const;

/** The environment git runs in: no prompts, and none of {@link REPOSITORY_VARIABLES}. */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const name of REPOSITORY_VARIABLES) delete env[name];
  return env;
}

/**
 * Run git with https as the only transport, no prompts, and no repository-configured fsmonitor
 * (a local checkout's config must not run commands).
 */
function git(
  args: readonly string[],
  options: RegistrySourceOptions & { readonly maxBuffer?: number | undefined },
): Promise<string> {
  return run(
    "git",
    [
      "-c",
      "protocol.allow=never",
      "-c",
      "protocol.https.allow=always",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    {
      timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
      env: gitEnv(),
      maxBuffer: options.maxBuffer,
    },
  );
}

async function assertGitAvailable(): Promise<void> {
  try {
    await run("git", ["--version"]);
  } catch (error) {
    throw new Error(
      "git sources need git on the PATH. Install git, or pull from an https URL or a path.",
      { cause: error },
    );
  }
}

/** A committed file and the commit it was read from. */
interface CommittedFile {
  readonly text: string;
  readonly commit: string;
}

/**
 * Read `file` (from the repository root) as committed at `rev`: never the working tree. Refuses a
 * symlink, a directory and a file over the size limit.
 */
async function readCommitted(
  dir: string,
  rev: string,
  file: string,
  options: RegistrySourceOptions,
): Promise<CommittedFile> {
  let commit: string;
  try {
    commit = (
      await git(["-C", dir, "rev-parse", "--verify", "--quiet", `${rev}^{commit}`], options)
    ).trim();
  } catch (error) {
    throw new Error(`"${rev}" is not a branch, tag or commit of the repository.`, { cause: error });
  }
  const entry = await git(["-C", dir, "ls-tree", "--full-tree", "-z", commit, "--", file], options);
  const [mode = "", type = "", object = ""] = (entry.split("\t", 1)[0] ?? "").split(" ");
  if (entry.length === 0) throw new Error(`${file} is not in commit ${commit}.`);
  if (mode === "120000") throw new Error(`${file} is a symlink in commit ${commit}.`);
  if (type !== "blob") throw new Error(`${file} is not a file in commit ${commit}.`);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  let text: string;
  try {
    text = await git(["-C", dir, "cat-file", "blob", object], { ...options, maxBuffer: maxBytes });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    if (reason.includes("maxBuffer")) {
      throw new Error(`It is larger than ${maxBytes} bytes.`, { cause: error });
    }
    throw error;
  }
  return { text, commit };
}

/**
 * Shallow clone without blobs into a temp directory (then fetch a pinned commit), and read the
 * one file from it; its blob is the only one fetched.
 */
async function fetchGit(spec: string, options: RegistrySourceOptions): Promise<CommittedFile> {
  const source = parseGitSource(spec);
  await assertGitAvailable();
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-contract-"));
  try {
    const pinned = source.ref !== undefined && isCommitSha(source.ref);
    const branch = source.ref === undefined || pinned ? [] : ["--branch", source.ref];
    await git(
      [
        "clone",
        "--quiet",
        "--depth",
        "1",
        "--filter=blob:none",
        "--no-checkout",
        ...branch,
        "--",
        source.repo,
        dir,
      ],
      options,
    );
    if (pinned)
      await git(["-C", dir, "fetch", "--quiet", "--depth", "1", "origin", source.ref], options);
    return await readCommitted(dir, pinned ? source.ref : "HEAD", source.file, options);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read "${spec}": ${reason}`, { cause: error });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * `true` for a local checkout source, `<repo path>#[ref:]path` (`../api#main:errors.json`): the
 * part before the `#` is a directory with a `.git` (a directory, or a file in a worktree). Any
 * other path with a `#` is a file path.
 */
async function isLocalGitSpec(sources: SourceProvider, spec: string): Promise<boolean> {
  const hash = spec.indexOf("#");
  if (hash <= 0 || isUrlSpec(spec) || sources.root === undefined) return false;
  const repo = path.resolve(sources.root, spec.slice(0, hash));
  try {
    if (!(await stat(repo)).isDirectory()) return false;
    await stat(path.join(repo, ".git"));
    return true;
  } catch {
    return false;
  }
}

/** `path` with the characters a `#[ref:]path` fragment decodes escaped. */
const escapeFragment = (file: string): string => file.replaceAll("%", "%25").replaceAll("#", "%23");

const SCP_RE = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/u;

/**
 * `origin` of a checkout as an https URL without credentials: an https URL as is, an ssh one
 * (`git@host:org/repo.git`, `ssh://git@host/org/repo.git`) on the same host and path. `undefined`
 * when there is none, or it is another transport.
 */
async function httpsOrigin(
  dir: string,
  options: RegistrySourceOptions,
): Promise<string | undefined> {
  let origin: string;
  try {
    origin = (await git(["-C", dir, "remote", "get-url", "origin"], options)).trim();
  } catch {
    return undefined;
  }
  const scp = SCP_RE.exec(origin);
  const candidate = scp === null ? origin : `https://${scp[1] ?? ""}/${scp[2] ?? ""}`;
  if (!URL.canParse(candidate)) return undefined;
  const url = new URL(candidate);
  if (url.protocol !== "https:" && url.protocol !== "ssh:") return undefined;
  // An https port is the remote's own; an ssh one is not the port of its https side.
  const host = url.protocol === "https:" ? url.host : url.hostname;
  const https = new URL(`https://${host}${url.pathname}`);
  return https.pathname.length > 1 ? https.href : undefined;
}

/**
 * A file committed in a local checkout (`<repo path>#[ref:]path`), read with git from the commit
 * the ref resolves to (default `HEAD`), never from the working tree. Like a registry module, the
 * checkout must be inside the workspace root unless `--allow-outside-root` is set. Recorded as its
 * `origin` at the resolved commit (`git+https://...#<commit>:path`) when that is reachable over
 * https, so the lock names no path of this machine, and a local branch (or a local branch ahead
 * of origin's) is never locked under a name the remote does not have.
 */
async function readLocalGit(
  sources: SourceProvider,
  spec: string,
  options: RegistrySourceOptions,
): Promise<ReadSource> {
  const hash = spec.indexOf("#");
  const repo = spec.slice(0, hash).replaceAll(BACKSLASH_RE, "/");
  const { ref, file } = parseFragment(spec, hash);
  if (sources.root === undefined) {
    throw new Error(`"${spec}": a local repository source needs a project on disk.`);
  }
  const boundary = await outsideRoot(sources, repo);
  if (boundary !== undefined) {
    throw new Error(
      `Checkout "${repo}" is outside the ${boundary.kind} root ${boundary.dir}. The CLI reads a ` +
        `local checkout source only from inside the ${boundary.kind}: pass --allow-outside-root ` +
        "if you trust it.",
    );
  }
  const dir = path.resolve(sources.root, repo);
  await assertGitAvailable();
  let top: string;
  try {
    top = (await git(["-C", dir, "rev-parse", "--show-toplevel"], options)).trim();
  } catch (error) {
    throw new Error(`"${spec}": ${repo} is not a git repository.`, { cause: error });
  }
  const [realTop, realDir] = await Promise.all([realpath(top), realpath(dir)]);
  if (realTop !== realDir) {
    throw new Error(`"${spec}": ${repo} is inside the repository ${top}; name its top directory.`);
  }
  let committed: CommittedFile;
  try {
    committed = await readCommitted(dir, ref ?? "HEAD", file, options);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read "${spec}": ${reason}`, { cause: error });
  }
  const origin = await httpsOrigin(dir, options);
  const recorded =
    origin === undefined
      ? `${repo}#${spec.slice(hash + 1)}`
      : `git+${origin}#${committed.commit}:${escapeFragment(file)}`;
  return {
    spec: recorded,
    text: committed.text,
    raw: parseJson(committed.text, spec),
    commit: committed.commit,
    sourceText: committed.text,
  };
}

/** What a registry file looks like, for a JSON file that is neither kind. */
const NOT_A_REGISTRY =
  'expected a typedintl registry ({ "name", "version", "domains", "codes": { "<code>": { ... } } }) or a code-list v3 registry ({ "version": 3, "codes": [{ "code": "<code>", ... }] }). A registry that exists only as code must export it as JSON first.';

/** Convert a code-list v3 source (explicit, or detected with `auto`) to the canonical registry. */
function convertSource(loaded: ReadSource, options: RegistrySourceOptions): LoadedRegistrySource {
  const format = options.sourceFormat ?? "auto";
  if (format === "typedintl" || (format === "auto" && !isCodeListV3(loaded.raw))) {
    if (!isObj(loaded.raw) || !Object.hasOwn(loaded.raw, "codes")) {
      throw new Error(`${loaded.spec} is not an error registry: ${NOT_A_REGISTRY}`);
    }
    if (options.contractVersion !== undefined) {
      throw new Error(
        `--contract-version applies to a converted code-list source; ${loaded.spec} is a typedintl registry, which carries its own version.`,
      );
    }
    return { ...loaded, format: "typedintl", versioned: true };
  }
  let result: ReturnType<typeof importCodeListV3>;
  let givenVersion: string | undefined;
  try {
    givenVersion = options.contractVersion ?? options.lockedContractVersion;
    result = importCodeListV3(loaded.raw, { version: givenVersion });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Registry "${loaded.spec}" is not a code-list-v3 registry: ${reason}`, {
      cause: error,
    });
  }
  for (const warning of result.warnings) options.onWarning?.(`${loaded.spec}: ${warning}`);
  return {
    ...loaded,
    raw: result.registry,
    text: `${JSON.stringify(result.registry, null, 2)}\n`,
    format: "code-list-v3",
    versioned: result.versioned,
    ...(givenVersion === undefined ? {} : { givenVersion }),
  };
}

async function readSource(
  sources: SourceProvider,
  spec: string,
  options: RegistrySourceOptions,
): Promise<ReadSource> {
  if (spec.startsWith("https://")) {
    const text = await fetchHttps(spec, options);
    return { spec, text, raw: parseJson(text, spec), sourceText: text };
  }
  if (spec.startsWith("git+")) {
    const { text, commit } = await fetchGit(spec, options);
    return { spec, text, raw: parseJson(text, spec), commit, sourceText: text };
  }
  if (isUrlSpec(spec)) {
    throw new Error(`Unsupported source "${spec}". Use a path, an https:// URL or git+https://.`);
  }
  if (await isLocalGitSpec(sources, spec)) return readLocalGit(sources, spec, options);
  const file = spec.replaceAll(BACKSLASH_RE, "/");
  if (file.endsWith(".json")) {
    const text = await sources.readFile(await resolveProjectFile(sources, file, "Registry"));
    return { spec: file, text, raw: parseJson(text, file), sourceText: text };
  }
  const raw = await loadRegistryFile(sources, file);
  return { spec: file, raw, text: `${JSON.stringify(toRegistryJson(raw), null, 2)}\n` };
}

/**
 * Read a registry from a project path (`.json` copied as is, or a module registry), an `https://`
 * URL (redirects only to https, size limit, timeout), `git+https://host/repo.git#[ref:]path` (a
 * shallow clone without blobs; the ref is a branch, a tag or a full commit SHA; needs git) or a
 * local checkout, `<repo path>#[ref:]path` (the committed file, never the working tree). Paths
 * must resolve inside the workspace root unless `--allow-outside-root` is set. A code-list v3
 * registry (`sourceFormat: "code-list-v3"`, or detected with the default `"auto"`) is converted
 * to the canonical registry first.
 *
 * @param sources - Project file access.
 * @param spec - Path or URL.
 * @param options - Source format, network limits and a `fetch` seam.
 * @returns The parsed registry, the text to vendor and the format it was read as.
 * @throws On unsupported URLs, network or git failures, oversized or invalid JSON, or a
 * `code-list-v3` source that is not one.
 */
export async function loadRegistrySource(
  sources: SourceProvider,
  spec: string,
  options: RegistrySourceOptions = {},
): Promise<LoadedRegistrySource> {
  return convertSource(await readSource(sources, spec, options), options);
}
