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
  /** Why a Workers build keeps its words as code, when it does. */
  readonly bundledWhy?: string | undefined;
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
  /** Has the builder build the client first, when a server environment reads its files. */
  readonly clientFirst: (builder: ViteBuilder) => void;
  /**
   * Fails a Worker's build whose resolved config (the `wrangler.json` `@cloudflare/vite-plugin`
   * writes beside it) names no assets binding, or another one than the build reads with.
   */
  readonly checkBinding: (
    context: OutputContext,
    bundle: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
}

/** What checking a server build's output needs of a plugin context. */
interface OutputContext {
  readonly environment: Environment;
  error(message: string): never;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A base with a scheme: a CDN, not the Worker's own assets. */
const FULL_URL_RE = /^[a-z][\d+.a-z-]*:/iu;

/**
 * The assets binding of the `wrangler.json` `@cloudflare/vite-plugin` emits into a Worker's build:
 * its name, `null` when it names none, `undefined` when the build emits no such file.
 */
function bindingOfOutput(bundle: Readonly<Record<string, unknown>>): string | null | undefined {
  const file = bundle["wrangler.json"];
  const source = isRecord(file) ? file["source"] : undefined;
  if (typeof source !== "string" && !(source instanceof Uint8Array)) return undefined;
  let config: unknown;
  try {
    config = JSON.parse(typeof source === "string" ? source : new TextDecoder().decode(source));
  } catch {
    return undefined;
  }
  const assets = isRecord(config) ? config["assets"] : undefined;
  const binding = isRecord(assets) ? assets["binding"] : undefined;
  return typeof binding === "string" ? binding : null;
}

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

  /** How a Workers build reads its assets, or why it cannot. */
  const workerAssetsOf = async (
    environment: Environment,
  ): Promise<WorkerAssets | { readonly why: string }> => {
    const { root, base } = environment.config;
    if (FULL_URL_RE.test(base)) {
      return { why: `\`base\` is a full URL (${base}): the files are not where its assets are` };
    }
    let binding = bindings.get(root);
    if (binding === undefined) bindings.set(root, (binding = assetsBindingOf(root)));
    const { name, config } = await binding;
    if (name === undefined) {
      return {
        why: `its config (${path.relative(root, config)}) names no static assets binding ("assets": { "binding": "ASSETS" })`,
      };
    }
    return { binding: name, base: assetsBase(base) };
  };

  const modeOf = async (environment: Environment): Promise<ServerMode> => {
    const asked = host.options.serverWords ?? "auto";
    const workers = isWorkersBuild(environment);
    if (asked === "bundled" || (asked === "auto" && !workers))
      return { files: false, strict: false };
    const found = workers ? await workerAssetsOf(environment) : undefined;
    const worker = found !== undefined && "binding" in found ? found : undefined;
    if (asked === "client") return { files: true, strict: true, worker };
    return worker === undefined
      ? { files: false, strict: false, bundledWhy: found && "why" in found ? found.why : undefined }
      : { files: true, strict: false, worker };
  };

  return {
    modeOf,

    async clientBuildFor(context) {
      const { files, strict, bundledWhy } = await modeOf(context.environment);
      if (bundledWhy !== undefined && !warned.has(context.environment)) {
        warned.add(context.environment);
        context.warn(
          escapeControls(`[typedintl] This Workers build holds its words as code: ${bundledWhy}.`),
        );
      }
      if (!files) return undefined;
      const dir = clientOutDir(host, context.environment);
      // `vite build --watch`: a client build that changes its files rebuilds the server.
      context.addWatchFile(clientBuildFile(cacheDirOf(context.environment), dir));
      const client = await readClientBuild(context.environment, dir);
      if (client !== undefined) return client;
      const where =
        "Build the client first, on the same machine: an app build of both environments " +
        "does on Vite 7 and later (Vite 6 has no `buildApp` hook to order the builds: list the " +
        "client first in `builder.buildApp`), or name its output directory with the " +
        "`clientOutDir` option.";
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

    clientFirst: (builder) => {
      clientFirst(builder, modeOf);
    },
    checkBinding: (context, bundle) => checkBinding(context, bundle, modeOf),
  };
}

// A server that reads the client's files needs the client built first. A builder that builds
// the Worker first (`@cloudflare/vite-plugin`'s) gets the client built just before it, and
// not again. Nothing is built here: another plugin's `buildApp` (Nitro's, which empties the
// output folder first) runs before any build.
/**
 * Has the builder build the client just before the first server environment that reads its
 * files, and never twice (see `clientFirst` of {@link ServerBuilds}).
 */
function clientFirst(
  builder: ViteBuilder,
  modeOf: (environment: Environment) => Promise<ServerMode>,
): void {
  const client = builder.environments["client"];
  if (client === undefined) return;
  const buildOne = builder.build.bind(builder);
  let built: ReturnType<ViteBuilder["build"]> | undefined;
  const buildClient = (): ReturnType<ViteBuilder["build"]> => (built ??= buildOne(client));
  builder.build = async (environment) => {
    if (environment === client) return buildClient();
    if (
      environment.config.consumer === "server" &&
      !client.isBuilt &&
      built === undefined &&
      hasEntry(client) &&
      (await modeOf(environment)).files
    ) {
      await buildClient();
    }
    return buildOne(environment);
  };
}

/** Fails a Worker's build whose resolved config names another assets binding, or none. */
async function checkBinding(
  context: OutputContext,
  bundle: Readonly<Record<string, unknown>>,
  modeOf: (environment: Environment) => Promise<ServerMode>,
): Promise<void> {
  const { worker } = await modeOf(context.environment);
  if (worker === undefined) return;
  const resolved = bindingOfOutput(bundle);
  if (resolved === undefined || resolved === worker.binding) return;
  context.error(
    escapeControls(
      resolved === null
        ? `[typedintl] This Worker reads its words from the \`${worker.binding}\` binding, ` +
            "but its resolved config (wrangler.json) names no static assets binding. Add " +
            `"assets": { "binding": "${worker.binding}" } to its config, or keep the words ` +
            'in the script with `serverWords: "bundled"`.'
        : `[typedintl] This Worker reads its words from the \`${worker.binding}\` binding, ` +
            `but its resolved config (wrangler.json) names the assets binding \`${resolved}\`. ` +
            "Name one binding in every config file the Worker is built with.",
    ),
  );
}
