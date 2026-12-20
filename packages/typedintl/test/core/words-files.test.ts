import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { trustedCatalog, trustedCatalogs } from "../../src/core/trust.js";
import { workerWordsFile } from "../../src/internal/index.js";
import {
  namespaces,
  readWordsWith,
  serverWordsFile,
  sharedWordsLoad,
  wordsFiles,
  wordsFromAssets,
  wordsFromDirectory,
} from "../../src/namespace/index.js";
import { hasCompiled, registerCompiled } from "../../src/syntax/icu/runtime/index.js";

const READER = Symbol.for("typedintl.wordsReader");

afterEach(() => {
  Reflect.deleteProperty(globalThis, READER);
  vi.useRealTimers();
});

/** Words files by name, and how often each was read. */
function disk(files: Record<string, unknown>): {
  read: (file: string) => Promise<unknown>;
  reads: string[];
} {
  const reads: string[] = [];
  return {
    reads,
    read: (file) => {
      reads.push(file);
      return file in files ? Promise.resolve(files[file]) : Promise.reject(new Error(`no ${file}`));
    },
  };
}

type Loader = () => Promise<unknown>;

const hasLoaders = (value: unknown): value is { readonly loaders: Record<string, Loader> } =>
  typeof value === "object" && value !== null && "loaders" in value;

/** The loaders a definition holds, by locale. */
function loadersOf(handle: object): Record<string, Loader> {
  const state: unknown = Reflect.get(handle, Symbol.for("typedintl.namespace"));
  if (!hasLoaders(state)) throw new TypeError("no namespace");
  return state.loaders;
}

/** A locale's words as code. */
const codeWords = (): Promise<unknown> => Promise.resolve({ default: {} });

describe("wordsFiles", () => {
  it("loads a namespace's words from the file of its locale", async () => {
    const { read, reads } = disk({
      "assets/typedintl-en-aa.json": { w: { "wf1:cart": { title: "Cart" } } },
      "assets/typedintl-de-aa.json": JSON.stringify({ w: { "wf1:cart": { title: "Warenkorb" } } }),
    });
    const define = wordsFiles(read, ["en", "de"], trustedCatalog);
    const cart = define("wf1:cart", "assets/typedintl-*-aa");
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    expect((await i18n.intl.loadNamespace(cart, "de"))("title")).toBe("Warenkorb");
    expect((await i18n.intl.loadNamespace(cart, "en"))("title")).toBe("Cart");
    expect(reads.toSorted()).toEqual([
      "assets/typedintl-de-aa.json",
      "assets/typedintl-en-aa.json",
    ]);
  });

  it("reads a file once for every namespace in it and every ask at once", async () => {
    const { read, reads } = disk({
      "g-en.json": { w: { "wf2:a": { a: "A" }, "wf2:b": { b: "B" } } },
    });
    const define = wordsFiles(read, ["en"], trustedCatalog);
    const a = define("wf2:a", "g-*");
    const b = define("wf2:b", "g-*");
    const first = defineI18n({ load: namespaces(), locales: ["en"] });
    const second = defineI18n({ load: namespaces(), locales: ["en"] });
    const [ta, tb, again] = await Promise.all([
      first.intl.loadNamespace(a),
      first.intl.loadNamespace(b),
      second.intl.loadNamespace(a),
    ]);
    expect([ta("a"), tb("b"), again("a")]).toEqual(["A", "B", "A"]);
    expect(reads).toEqual(["g-en.json"]);
  });

  it("reads again after a read that failed", async () => {
    let fail = true;
    const read = vi.fn<(file: string) => Promise<unknown>>(() =>
      fail ? Promise.reject(new Error("offline")) : Promise.resolve({ w: { "wf3:a": { a: "A" } } }),
    );
    const define = wordsFiles(read, ["en"], trustedCatalog);
    const loaders = loadersOf(define("wf3:a", "g-*"));
    await expect(loaders["en"]?.()).rejects.toThrow("offline");
    fail = false;
    await expect(loaders["en"]?.()).resolves.toEqual({ default: { a: "A" } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("rejects what is not a words file", async () => {
    const define = wordsFiles(() => "[]", ["en"], trustedCatalog);
    const loaders = loadersOf(define("wf4:a", "g-*"));
    await expect(loaders["en"]?.()).rejects.toThrow("Not a words file");
  });

  it("marks the words the build verified, and not the ones it lists as unverified", async () => {
    const file = { w: { "wf5:a": { a: "A" }, "wf5:b": { b: "B" } }, u: ["wf5:b"] };
    const define = wordsFiles(() => file, ["en"], trustedCatalog);
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    await i18n.intl.loadNamespace(define("wf5:a", "g-*"));
    expect(trustedCatalogs.has(file.w["wf5:a"])).toBe(true);
    expect(trustedCatalogs.has(file.w["wf5:b"])).toBe(false);
  });

  it("registers the precompiled messages, a template named by its path in the words", async () => {
    const total = "wf6 total {amount}";
    const other = "wf6 other {count}";
    const file = {
      w: { "wf6:a": { nested: { total }, list: ["x", other] } },
      c: [
        [
          [
            ["nested", "total"],
            [0, ["amount"], 9],
            ["list", 1],
            [0, ["count"], 9],
            "wf6 plain {x}",
            [0, ["x"], 9],
          ],
          2,
          "wf6:a",
        ],
      ],
    };
    const registered: unknown[] = [];
    const define = wordsFiles(
      () => file,
      ["en"],
      trustedCatalog,
      (payload, version) => {
        registered.push([payload, version]);
        registerCompiled(payload, version);
      },
    );
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    await i18n.intl.loadNamespace(define("wf6:a", "g-*"));
    expect(registered).toHaveLength(1);
    expect([hasCompiled(total), hasCompiled(other), hasCompiled("wf6 plain {x}")]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it("keeps the loaders of the locales whose words are code, and a namespace's own locales", () => {
    const de = codeWords;
    const define = wordsFiles(() => ({ w: {} }), ["en", "de", "fr"], trustedCatalog);
    expect(Object.keys(loadersOf(define("wf7:a", "g-*"))).toSorted()).toEqual(["de", "en", "fr"]);
    const partial = loadersOf(define("wf7:b", "g-*", ["en"], { de }));
    expect(Object.keys(partial).toSorted()).toEqual(["de", "en"]);
    expect(partial["de"]).toBe(de);
  });
});

describe("a server's reader", () => {
  it("fails with what to do when no reader was set", () => {
    expect(() => serverWordsFile("assets/x.en.json")).toThrow(/readWordsWith\(/u);
  });

  it("reads with the reader of readWordsWith", () => {
    readWordsWith((file) => ({ w: { [file]: {} } }));
    expect(serverWordsFile("a.json")).toEqual({ w: { "a.json": {} } });
  });

  it("wordsFromAssets fetches the file under the origin, and fails on a status that is not ok", async () => {
    const asked: string[] = [];
    const assets = {
      fetch(url: string) {
        asked.push(url);
        const ok = url.endsWith("x.en.json");
        return Promise.resolve({
          ok,
          status: ok ? 200 : 404,
          json: () => Promise.resolve({ w: {} }),
        });
      },
    };
    const reader = wordsFromAssets(assets);
    await expect(reader("assets/x.en.json")).resolves.toEqual({ w: {} });
    await expect(reader("assets/y.en.json")).rejects.toThrow(/assets\/y\.en\.json.*404/u);
    expect(asked[0]).toBe("https://assets.invalid/assets/x.en.json");
    const viaFunction = wordsFromAssets((url) => assets.fetch(url), "https://cdn.example/app/");
    await viaFunction("assets/x.en.json");
    expect(asked.at(-1)).toBe("https://cdn.example/app/assets/x.en.json");
  });

  it("a Worker's reader reads from its assets binding under the base, or with the app's reader", async () => {
    const asked: string[] = [];
    const ASSETS = {
      fetch(url: string) {
        asked.push(url);
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ w: {} }) });
      },
    };
    let imported = 0;
    const runtime = () => {
      imported++;
      return Promise.resolve({ env: { ASSETS } });
    };
    const reader = workerWordsFile(runtime, "ASSETS", "/app/");
    await expect(reader("assets/x.en.json")).resolves.toEqual({ w: {} });
    await expect(reader("assets/z.en.json")).resolves.toEqual({ w: {} });
    expect(asked).toEqual([
      "https://assets.invalid/app/assets/x.en.json",
      "https://assets.invalid/app/assets/z.en.json",
    ]);
    expect(imported).toBe(1);
    // A reader the app set wins: the Worker's own is never asked.
    readWordsWith((file) => ({ w: { [file]: {} } }));
    await expect(reader("assets/y.en.json")).resolves.toEqual({ w: { "assets/y.en.json": {} } });
    expect(asked).toHaveLength(2);
  });

  it("a Worker's reader never imports the runtime when the app set a reader", async () => {
    readWordsWith(() => ({ w: {} }));
    const reader = workerWordsFile(() => Promise.reject(new Error("not Workers")), "ASSETS", "/");
    await expect(reader("assets/x.en.json")).resolves.toEqual({ w: {} });
  });

  it("a Worker's reader finds files stored at the root when the base path answers 404", async () => {
    const asked: string[] = [];
    const ASSETS = {
      fetch(url: string) {
        asked.push(url);
        const ok = !url.includes("/app/") && !url.includes("missing");
        return Promise.resolve({
          ok,
          status: ok ? 200 : 404,
          json: () => Promise.resolve({ w: {} }),
        });
      },
    };
    const reader = workerWordsFile(() => Promise.resolve({ env: { ASSETS } }), "ASSETS", "/app/");
    await expect(reader("assets/x.en.json")).resolves.toEqual({ w: {} });
    await expect(reader("assets/y.en.json")).resolves.toEqual({ w: {} });
    await expect(reader("assets/missing.json")).rejects.toThrow(/missing\.json.*404/u);
    expect(asked).toEqual([
      "https://assets.invalid/app/assets/x.en.json",
      "https://assets.invalid/assets/x.en.json",
      "https://assets.invalid/assets/y.en.json",
      "https://assets.invalid/assets/missing.json",
    ]);
  });

  it("a Worker with no assets binding says what to name", async () => {
    const reader = workerWordsFile(() => Promise.resolve({ env: {} }), "STATIC", "/");
    await expect(reader("assets/x.en.json")).rejects.toThrow(
      /Cannot read assets\/x\.en\.json.*no `STATIC` binding.*"assets": \{ "binding": "STATIC" \}/su,
    );
  });

  it("wordsFromDirectory reads the file from disk, from a path or a file URL", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "typedintl-words-"));
    try {
      writeFileSync(path.join(dir, "x.en.json"), '{"w":{}}');
      await expect(wordsFromDirectory(dir)("x.en.json")).resolves.toBe('{"w":{}}');
      await expect(wordsFromDirectory(pathToFileURL(dir))("x.en.json")).resolves.toBe('{"w":{}}');
      await expect(wordsFromDirectory(`${pathToFileURL(dir).href}/`)("x.en.json")).resolves.toBe(
        '{"w":{}}',
      );
      await expect(wordsFromDirectory(dir)("none.json")).rejects.toThrow(/ENOENT/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a wait on another caller's read that stalls reads again", async () => {
    vi.useFakeTimers();
    const again = vi.fn<() => Promise<string>>(() => Promise.resolve("again"));
    const stalled = sharedWordsLoad(Promise.withResolvers<string>().promise, again);
    await vi.advanceTimersByTimeAsync(999);
    expect(again).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(stalled).resolves.toBe("again");
    // A read that answers in time is the answer, and nothing reads again.
    const quick = sharedWordsLoad(Promise.resolve("first"), again);
    await expect(quick).resolves.toBe("first");
    await vi.advanceTimersByTimeAsync(2000);
    expect(again).toHaveBeenCalledOnce();
    await expect(sharedWordsLoad(Promise.reject(new Error("failed")), again)).rejects.toThrow(
      "failed",
    );
  });

  it("a server's files guard a wait on a read in flight, not one that settled", async () => {
    const { promise, resolve: release } = Promise.withResolvers<unknown>();
    const read = vi.fn<() => Promise<unknown>>(() => promise);
    const shared = vi.fn<
      (pending: Promise<Record<string, unknown>>) => Promise<Record<string, unknown>>
    >((pending) => pending);
    const define = wordsFiles(read, ["en"], trustedCatalog, undefined, shared);
    const loaders = loadersOf(define("wf8:a", "g-*"));
    const first = loaders["en"]?.();
    const second = loaders["en"]?.();
    expect(shared).toHaveBeenCalledOnce();
    await Promise.resolve();
    release({ w: { "wf8:a": { a: "A" } } });
    await Promise.all([first, second]);
    await loaders["en"]?.();
    expect(shared).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
  });
});
