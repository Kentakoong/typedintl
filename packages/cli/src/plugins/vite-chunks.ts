import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Environment, Plugin } from "vite";
import { escapeControls } from "../terminal-text.js";
import {
  ABSOLUTE_BASE_RE,
  type BuiltChunk,
  CHUNKS_SPECIFIER,
  type ClientBuild,
  collectNamespaceChunks,
  type CollectOptions,
  isClientBuild,
  type NamespaceChunks,
  type WordsEntry,
} from "./namespace-chunks.js";
import { missingFiles, missingFilesMessage } from "./vite-output-check.js";
import { assetsBase } from "./vite-workers.js";

export type { WordsEntry } from "./namespace-chunks.js";

/** What the chunk-map plugin reads of the main plugin. */
export interface ChunksHost {
  readonly options: { readonly clientOutDir?: string | undefined };
  /** Which modules are namespace modules, once the namespaces are known. */
  readonly namespaces: () => Promise<Pick<CollectOptions, "catalogOf" | "usedBy" | "bundledIn">>;
  /** The words files of the client build being written, by namespace (see vite-word-files.ts). */
  readonly words: (context: {
    readonly environment: Environment;
    getModuleInfo(id: string): unknown;
  }) => Readonly<Record<string, WordsEntry>>;
}

const CHUNKS_SPECIFIER_RE = /^@typedintl\/core\/namespace\/chunks$/u;
const CHUNKS_ID = "\0typedintl:namespace-chunks";
const CHUNKS_ID_RE = /^\0typedintl:namespace-chunks$/u;
const EMPTY_CHUNKS: NamespaceChunks = { base: "/", files: [], locales: {} };

/**
 * What the client builds of this process hand over, by absolute output directory (the same build
 * also writes it to a file, for a server build in another process). Module state, not plugin
 * state: a builder that does not share plugins between environments creates the plugin once per
 * environment. A client build clears its entry when it starts.
 */
const builtClients = new Map<string, ClientBuild>();

/**
 * The client build each server build read, by its environment: what the end of that build checks
 * against the client's output folder (see vite-output-check.ts). `source` is the file it was read
 * from, or `undefined` for this process's own client build.
 */
const readBy = new WeakMap<
  Environment,
  { readonly dir: string; readonly built: ClientBuild; readonly source: string | undefined }
>();

/**
 * The file a client build's hand-over is written to: in Vite's cache folder, by the client's
 * output directory. Never in that directory: a deploy that uploads it would serve the file.
 *
 * @param cacheDir - Vite's `cacheDir` (`node_modules/.vite`).
 * @param dir - The client build's absolute output directory.
 * @returns The file's path.
 */
export function clientBuildFile(cacheDir: string, dir: string): string {
  const name = createHash("sha256").update(dir).digest("hex").slice(0, 16);
  return path.join(cacheDir, "typedintl", `client-${name}.json`);
}

/** Vite's cache folder, the same for every environment of a config. */
export const cacheDirOf = (environment: Environment): string =>
  environment.getTopLevelConfig().cacheDir;

const isBuiltChunk = (file: object): file is BuiltChunk =>
  "type" in file && file.type === "chunk" && "moduleIds" in file;

/**
 * The chunk map with each file's URL where `experimental.renderBuiltUrl` names one (a full or
 * root-relative URL). Where it decides at run time (`{ runtime }`, `{ relative: true }`, a relative
 * URL), the map's `base` is the page's (`""`): a page hints the files under the URL its own code
 * chunks were rendered at (see `namespacePreloadLinks`). A relative `base` stays as it is, for
 * the same reason.
 */
function withBuiltUrls(chunks: NamespaceChunks, config: Environment["config"]): NamespaceChunks {
  const render = config.experimental.renderBuiltUrl;
  if (render === undefined) return chunks;
  let unknown = false;
  const files = chunks.files.map((file) => {
    let url: unknown;
    try {
      url = render(file, { hostId: "", hostType: "html", type: "asset", ssr: false });
    } catch {
      // A hook that needs more than a build-time call can give: decided at run time.
      unknown = true;
      return file;
    }
    if (typeof url === "string" && ABSOLUTE_BASE_RE.test(url)) return url;
    if (url !== undefined) unknown = true;
    return file;
  });
  return { ...chunks, files, base: unknown ? "" : chunks.base };
}

/**
 * What a server build reads of the client build in `dir`: this process's, else the file it wrote.
 *
 * @param environment - The server build's environment.
 * @param dir - The client build's absolute output directory.
 * @returns The hand-over, or `undefined` when there is no client build of `dir`.
 */
export async function readClientBuild(
  environment: Environment,
  dir: string,
): Promise<ClientBuild | undefined> {
  const own = builtClients.get(dir);
  if (own !== undefined) {
    readBy.set(environment, { dir, built: own, source: undefined });
    return own;
  }
  const source = clientBuildFile(cacheDirOf(environment), dir);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(source, "utf8"));
  } catch {
    return undefined;
  }
  if (!isClientBuild(parsed)) return undefined;
  readBy.set(environment, { dir, built: parsed, source });
  return parsed;
}

/** A build's absolute output directory. */
const outDirOf = (environment: Environment): string =>
  path.resolve(environment.config.root, environment.config.build.outDir);

/** The client build's output directory, which a server build names its hand-over by. */
export function clientOutDir(
  state: { readonly options: { readonly clientOutDir?: string | undefined } },
  environment: Environment,
): string {
  const top = environment.getTopLevelConfig();
  const dir =
    state.options.clientOutDir ?? top.environments["client"]?.build.outDir ?? top.build.outDir;
  return path.resolve(top.root, dir);
}

/** The server build's `@typedintl/core/namespace/chunks`: the map, and the helper bound to it. */
const chunksModule = (chunks: NamespaceChunks): string =>
  [
    'import { namespacePreloadLinks as links } from "@typedintl/core/namespace";',
    `export const namespaceChunks = ${JSON.stringify(chunks)};`,
    "export const namespacePreloadLinks = (namespaces, options) =>",
    "  links(namespaceChunks, namespaces, options);",
  ].join("\n");

/** Fails a server build when a file of the client build it read is not in the client's output. */
async function checkClientOutput(context: {
  readonly environment: Environment;
  error(message: string): never;
}): Promise<void> {
  const read = readBy.get(context.environment);
  if (read === undefined) return;
  const missing = await missingFiles(
    read.dir,
    read.built,
    assetsBase(context.environment.config.base),
  );
  if (missing.length === 0) return;
  const message = missingFilesMessage(missing, {
    dir: path.relative(context.environment.config.root, read.dir) || ".",
    source: read.source,
  });
  // Terminal-safe line by line: the names come from files on disk.
  context.error(
    message
      .split("\n")
      .map((line) => escapeControls(line))
      .join("\n"),
  );
}

/**
 * Hands the server build the client build's namespace chunks: the client environment records
 * which files hold each namespace's words per locale (and which namespaces each code chunk
 * uses), writes that into Vite's cache folder, and server environments resolve
 * `@typedintl/core/namespace/chunks` to it with the helper that reads it. The client's own copy
 * of the module stays the empty stub.
 */
export function chunksPlugin(state: ChunksHost): Plugin {
  return {
    name: "typedintl:namespace-chunks",
    enforce: "pre",
    apply: "build",

    buildStart() {
      if (this.environment.config.consumer !== "client") {
        readBy.delete(this.environment);
        return;
      }
      builtClients.delete(outDirOf(this.environment));
    },

    resolveId: {
      filter: { id: CHUNKS_SPECIFIER_RE },
      handler(source) {
        if (source !== CHUNKS_SPECIFIER) return null;
        return this.environment.config.consumer === "client" ? null : CHUNKS_ID;
      },
    },

    load: {
      filter: { id: CHUNKS_ID_RE },
      async handler(id) {
        if (id !== CHUNKS_ID) return null;
        const dir = clientOutDir(state, this.environment);
        // `vite build --watch`: a client build that changes its map rebuilds the server.
        this.addWatchFile(clientBuildFile(cacheDirOf(this.environment), dir));
        const chunks = (await readClientBuild(this.environment, dir))?.chunks;
        if (chunks === undefined) {
          this.warn(
            `[typedintl] ${CHUNKS_SPECIFIER} is empty: no namespace chunks of a client build in ` +
              `${escapeControls(dir)}. Build the client first (an app build of both ` +
              "environments does), or name its output directory with the `clientOutDir` option.",
          );
        }
        return chunksModule(chunks ?? EMPTY_CHUNKS);
      },
    },

    async generateBundle(_options, bundle) {
      if (this.environment.config.consumer !== "client") return;
      const { catalogOf, usedBy, bundledIn } = await state.namespaces();
      const words = state.words(this);
      const chunks = collectNamespaceChunks(
        Object.values(bundle).filter((file) => isBuiltChunk(file)),
        {
          base: this.environment.config.base,
          catalogOf,
          usedBy,
          moduleInfo: (moduleId) => this.getModuleInfo(moduleId),
          words,
          bundledIn,
        },
      );
      builtClients.set(outDirOf(this.environment), {
        chunks: withBuiltUrls(chunks, this.environment.config),
        words,
      });
    },

    // A client build: its hand-over, written beside no served file (see `clientBuildFile`), for a
    // server build of another process. A server build that read one: every file it reads or
    // hints is in the client's output folder, or the build fails naming each missing one.
    async writeBundle() {
      if (this.environment.config.consumer !== "client") {
        await checkClientOutput(this);
        return;
      }
      const dir = outDirOf(this.environment);
      const built = builtClients.get(dir);
      if (built === undefined) return;
      const file = clientBuildFile(cacheDirOf(this.environment), dir);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(built));
    },
  };
}
