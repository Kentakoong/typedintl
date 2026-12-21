import { isArr, isFn, isObj, own } from "@typedintl/shared";
import { defineNamespace, makeGroup } from "../core/namespace.js";
import type { Namespace } from "../core/types.js";

/**
 * Words files: what an app build of the `typedintl()` Vite plugin writes a namespace's words
 * into, instead of code. One JSON file per locale for the namespaces the same pages use
 * (`assets/typedintl-<locale>-<hash>.json`), which the browser fetches and which a server build
 * with `serverWords: "client"` reads at run time, so the words are in a deploy once and in no
 * server code. A file holds:
 *
 * - `w`: namespace id → its words in that locale;
 * - `u`: the ids whose words the build could not verify (the runtime then scans their keys);
 * - `c`: the precompiled ICU messages of each namespace, as `[payload, version, id]` for
 *   `registerCompiled`. In a packed payload a template is its path in the namespace's words
 *   (`["payment", "submit"]`) where that is shorter, so the file holds the message once.
 */

/** A loader per locale, as a namespace's definition holds them. */
type Loaders = Readonly<Record<string, () => Promise<unknown>>>;

/** A path into a namespace's words, where a packed payload names a template by its place. */
const at = (words: unknown, path: readonly unknown[]): unknown => {
  let value = words;
  for (const key of path) {
    if (isObj(value) && typeof key === "string") value = own(value, key);
    else value = isArr(value) && typeof key === "number" ? value[key] : undefined;
  }
  return value;
};

/**
 * Loads namespaces from words files. Not written by hand: the plugin's modules call it, with how
 * they read a file (the browser fetches it; a server asks the reader of {@link readWordsWith}).
 *
 * A file is read once however many namespaces and requests ask for it, and again after a read
 * that failed.
 *
 * @param read - Reads a file: its text, or the parsed JSON.
 * @param all - The app's locales: the ones a namespace has files in, unless it says otherwise.
 * @param trust - `trustedCatalog`: marks the words the build verified.
 * @param register - `registerCompiled`, in a build that precompiles ICU messages.
 * @param shared - Guards a wait on a read that another caller started (see {@link sharedWordsLoad}).
 * @returns `(id, stem, locales, rest)`: the namespace `id`, whose words in each of `locales` are in
 *   the file `<stem>.json`, the `*` of `stem` being the locale, with the loaders of `rest` for the locales that are code.
 */
// oxlint-disable-next-line max-params -- Positional: the call is in every app's entry, minified
export function wordsFiles(
  read: (file: string) => unknown,
  all: readonly string[],
  trust: (words: unknown) => unknown,
  register?: (payload: never, version: number) => void,
  shared?: (
    pending: Promise<Record<string, unknown>>,
    again: () => Promise<Record<string, unknown>>,
  ) => Promise<Record<string, unknown>>,
): WordsFiles {
  const files = new Map<string, Promise<Record<string, unknown>>>();
  const settled = new Set<string>();
  const open = (found: unknown): Record<string, unknown> => {
    const data: unknown = typeof found === "string" ? JSON.parse(found) : found;
    const words = isObj(data) ? data["w"] : undefined;
    if (!isObj(data) || !isObj(words)) throw new TypeError("[typedintl] Not a words file");
    const unverified = isArr(data["u"]) ? data["u"] : [];
    for (const id of Object.keys(words)) if (!unverified.includes(id)) trust(words[id]);
    for (const entry of register !== undefined && isArr(data["c"]) ? data["c"] : []) {
      if (!isArr(entry)) continue;
      const [payload, version, id] = entry;
      const theirs = words[String(id)];
      const messages = isArr(payload)
        ? payload.map((item, index) => (index % 2 === 0 && isArr(item) ? at(theirs, item) : item))
        : payload;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- What the build wrote for `registerCompiled`
      register?.(messages as never, Number(version));
    }
    return words;
  };
  const start = (file: string): Promise<Record<string, unknown>> => {
    const loading = Promise.resolve(file).then(read).then(open);
    files.set(file, loading);
    loading.then(
      () => settled.add(file),
      // A failed read is not kept: the next ask reads again.
      () => files.get(file) === loading && files.delete(file),
    );
    return loading;
  };
  const load = (file: string): Promise<Record<string, unknown>> => {
    const known = files.get(file);
    if (known === undefined) return start(file);
    return shared === undefined || settled.has(file) ? known : shared(known, () => start(file));
  };
  const define = (
    id: string,
    stem: string,
    locales: readonly string[] = all,
    rest?: Loaders,
  ): Namespace<never> => {
    const loaders: Record<string, () => Promise<unknown>> = { ...rest };
    for (const locale of locales) {
      // The shape of a loaded module: its default export is the words.
      loaders[locale] = () =>
        load(`${stem.replace("*", locale)}.json`).then((words) => ({ default: own(words, id) }));
    }
    return defineNamespace(id, loaders);
  };
  define.load = load;
  return define;
}

/** What {@link wordsFiles} returns: defines a namespace from its words files. */
export interface WordsFiles {
  (id: string, stem: string, locales?: readonly string[], rest?: Loaders): Namespace<never>;
  /** Reads a words file once: the words of each namespace it holds, by id. */
  load: (file: string) => Promise<Record<string, unknown>>;
}

/**
 * The words files of namespaces that have one in every locale of the app, for code that loads
 * them ahead without their definitions (the entry of a large app's build, for its lazy pages).
 * Written by the `typedintl()` plugin, not by hand; a build that names no files drops it.
 *
 * @param files - What {@link wordsFiles} returned.
 * @param list - The files' stems, separated by commas: the first whole, the others by what
 *   follows its last `-` (`"typedintl-*-3fa9c2d1,77b0c4e2"`).
 * @returns What `preloadNamespaces` and a route's reads take in place of the namespaces.
 */
export function wordsGroup(files: Pick<WordsFiles, "load">, list: string): object {
  const [first = "", ...hashes] = list.split(",");
  const prefix = first.slice(0, first.lastIndexOf("-") + 1);
  const stems = first === "" ? [] : [first, ...hashes.map((hash) => prefix + hash)];
  return makeGroup({
    open: (locale) =>
      Promise.all(stems.map((stem) => files.load(`${stem.replace("*", locale)}.json`))).then(
        (found) => found.flatMap((words) => Object.keys(words)),
      ),
  });
}

/** Reads a words file of the client build: its text, or the parsed JSON. */
export type WordsReader = (file: string) => unknown;

/** The realm's reader (`Symbol.for`: the same in every bundle copy). */
const READER = Symbol.for("typedintl.wordsReader");

/** The origin the assets binding is asked under: it ignores the host. */
const ORIGIN = "https://assets.invalid/";

/**
 * Tells a server how to read the words files of the client build. A server build of the
 * `typedintl()` Vite plugin with `serverWords: "client"` holds no words: when a request needs a
 * namespace, it reads the file the browser would fetch, once per file for the life of the process
 * (or the isolate). Call it once, where the server starts, before a request is rendered. A
 * Cloudflare Worker needs no call: its build reads the files from the `ASSETS` binding by itself,
 * and uses this reader instead when one is set.
 *
 * @param reader - Reads a file by its path in the client build's output folder
 *   (`assets/typedintl-de-3fa9c2d1.json`): its text, or the parsed JSON. See
 *   {@link wordsFromDirectory} and {@link wordsFromAssets}.
 * @example
 * ```ts
 * // A Node server next to the client build
 * readWordsWith(wordsFromDirectory(new URL("../client/", import.meta.url)));
 * // A Cloudflare Worker with a static assets binding
 * readWordsWith(wordsFromAssets(env.ASSETS));
 * ```
 */
export function readWordsWith(reader: WordsReader): void {
  Object.defineProperty(globalThis, READER, { value: reader, configurable: true, writable: true });
}

/**
 * Reads a words file with the realm's reader. Not written by hand: a server build's modules call it.
 *
 * @param file - The file's path in the client build's output folder.
 * @returns What the reader returned.
 * @throws When no reader was set.
 */
export function serverWordsFile(file: string): unknown {
  const reader: unknown = Reflect.get(globalThis, READER);
  if (!isFn(reader)) {
    throw new Error(
      `[typedintl] Cannot read ${file}: this server was built with \`serverWords: "client"\`, so ` +
        "its words are in the files of the client build. Tell it how to read them, where the " +
        "server starts: readWordsWith(wordsFromDirectory(dir)) or readWordsWith(wordsFromAssets(env.ASSETS)), " +
        'from "@typedintl/core/namespace"',
    );
  }
  return reader(file);
}

/**
 * Reads a words file in a Cloudflare Worker: with the app's reader, when it set one
 * ({@link readWordsWith}), else from the Worker's static assets binding. The binding is asked for
 * the file under Vite's `base` (`/app/assets/…`, where an app that serves under a base path
 * stores it), then, when that answers 404, at the root (`/assets/…`, where
 * `@cloudflare/vite-plugin` stores the client build); the first answer decides for every later
 * read. Not written by hand: a Worker's build calls it (`serverWords: "auto"`, the default, on a
 * build for the Workers runtime).
 *
 * @param runtime - Imports the `cloudflare:workers` module, whose `env` holds the bindings: only
 *   when a file is read and the app set no reader, so the same build still loads where that
 *   module does not exist (a test that imports the Worker in Node with a reader of its own).
 * @param binding - The name of the static assets binding (`ASSETS`).
 * @param base - The path of the client build's public base (`/`, `/app/`).
 * @returns The reader.
 */
export function workerWordsFile(
  runtime: () => Promise<unknown>,
  binding: string,
  base: string,
): WordsReader {
  let assets: Promise<WordsAssets> | undefined;
  /** The path the files are under, once a read found one. */
  let found: string | undefined;
  const assetsOf = async (file: string): Promise<WordsAssets> => {
    const workers = await runtime();
    const env = isObj(workers) ? workers["env"] : undefined;
    const value = isObj(env) ? env[binding] : undefined;
    if (!isObj(value) || !isFn(value["fetch"])) {
      throw new Error(
        `[typedintl] Cannot read ${file}: this Worker reads its words from its static assets, ` +
          `but it has no \`${binding}\` binding. Name it in the Worker's config ` +
          `("assets": { "binding": "${binding}" }), or tell it how to read them where it ` +
          'starts: readWordsWith(...) from "@typedintl/core/namespace"',
      );
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Checked: an object with `fetch`
    return value as unknown as WordsAssets;
  };
  const ask = async (file: string, under: string): Promise<WordsResponse> => {
    assets ??= assetsOf(file);
    assets.catch(() => {
      assets = undefined;
    });
    return (await assets).fetch(new URL(`${under}${file}`, ORIGIN).href);
  };
  return async (file) => {
    const reader: unknown = Reflect.get(globalThis, READER);
    if (isFn(reader)) return reader(file);
    let under = found ?? base;
    let response = await ask(file, under);
    if (found === undefined && response.status === 404 && base !== "/") {
      under = "/";
      response = await ask(file, under);
    }
    if (!response.ok) {
      throw new Error(`[typedintl] Cannot read ${file}: the assets answered ${response.status}`);
    }
    found ??= under;
    return response.json();
  };
}

/** How long a wait on another caller's read may take before the waiter reads the file itself. */
const STALLED_MS = 1000;

/**
 * Waits for a read another caller started, and reads again when that one stalls. On a server
 * that ends a request's work when the request is cancelled (Cloudflare Workers), a read started
 * by such a request never settles, and every later request would wait on it. Not written by hand.
 *
 * @param pending - The read in flight.
 * @param again - Starts the read again.
 * @returns What whichever read answers first resolves to.
 */
export function sharedWordsLoad<TValue>(
  pending: Promise<TValue>,
  again: () => Promise<TValue>,
): Promise<TValue> {
  return new Promise<TValue>((resolve, reject) => {
    const timer = setTimeout(() => {
      again().then(resolve, reject);
    }, STALLED_MS);
    // A timer of Node.js that must not keep the process alive.
    if (isObj(timer) && isFn(timer["unref"])) timer["unref"]();
    pending
      .finally(() => {
        clearTimeout(timer);
      })
      .then(resolve, reject);
  });
}

/** What {@link wordsFromAssets} reads from: a Cloudflare static assets binding, or the like. */
export interface WordsAssets {
  /** Fetches a file of the client build by its URL (the host is ignored). */
  fetch(url: string): Promise<WordsResponse>;
}

/** What {@link wordsFromAssets} uses of a `Response`. */
export interface WordsResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/**
 * A reader for {@link readWordsWith} over something that fetches the client build's files: the
 * static assets binding of a Cloudflare Worker (`env.ASSETS`), or any `fetch`-like object in
 * front of where they are deployed.
 *
 * @param assets - The binding, or a function that fetches a URL.
 * @param origin - The URL the files are under. The assets binding ignores the host.
 * @returns The reader.
 * @example
 * ```ts
 * import { env } from "cloudflare:workers";
 * readWordsWith(wordsFromAssets(env.ASSETS));
 * ```
 */
export function wordsFromAssets(
  assets: WordsAssets | ((url: string) => Promise<WordsResponse>),
  origin = ORIGIN,
): WordsReader {
  return async (file) => {
    const url = new URL(file, origin).href;
    const response = await (typeof assets === "function" ? assets(url) : assets.fetch(url));
    if (!response.ok) {
      throw new Error(`[typedintl] Cannot read ${file}: the assets answered ${response.status}`);
    }
    return response.json();
  };
}

/** What {@link wordsFromDirectory} uses of `node:fs/promises`. */
interface FilesModule {
  readFile(this: void, file: URL, encoding: "utf8"): Promise<string>;
}

const isFilesModule = (value: unknown): value is FilesModule =>
  isObj(value) && isFn(value["readFile"]);

/**
 * A reader for {@link readWordsWith} that reads the client build's files from disk, on Node.js
 * (22.3 or newer), Deno and Bun.
 *
 * @param directory - The client build's output folder: a `file:` URL, or a path (resolved from
 *   the working directory). From the server's own module:
 *   `new URL("../client/", import.meta.url)`.
 * @returns The reader.
 * @example
 * ```ts
 * readWordsWith(wordsFromDirectory(new URL("../client/", import.meta.url)));
 * ```
 */
export function wordsFromDirectory(directory: string | URL): WordsReader {
  const text = String(directory);
  // Named at run time, so a bundle for a runtime without `node:` modules holds no import of one.
  const host: unknown = Reflect.get(globalThis, "process");
  const builtin = (name: string): unknown => {
    const load: unknown = isObj(host) ? host["getBuiltinModule"] : undefined;
    return isFn(load) ? Reflect.apply(load, host, [name]) : undefined;
  };
  const url = builtin("node:url");
  const files = builtin("node:fs/promises");
  const toUrl: unknown = isObj(url) ? url["pathToFileURL"] : undefined;
  const base: unknown = text.startsWith("file:") || !isFn(toUrl) ? text : toUrl(text);
  const root = String(base instanceof URL ? base.href : base);
  return (file) => {
    if (!isFilesModule(files)) {
      throw new Error("[typedintl] wordsFromDirectory() needs Node.js 22.3 or newer, Deno or Bun");
    }
    return files.readFile(new URL(file, root.endsWith("/") ? root : `${root}/`), "utf8");
  };
}
