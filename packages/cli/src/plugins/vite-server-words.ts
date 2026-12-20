import { existsSync } from "node:fs";
import path from "node:path";
import type { Environment, ViteBuilder } from "vite";
import { escapeControls } from "../terminal-text.js";
import type { ClientBuild } from "./namespace-chunks.js";
import { cacheDirOf, clientBuildFile, clientOutDir, readClientBuild } from "./vite-chunks.js";
import { assetsBase, assetsBindingOf, type AssetsBinding, isWorkersBuild } from "./vite-workers.js";

// Where a server build's words are: code (`"bundled"`), or the client build's words files, read
// at run time (`"client"`). `"auto"`, the default, reads the files in a build for Cloudflare
// Workers whose config names a static assets binding, from that binding, and keeps them code in
// every other server (Node).

/** Where a server build's words are (see `serverWords` of the plugin's options). */
export type ServerWords = "auto" | "bundled" | "client";

/** What the server builds read of the main plugin. */
export interface ServerWordsHost {
  readonly options: {
    readonly serverWords?: ServerWords | undefined;
    readonly clientOutDir?: string | undefined;
  };
}

/** How a Worker reads its words files: the assets binding, under the client's base path. */
export interface WorkerAssets {
  readonly binding: string;
  readonly base: string;
}

/** How a server environment's words are. */
export interface ServerMode {
  /** Whether it reads the client's words files. */
  readonly files: boolean;
  /** Whether it was asked to (`serverWords: "client"`): with no client build to read, it fails. */
  readonly strict: boolean;
  /** A Worker's assets binding, which it reads with when the app sets no reader. */
  readonly worker?: WorkerAssets | undefined;
}

/** What reading the client build needs of a plugin context. */
interface RecordContext {
  readonly environment: Environment;
  addWatchFile(file: string): void;
  warn(message: string): void;
  error(message: string): never;
}

/** The server builds of one plugin. */
export interface ServerBuilds {
  /** How an environment's words are. */
  readonly modeOf: (environment: Environment) => Promise<ServerMode>;
  /**
   * The client build a server environment reads the words files of: `undefined` when its words
   * are code, or there is no client build to read (which fails a build asked to read one).
   */
  readonly clientBuildFor: (context: RecordContext) => Promise<ClientBuild | undefined>;
  /** Builds the client first, when a server environment reads its files (see below). */
  readonly clientFirst: (builder: ViteBuilder) => Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Whether a client environment has an entry to build (Vite builds `index.html` without one). */
function hasEntry(environment: Environment): boolean {
  const { build, root } = environment.config;
  // `rolldownOptions` on Vite 8, `rollupOptions` on Vite 7.
  for (const key of ["rolldownOptions", "rollupOptions"]) {
    const options: unknown = Reflect.get(build, key);
    if (isRecord(options) && options["input"] !== undefined) return true;
  }
  return existsSync(path.join(root, "index.html"));
}

/**
 * The server builds of one plugin: how each reads its words, and the client build it reads.
 *
 * @param host - The plugin's options.
 * @returns What the words files plugin asks of them.
 */
export function serverWords(host: ServerWordsHost): ServerBuilds {
  /** The assets binding of a Workers build, by Vite's root. */
  const bindings = new Map<string, Promise<AssetsBinding>>();
  /** The server environments already told that their words stay code. */
  const warned = new WeakSet<Environment>();

  const workerAssetsOf = async (environment: Environment): Promise<WorkerAssets | undefined> => {
    const { root, base } = environment.config;
    let binding = bindings.get(root);
    if (binding === undefined) bindings.set(root, (binding = assetsBindingOf(root)));
    const { name } = await binding;
    return name === undefined ? undefined : { binding: name, base: assetsBase(base) };
  };

  const modeOf = async (environment: Environment): Promise<ServerMode> => {
    const asked = host.options.serverWords ?? "auto";
    if (asked === "bundled") return { files: false, strict: false };
    const worker = isWorkersBuild(environment) ? await workerAssetsOf(environment) : undefined;
    if (asked === "client") return { files: true, strict: true, worker };
    return { files: worker !== undefined, strict: false, worker };
  };

  return {
    modeOf,

    async clientBuildFor(context) {
      const { files, strict } = await modeOf(context.environment);
      if (!files) return undefined;
      const dir = clientOutDir(host, context.environment);
      // `vite build --watch`: a client build that changes its files rebuilds the server.
      context.addWatchFile(clientBuildFile(cacheDirOf(context.environment), dir));
      const client = await readClientBuild(context.environment, dir);
      if (client !== undefined) return client;
      const where =
        "Build the client first, on the same machine (an app build of both environments " +
        "does), or name its output directory with the `clientOutDir` option.";
      if (strict) {
        context.error(
          escapeControls(
            `[typedintl] serverWords: "client", but there is no client build of ${dir}, so this ` +
              `server build cannot name the words files it would read. ${where}`,
          ),
        );
      }
      if (!warned.has(context.environment)) {
        warned.add(context.environment);
        context.warn(
          escapeControls(
            `[typedintl] There is no client build of ${dir}: this Workers build holds its words ` +
              `as code. ${where}`,
          ),
        );
      }
      return undefined;
    },

    // A server that reads the client's files needs the client built first. A builder that builds
    // the Worker first (`@cloudflare/vite-plugin`'s) gets it built here, and not again.
    async clientFirst(builder) {
      const client = builder.environments["client"];
      if (client === undefined || client.isBuilt || !hasEntry(client)) return;
      const servers = Object.values(builder.environments).filter(
        (environment) => environment.config.consumer === "server" && !environment.isBuilt,
      );
      const modes = await Promise.all(servers.map((server) => modeOf(server)));
      if (!modes.some((mode) => mode.files)) return;
      const output = await builder.build(client);
      const buildOne = builder.build.bind(builder);
      builder.build = (environment) =>
        environment === client ? Promise.resolve(output) : buildOne(environment);
    },
  };
}
