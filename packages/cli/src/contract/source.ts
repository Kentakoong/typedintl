import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { toRegistryJson } from "@typedintl/core/errors";
import { loadRegistryFile } from "../codegen/generate.js";
import { resolveProjectFile } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";
import { importCodeListV3, isCodeListV3 } from "./import-registry.js";

/** Run a command without a shell; rejects with its error (stderr included) on failure. */
function run(
  file: string,
  args: readonly string[],
  options: { readonly timeout?: number; readonly env?: NodeJS.ProcessEnv } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...options, maxBuffer: 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error === null) resolve();
      else reject(new Error(`${error.message.trim()} ${stderr.trim()}`.trim(), { cause: error }));
    });
  });
}

/** Format of a registry source: canonical typedintl, code-list schema v3, or `auto` (detected). */
export type RegistrySourceFormat = "auto" | "typedintl" | "code-list-v3";

/** Source format, network limits and test seams for {@link loadRegistrySource}. */
export interface RegistrySourceOptions {
  /**
   * Format of the source. `code-list-v3` sources (a code-list `registry.public.json`) are converted to the
   * canonical registry as `import-registry --from code-list-v3` does; `auto` detects them by their
   * numeric `"version": 3`. @default "auto"
   */
  readonly sourceFormat?: RegistrySourceFormat | undefined;
  /** Receives the lossy mappings of a converted (code-list-v3) source. */
  readonly onWarning?: ((message: string) => void) | undefined;
  /** `fetch` implementation. @default globalThis.fetch */
  readonly fetch?: typeof fetch | undefined;
  /** Largest accepted registry, in bytes. @default 10 MB */
  readonly maxBytes?: number | undefined;
  /** Timeout of one HTTPS request or git command, in milliseconds. @default 30 s (git: 120 s) */
  readonly timeoutMs?: number | undefined;
}

/** A registry read from a path, an HTTPS URL or a git repository. */
export interface LoadedRegistrySource {
  /** The source as written (`--from`), recorded in the lock. */
  readonly spec: string;
  /** The parsed registry, not yet validated. */
  readonly raw: unknown;
  /**
   * The file content to vendor: JSON sources byte for byte, module registries as their canonical
   * projection; converted (code-list-v3) sources as their canonical projection.
   */
  readonly text: string;
  /** Format the source was read as; a `code-list-v3` source's `raw` and `text` are the conversion. */
  readonly format: "typedintl" | "code-list-v3";
}

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const GIT_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 5;
const REDIRECT_MIN = 300;
const REDIRECT_MAX = 399;
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u;
const GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u;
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
  /** Repository URL passed to `git clone`. */
  readonly repo: string;
  /** Branch or tag, when given. */
  readonly ref: string | undefined;
  /** File path inside the repository. */
  readonly file: string;
}

/**
 * Parse a `git+https://host/org/repo.git#path/to/registry.json` source (optionally
 * `#<ref>:<path>` for a branch or tag).
 *
 * @param spec - The source.
 * @returns Its repository, ref and file.
 * @throws When the URL is not `git+https`, has credentials, or the path escapes the repository.
 */
export function parseGitSource(spec: string): GitSource {
  const hash = spec.indexOf("#");
  const repo = spec.slice("git+".length, hash < 0 ? undefined : hash);
  let fragment = "";
  try {
    fragment = hash < 0 ? "" : decodeURIComponent(spec.slice(hash + 1));
  } catch {
    throw new Error(`"${spec}" has a malformed %-escape in its #<path>.`);
  }
  const url = URL.canParse(repo) ? new URL(repo) : undefined;
  if (url?.protocol !== "https:") {
    throw new Error(`"${spec}" must be git+https://<host>/<repo>#<path> (only https is allowed).`);
  }
  assertNoCredentials(url, spec);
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
    throw new Error(`"${spec}": "${ref}" is not a branch or tag name.`);
  }
  return { repo: url.href, ref, file };
}

async function git(args: readonly string[], options: RegistrySourceOptions): Promise<void> {
  await run("git", ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", ...args], {
    timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

async function assertGitAvailable(): Promise<void> {
  try {
    await run("git", ["--version"]);
  } catch (error) {
    throw new Error(
      "git+https sources need git on the PATH. Install git, or pull from an https URL or a path.",
      { cause: error },
    );
  }
}

/** Shallow, sparse clone of one file into a temp directory; returns its content. */
async function fetchGit(spec: string, options: RegistrySourceOptions): Promise<string> {
  const source = parseGitSource(spec);
  await assertGitAvailable();
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-contract-"));
  try {
    const branch = source.ref === undefined ? [] : ["--branch", source.ref];
    await git(
      [
        "clone",
        "--quiet",
        "--depth",
        "1",
        "--filter=blob:none",
        "--sparse",
        "--no-checkout",
        ...branch,
        "--",
        source.repo,
        dir,
      ],
      options,
    );
    await git(["-C", dir, "sparse-checkout", "set", "--no-cone", `/${source.file}`], options);
    await git(["-C", dir, "checkout", "--quiet"], options);
    const file = path.join(dir, source.file);
    const [realDir, realFile] = await Promise.all([realpath(dir), realpath(file)]);
    if (!realFile.startsWith(`${realDir}${path.sep}`)) {
      throw new Error(`"${spec}": ${source.file} resolves outside the repository.`);
    }
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    if ((await stat(realFile)).size > maxBytes) {
      throw new Error(`Registry "${spec}" is larger than ${maxBytes} bytes.`);
    }
    return await readFile(realFile, "utf8");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read "${spec}": ${reason}`, { cause: error });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Convert a code-list v3 source (explicit, or detected with `auto`) to the canonical registry. */
function convertSource(
  loaded: Omit<LoadedRegistrySource, "format">,
  options: RegistrySourceOptions,
): LoadedRegistrySource {
  const format = options.sourceFormat ?? "auto";
  if (format === "typedintl" || (format === "auto" && !isCodeListV3(loaded.raw))) {
    return { ...loaded, format: "typedintl" };
  }
  let result: ReturnType<typeof importCodeListV3>;
  try {
    result = importCodeListV3(loaded.raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Registry "${loaded.spec}" is not a code-list-v3 registry: ${reason}`, {
      cause: error,
    });
  }
  for (const warning of result.warnings) options.onWarning?.(`${loaded.spec}: ${warning}`);
  return {
    spec: loaded.spec,
    raw: result.registry,
    text: `${JSON.stringify(result.registry, null, 2)}\n`,
    format: "code-list-v3",
  };
}

async function readSource(
  sources: SourceProvider,
  spec: string,
  options: RegistrySourceOptions,
): Promise<Omit<LoadedRegistrySource, "format">> {
  if (spec.startsWith("https://")) {
    const text = await fetchHttps(spec, options);
    return { spec, text, raw: parseJson(text, spec) };
  }
  if (spec.startsWith("git+")) {
    const text = await fetchGit(spec, options);
    return { spec, text, raw: parseJson(text, spec) };
  }
  if (isUrlSpec(spec)) {
    throw new Error(`Unsupported source "${spec}". Use a path, an https:// URL or git+https://.`);
  }
  const file = spec.replaceAll(BACKSLASH_RE, "/");
  if (file.endsWith(".json")) {
    const text = await sources.readFile(await resolveProjectFile(sources, file, "Registry"));
    return { spec: file, text, raw: parseJson(text, file) };
  }
  const raw = await loadRegistryFile(sources, file);
  return { spec: file, raw, text: `${JSON.stringify(toRegistryJson(raw), null, 2)}\n` };
}

/**
 * Read a registry from a project path (`.json` copied as is, or a module registry), an `https://`
 * URL (redirects only to https, size limit, timeout) or `git+https://host/repo.git#[ref:]path`
 * (a shallow sparse clone; needs git). Paths must resolve inside the workspace root unless
 * `--allow-outside-root` is set. A code-list schema v3 registry (`sourceFormat: "code-list-v3"`, or
 * detected with the default `"auto"`) is converted to the canonical registry first.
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
