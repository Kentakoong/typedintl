import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Environment, Plugin } from "vite";
import { escapeControls } from "../terminal-text.js";
import {
  ABSOLUTE_BASE_RE,
  type BuiltChunk,
  CHUNKS_FILE,
  CHUNKS_SPECIFIER,
  collectNamespaceChunks,
  type CollectOptions,
  isNamespaceChunks,
  type NamespaceChunks,
} from "./namespace-chunks.js";

/** What the chunk-map plugin reads of the main plugin. */
export interface ChunksHost {
  readonly options: { readonly clientOutDir?: string | undefined };
  /** Which modules are namespace modules, once the namespaces are known. */
  readonly namespaces: () => Promise<Pick<CollectOptions, "catalogOf" | "usedBy">>;
}

const CHUNKS_SPECIFIER_RE = /^@typedintl\/core\/namespace\/chunks$/u;
const CHUNKS_ID = "\0typedintl:namespace-chunks";
const CHUNKS_ID_RE = /^\0typedintl:namespace-chunks$/u;
const EMPTY_CHUNKS: NamespaceChunks = { base: "/", files: [], locales: {} };

/**
 * The chunk maps of the client builds of this process, by absolute output directory (the same
 * build also writes its map there, for a server build in another process). Module state, not
 * plugin state: a builder that does not share plugins between environments creates the plugin
 * once per environment. A client build clears its entry when it starts.
 */
const builtChunks = new Map<string, NamespaceChunks>();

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

/** The chunk map a server build reads: this process's client build, else the file it wrote. */
async function readChunks(dir: string): Promise<NamespaceChunks | undefined> {
  const built = builtChunks.get(dir);
  if (built !== undefined) return built;
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, CHUNKS_FILE), "utf8"));
    return isNamespaceChunks(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** A build's absolute output directory. */
const outDirOf = (environment: Environment): string =>
  path.resolve(environment.config.root, environment.config.build.outDir);

/** The directory a server build looks for the client build's chunk map in. */
function clientOutDir(state: ChunksHost, environment: Environment): string {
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
 * which chunks hold each namespace's words per locale (and which namespaces each code chunk
 * uses), writes that into its output directory, and server environments resolve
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
      builtChunks.delete(outDirOf(this.environment));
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
        this.addWatchFile(path.join(dir, CHUNKS_FILE));
        const chunks = await readChunks(dir);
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
      let chunks = collectNamespaceChunks(
        Object.values(bundle).filter((file) => isBuiltChunk(file)),
        {
          base: this.environment.config.base,
          catalogOf,
          usedBy,
          moduleInfo: (moduleId) => this.getModuleInfo(moduleId),
        },
      );
      if (reason !== undefined) {
        // A wrong URL costs a request and hints nothing: no hints, and say why when there were some.
        if (chunks.files.length > 0) {
          this.warn(`[typedintl] No namespace preload hints: ${escapeControls(reason)}.`);
        }
        chunks = EMPTY_CHUNKS;
      }
      builtChunks.set(outDirOf(this.environment), chunks);
      this.emitFile({ type: "asset", fileName: CHUNKS_FILE, source: JSON.stringify(chunks) });
    },
  };
}
