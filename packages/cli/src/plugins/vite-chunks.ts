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

export type { WordsEntry } from "./namespace-chunks.js";

/** What the chunk-map plugin reads of the main plugin. */
export interface ChunksHost {
  readonly options: { readonly clientOutDir?: string | undefined };
  /** Which modules are namespace modules, once the namespaces are known. */
  readonly namespaces: () => Promise<Pick<CollectOptions, "catalogOf" | "usedBy">>;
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

/** Why a client build's URLs cannot be named ahead of time, if they cannot. */
function unhintable(config: Environment["config"]): string | undefined {
  if (config.experimental.renderBuiltUrl !== undefined) {
    return "`experimental.renderBuiltUrl` decides the chunk URLs";
  }
  return ABSOLUTE_BASE_RE.test(config.base)
    ? undefined
    : `\`base\` is relative (${JSON.stringify(config.base)}), so a chunk URL depends on the page's path`;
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
  const built = builtClients.get(dir);
  if (built !== undefined) return built;
  try {
    const parsed: unknown = JSON.parse(
      await readFile(clientBuildFile(cacheDirOf(environment), dir), "utf8"),
    );
    return isClientBuild(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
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
      if (this.environment.config.consumer !== "client") return;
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
      const reason = unhintable(this.environment.config);
      const { catalogOf, usedBy } = await state.namespaces();
      const words = state.words(this);
      let chunks = collectNamespaceChunks(
        Object.values(bundle).filter((file) => isBuiltChunk(file)),
        {
          base: this.environment.config.base,
          catalogOf,
          usedBy,
          moduleInfo: (moduleId) => this.getModuleInfo(moduleId),
          words,
        },
      );
      if (reason !== undefined) {
        // A wrong URL costs a request and hints nothing: no hints, and say why when there were some.
        if (chunks.files.length > 0) {
          this.warn(`[typedintl] No namespace preload hints: ${escapeControls(reason)}.`);
        }
        chunks = EMPTY_CHUNKS;
      }
      builtClients.set(outDirOf(this.environment), { chunks, words });
    },

    // Written beside no served file (see `clientBuildFile`), for a server build of another process.
    async writeBundle() {
      if (this.environment.config.consumer !== "client") return;
      const dir = outDirOf(this.environment);
      const built = builtClients.get(dir);
      if (built === undefined) return;
      const file = clientBuildFile(cacheDirOf(this.environment), dir);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(built));
    },
  };
}
