import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientBuildFile } from "../../src/plugins/vite-chunks.js";
import {
  buildApp,
  closeServers,
  closeWatchers,
  coreDist,
  filesMatching,
  filesWith,
  fixtureCopy,
  namespacesOn,
  runBuilt,
  serveApp,
  type ViteName,
  watchApp,
  wordsFileRe,
} from "../helpers/namespace-build.js";

// `defineMessages(words, { bundled: true })` in every mode of one app (ns-bundled): each Vite
// major's client and server builds, dev server (SSR and the browser's transforms) and hot updates,
// and plain Node.js with the register hook. vitest-envs.scale.test.ts runs it under Vitest, and
// next-matrix.scale.test.ts covers Next.js.

const MAJORS = ["vite", "vite7", "vite6"] as const satisfies readonly ViteName[];
const TIMEOUT = 180_000;
const register = path.join(import.meta.dirname, "../../dist/register.js");

afterEach(closeServers, 120_000);
afterEach(closeWatchers, 120_000);

const SHOWN = {
  en: {
    copy: "Something broke",
    translated: "Try again, Ada",
    missing: "(no words)",
    route: "Home sweet home | Try again, {name}",
  },
  de: {
    copy: "Etwas ist kaputt",
    translated: "Versuche es noch einmal, Ada",
    missing: "(kein Text)",
    route: "Trautes Heim | Versuche es noch einmal, {name}",
  },
  // Thai has no file of it: English, its fallback.
  th: {
    copy: "Something broke",
    translated: "Try again, Ada",
    missing: "(no words)",
    route: "บ้านแสนสุข | Try again, {name}",
  },
};

/** The app's `show` in each locale. */
async function shownBy(show: unknown): Promise<Record<string, unknown>> {
  if (typeof show !== "function") throw new TypeError("no show");
  const shown: Record<string, unknown> = {};
  for (const locale of ["de", "th", "en"]) {
    // oxlint-disable-next-line no-await-in-loop -- One locale after the other, on one instance.
    shown[locale] = await Reflect.apply(show, undefined, [locale]);
  }
  return shown;
}

/** What a server's `bundledState` sends with a page in `locale`, as the page holds it. */
function pageState(dehydrate: unknown, locale: string): string {
  if (typeof dehydrate !== "function") throw new TypeError("no state");
  return JSON.stringify(Reflect.apply(dehydrate, undefined, [locale]));
}

/** What a browser build's page in `locale` shows once it hydrated with `state`, in a process of its own. */
function hydratedIn(client: { readonly outDir: string }, state: string, locale: string): string {
  const entry = pathToFileURL(path.join(client.outDir, "app.js")).href;
  const code =
    "const [entry, state, locale] = process.argv.slice(1);" +
    "await import(entry);" +
    "process.stdout.write(await globalThis.bundledHydrated(JSON.parse(state), locale));";
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", code, entry, state, locale],
    { encoding: "utf8" },
  );
  return run.status === 0 ? run.stdout : run.stderr;
}

describe.skipIf(!existsSync(coreDist)).each(MAJORS)("%s: a bundled namespace", (vite) => {
  it(
    "client build: the main language in the code, each other one a chunk the active locale loads",
    async () => {
      const root = fixtureCopy("ns-bundled");
      const run = await buildApp(root, { name: "client", vite, entry: "src/app.mjs" });
      expect(run.warnings).toEqual([]);
      // One copy, which the entry and the lazy route share: the main language's with the code,
      // the other language's in a chunk of its own, which a visitor of another locale never gets.
      expect(filesWith(run, "Something broke")).toEqual(["app.js"]);
      const german = filesWith(run, "Etwas ist kaputt");
      expect(german).toHaveLength(1);
      expect(german[0]).toMatch(/^assets\/.+\.js$/u);
      const route = filesMatching(run, /^assets\/route-/u);
      expect(route).toHaveLength(1);
      // The other namespace still loads, one words file per locale.
      expect(filesWith(run, "Trautes Heim")).toHaveLength(1);
      expect(filesWith(run, "Trautes Heim")[0]).toMatch(wordsFileRe("de"));
      const words = [...run.files.keys()].filter((file) =>
        /typedintl-(?:en|de|th)-[\da-f]{8}\.json$/u.test(file),
      );
      expect(words).toHaveLength(3);
      // The lazy route's import() starts the namespace that loads, and no other.
      expect(run.files.get("app.js")).toMatch(/preloadNamespaces\(\[[\w$]+\]\), /u);
      const active = await runBuilt(run, "app.js", "bundledActive");
      const read: unknown = Reflect.get(globalThis, "bundledTitle");
      const title = (locale: string): unknown =>
        typeof read === "function" ? Reflect.apply(read, undefined, [locale]) : undefined;
      // Before the app is in German: the main language's words, synchronously, with no request.
      expect(title("de")).toBe("Something broke");
      expect(title("en")).toBe("Something broke");
      // The switch waits for the locale's words: read synchronously right after, by a
      // translator and by `bundledWords`, with nothing rendered that reads the namespace.
      await expect(shownBy(active)).resolves.toEqual(SHOWN);
      // Back in English, what loaded stays: an error page in German needs no request.
      expect(title("de")).toBe("Etwas ist kaputt");
      expect(namespacesOn("bundledImports")["fatal"]?.locales.toSorted()).toEqual(["de", "en"]);
      expect(namespacesOn("bundledImports")["fatal"]?.id).toMatch(/:fatal$/u);
    },
    TIMEOUT,
  );

  it(
    "server build: the same words, in the code; a page hints the words that load, and no bundled ones",
    async () => {
      const root = fixtureCopy("ns-bundled");
      const client = await buildApp(root, { name: "client", vite, entry: "src/app.mjs" });
      const run = await buildApp(root, {
        name: "ssr",
        vite,
        ssr: true,
        entry: "src/server.mjs",
        plugin: { clientOutDir: path.relative(root, client.outDir) },
      });
      expect(run.warnings).toEqual([]);
      expect(filesWith(run, "Etwas ist kaputt")).toHaveLength(1);
      await expect(shownBy(await runBuilt(run, "server.js", "bundledApp"))).resolves.toEqual(SHOWN);
      const links: unknown = Reflect.get(globalThis, "bundledLinks");
      if (typeof links !== "function") throw new TypeError("no links");
      const map = readFileSync(clientBuildFile(client.cacheDir, client.outDir), "utf8");
      expect(map).not.toContain(":fatal");
      const ids = Object.values(namespacesOn("bundledImports")).map((found) => found?.id ?? "");
      expect(ids).toHaveLength(2);
      const loads = {
        rel: "preload",
        as: "fetch",
        crossOrigin: "anonymous",
        href: `/${filesWith(client, "Trautes Heim")[0] ?? "?"}`,
      };
      // The bundled words go with the page (below): no file of them is hinted, in any locale.
      expect(Reflect.apply(links, undefined, [{ de: ids }])).toEqual([loads]);
      for (const locale of ["de", "en", "th"]) {
        expect(Reflect.apply(links, undefined, [{}, { locale }])).toEqual([]);
      }
    },
    TIMEOUT,
  );

  it(
    "a page carries its locale's words, compiled messages included: the browser hydrates with no request for them",
    async () => {
      const root = fixtureCopy("ns-bundled");
      const client = await buildApp(root, { name: "client", vite, entry: "src/app.mjs" });
      const server = await buildApp(root, {
        name: "ssr",
        vite,
        ssr: true,
        entry: "src/server.mjs",
        plugin: { clientOutDir: path.relative(root, client.outDir) },
      });
      const dehydrate = await runBuilt(server, "server.js", "bundledState");
      const state = pageState(dehydrate, "de");
      expect(state).toContain("Etwas ist kaputt");
      // The main language's words are in the browser's code: a page in it carries nothing.
      expect(pageState(dehydrate, "en")).not.toMatch(/Something broke|Etwas ist kaputt/u);
      // A process of its own, as a browser is: it has no compiled message the server registered.
      const german = "Versuche es noch einmal, Ada | Etwas ist kaputt";
      expect(hydratedIn(client, state, "de")).toBe(german);
      // With the file of the German words gone, a request for it would fail: none is made.
      rmSync(path.join(client.outDir, filesWith(client, "Etwas ist kaputt")[0] ?? "?"));
      expect(hydratedIn(client, state, "de")).toBe(german);
      // A page that carried nothing, offline: it hydrates all the same, in the main language.
      expect(hydratedIn(client, '{"de":[]}', "de")).toBe("Try again, Ada | Something broke");
    },
    TIMEOUT,
  );

  it(
    "where only the browser reads compiled messages, the page's words are requested, and hinted",
    async () => {
      const root = fixtureCopy("ns-bundled");
      const plugin = { precompile: "client" } as const;
      const client = await buildApp(root, { name: "client", vite, entry: "src/app.mjs", plugin });
      const server = await buildApp(root, {
        name: "ssr",
        vite,
        ssr: true,
        entry: "src/server.mjs",
        plugin: { ...plugin, clientOutDir: path.relative(root, client.outDir) },
      });
      const state = pageState(await runBuilt(server, "server.js", "bundledState"), "de");
      const links: unknown = Reflect.get(globalThis, "bundledLinks");
      if (typeof links !== "function") throw new TypeError("no links");
      const file = filesWith(client, "Etwas ist kaputt")[0] ?? "?";
      // The server has no compiled message to send: the browser loads the file, fetched with
      // the app on a page of that locale, or of a regional one of it.
      const bundled = { rel: "modulepreload", href: `/${file}` };
      expect(Reflect.apply(links, undefined, [{}, { locale: "de" }])).toEqual([bundled]);
      expect(Reflect.apply(links, undefined, [{}, { locale: "de-AT" }])).toEqual([bundled]);
      expect(Reflect.apply(links, undefined, [{}, { locale: "en" }])).toEqual([]);
      expect(Reflect.apply(links, undefined, [{}, { locale: "th" }])).toEqual([]);
      const german = "Versuche es noch einmal, Ada | Etwas ist kaputt";
      expect(hydratedIn(client, state, "de")).toBe(german);
      // Offline, the words the page carried are not enough for a translator (a message has no
      // compiled form): the main language, never a message that cannot be formatted. Read as
      // plain data they are what the page carried, as written.
      rmSync(path.join(client.outDir, file));
      expect(hydratedIn(client, state, "de")).toBe("Try again, Ada | Etwas ist kaputt");
    },
    TIMEOUT,
  );

  it(
    "dev: the server renders every language, and the browser gets them with the import",
    async () => {
      const server = await serveApp(vite, fixtureCopy("ns-bundled"));
      const app: Record<string, unknown> = await server.ssrLoadModule("/src/app.mjs");
      await expect(shownBy(app["show"])).resolves.toEqual(SHOWN);
      const define = await definitionOf(server, "fatal");
      expect(define).toContain("defineBundled(");
      expect(define).not.toContain("import(");
      for (const locale of ["en", "de"]) {
        expect(define).toContain(`/src/locales/${locale}/fatal.ts?typedintl-words`);
      }
    },
    TIMEOUT,
  );

  it(
    "a language file that imports a reader of its own namespace: an error that says why",
    async () => {
      // Where the output keeps the module's `const`, the engine throws before typedintl can.
      const said = /import cycle|before initialization/u;
      const root = fixtureCopy("ns-bundled");
      writeFileSync(
        path.join(root, "src/brand.mjs"),
        'import { bundledWords } from "@typedintl/core/namespace";\nimport fatal from "#locales/fatal";\nexport const brand = bundledWords(fatal).en.title;\n',
      );
      const german = path.join(root, "src/locales/de/fatal.ts");
      writeFileSync(
        german,
        `import { brand } from "../../brand.mjs";\n${readFileSync(german, "utf8").replace('"Etwas ist kaputt"', "brand")}`,
      );
      // A server's code imports every language's file as it evaluates (a browser build loads
      // this one later, when the reader is there).
      const run = await buildApp(root, { name: "server", vite, entry: "src/app.mjs", ssr: true });
      await expect(runBuilt(run, "app.js", "bundledApp")).rejects.toThrow(said);
      const server = await serveApp(vite, root);
      await expect(server.ssrLoadModule("/src/app.mjs")).rejects.toThrow(said);
    },
    TIMEOUT,
  );

  it(
    "dev: an edited file of any language updates what imports it, and is served",
    async () => {
      const root = fixtureCopy("ns-bundled");
      const server = await serveApp(vite, root, { hmr: true });
      await server.ssrLoadModule("/src/app.mjs");
      await definitionOf(server, "fatal");
      await server.transformRequest("/src/locales/de/fatal.ts?typedintl-words");
      for (const [locale, from] of [
        ["de", "Etwas ist kaputt"],
        ["en", "Something broke"],
      ] as const) {
        const file = path.join(root, `src/locales/${locale}/fatal.ts`);
        const sent = nextMessage(server);
        writeFileSync(file, readFileSync(file, "utf8").replace(from, `${locale} edited`));
        server.watcher.emit("change", file);
        // The app's entry accepts no update: the words it read as it evaluated need it run again.
        // oxlint-disable-next-line no-await-in-loop -- One edit after the other.
        expect(await sent).toMatchObject({ type: "full-reload" });
        // oxlint-disable-next-line no-await-in-loop -- As above.
        const app: Record<string, unknown> = await server.ssrLoadModule("/src/app.mjs");
        // oxlint-disable-next-line no-await-in-loop -- As above.
        const shown = await shownBy(app["show"]);
        expect(shown[locale]).toMatchObject({ copy: `${locale} edited` });
      }
    },
    TIMEOUT,
  );

  it(
    "dev: writing or removing the option reloads the page as the other kind",
    async () => {
      const root = fixtureCopy("ns-bundled");
      const server = await serveApp(vite, root, { hmr: true });
      await server.ssrLoadModule("/src/app.mjs");
      expect(await definitionOf(server, "home")).toContain("defineNamespace(");
      const file = path.join(root, "src/locales/en/home.ts");
      const before = readFileSync(file, "utf8");
      for (const [code, made] of [
        [before.replace(" });", " }, { bundled: true });"), "defineBundled("],
        [before, "defineNamespace("],
      ] as const) {
        const sent = reloaded(server);
        writeFileSync(file, code);
        server.watcher.emit("change", file);
        // oxlint-disable-next-line no-await-in-loop -- One edit after the other.
        await sent;
        // oxlint-disable-next-line no-await-in-loop -- As above.
        expect(await definitionOf(server, "home")).toContain(made);
        // oxlint-disable-next-line no-await-in-loop -- As above.
        const app: Record<string, unknown> = await server.ssrLoadModule("/src/app.mjs");
        // oxlint-disable-next-line no-await-in-loop -- As above.
        await expect(shownBy(app["show"])).resolves.toEqual(SHOWN);
      }
    },
    TIMEOUT,
  );
});

describe.skipIf(!existsSync(coreDist)).each(MAJORS)("%s: build --watch", (vite) => {
  it.each([
    ["lazy, bundled, lazy", [false, true, false]],
    ["bundled, lazy, bundled", [true, false, true]],
  ] as const)(
    "writing and removing the option rebuilds the namespace as the other kind: %s",
    async (_name, kinds) => {
      const root = fixtureCopy("ns-bundled");
      const file = path.join(root, "src/locales/en/home.ts");
      const lazy = readFileSync(file, "utf8");
      const write = (bundled: boolean) => (): void => {
        writeFileSync(file, bundled ? lazy.replace(" });", " }, { bundled: true });") : lazy);
      };
      write(kinds[0])();
      const next = await watchApp(root, { name: "watch", vite, entry: "src/app.mjs" });
      for (const [at, bundled] of kinds.entries()) {
        // oxlint-disable-next-line no-await-in-loop -- One edit after the other.
        const run = await next(at === 0 ? undefined : write(bundled), file);
        const words = filesWith(run, "Trautes Heim");
        expect(words).toHaveLength(1);
        // Bundled: a chunk of code the active locale loads. Not bundled: a words file.
        expect(/^assets\/.+\.js$/u.test(words[0] ?? "")).toBe(bundled);
        expect(filesWith(run, "Home sweet home")[0] === "app.js").toBe(bundled);
        expect(wordsFileRe("de").test(words[0] ?? "")).toBe(!bundled);
        // The route starts the namespace where it loads, and hints its words file.
        expect(run.files.get("app.js")?.includes("preloadNamespaces([")).toBe(!bundled);
        // oxlint-disable-next-line no-await-in-loop -- As above.
        await expect(shownBy(await runBuilt(run, "app.js", "bundledActive"))).resolves.toEqual(
          SHOWN,
        );
      }
    },
    TIMEOUT,
  );

  it.each([
    ["bundled", "fatal", "Etwas ist kaputt"],
    ["loaded", "home", "Trautes Heim"],
  ] as const)(
    "removing a language file, and writing it back alone, rebuilds without and with its words: %s",
    async (_kind, name, text) => {
      const root = fixtureCopy("ns-bundled");
      const next = await watchApp(root, { name: "watch", vite, entry: "src/app.mjs" });
      const file = path.join(root, `src/locales/de/${name}.ts`);
      const words = readFileSync(file, "utf8");
      expect(filesWith(await next(), text)).toHaveLength(1);
      // The watcher has the file once it reports an edit of it: a removal before is never reported.
      const same = await next(() => {
        writeFileSync(file, words);
      }, file);
      expect(filesWith(same, text)).toHaveLength(1);
      const without = await next(() => {
        rmSync(file, { force: true });
      }, file);
      expect(filesWith(without, text)).toEqual([]);
      // The build says which language it lacks.
      expect(without.warnings).toContainEqual(
        expect.stringContaining(`src/locales/de/${name}.ts was removed`),
      );
      // Written back alone, as a branch switch does: no module imports it now, and the build
      // still watches it.
      const again = await next(() => {
        writeFileSync(file, words);
      }, file);
      expect(filesWith(again, text)).toHaveLength(1);
      expect(again.warnings).toEqual([]);
    },
    TIMEOUT,
  );
});

/**
 * The app with main-language files that read another module's value inline (a product name, a shared
 * label), one bundled and one that loads: the build cannot see those strings.
 */
function withImportedValues(): string {
  const root = fixtureCopy("ns-bundled");
  const files = {
    "src/copy.ts": `export const BROKE = "Something broke";\nexport const HOME = "Home sweet home";\n`,
    "src/locales/en/fatal.ts": `import { defineMessages } from "@typedintl/core";
import { BROKE } from "../../copy.ts";

export default defineMessages(
  { title: BROKE, retry: "Try again, {name}", fallback: "(no words)" },
  { bundled: true },
);
`,
    "src/locales/en/home.ts": `import { defineMessages } from "@typedintl/core";
import { HOME } from "../../copy.ts";

export default defineMessages({ title: HOME });
`,
  };
  for (const [file, code] of Object.entries(files)) writeFileSync(path.join(root, file), code);
  return root;
}

describe.skipIf(!existsSync(coreDist)).each(MAJORS)("%s: words another module holds", (vite) => {
  it.each([true, "client", false] as const)(
    "precompile %s: the builds and the dev server show them",
    async (precompile) => {
      const root = withImportedValues();
      const plugin = { precompile };
      const client = await buildApp(root, { name: "client", vite, entry: "src/app.mjs", plugin });
      await expect(shownBy(await runBuilt(client, "app.js", "bundledActive"))).resolves.toEqual(
        SHOWN,
      );
      const server = await buildApp(root, {
        name: "ssr",
        vite,
        ssr: true,
        entry: "src/server.mjs",
        plugin,
      });
      await expect(shownBy(await runBuilt(server, "server.js", "bundledApp"))).resolves.toEqual(
        SHOWN,
      );
      const dev = await serveApp(vite, withImportedValues(), { plugin });
      const app: Record<string, unknown> = await dev.ssrLoadModule("/src/app.mjs");
      await expect(shownBy(app["show"])).resolves.toEqual(SHOWN);
      expect(await definitionOf(dev, "fatal")).toContain("defineBundled(");
    },
    TIMEOUT,
  );

  it(
    "dev: an edit of that module shows",
    async () => {
      const root = withImportedValues();
      const server = await serveApp(vite, root, { hmr: true });
      const before: Record<string, unknown> = await server.ssrLoadModule("/src/app.mjs");
      await expect(shownBy(before["show"])).resolves.toEqual(SHOWN);
      const file = path.join(root, "src/copy.ts");
      writeFileSync(
        file,
        readFileSync(file, "utf8")
          .replace(SHOWN.en.copy, "All broken")
          .replace("Home sweet home", "My home"),
      );
      server.watcher.emit("change", file);
      const shown = async (): Promise<unknown> => {
        const app: Record<string, unknown> = await server.ssrLoadModule("/src/app.mjs");
        return (await shownBy(app["show"]))["en"];
      };
      await expect.poll(shown, { timeout: 20_000, interval: 200 }).toEqual({
        ...SHOWN.en,
        copy: "All broken",
        route: "My home | Try again, {name}",
      });
    },
    TIMEOUT,
  );
});

/** The module id a `/@id/` URL names. */
const idOf = (url: string | undefined): string => (url ?? "").replace("/@id/__x00__", "\0");

/** The definition module the browser's import of `#locales/<name>` reaches. */
async function definitionOf(server: ViteDevServer, name: string): Promise<string> {
  const app = (await server.transformRequest("/src/app.mjs"))?.code ?? "";
  const use = new RegExp(String.raw`"(/@id/__x00__typedintl-ns:[^"]*/${name}\.ts[^"]*)"`, "u").exec(
    app,
  );
  const started = (await server.transformRequest(idOf(use?.[1])))?.code ?? "";
  const define = /"(\/@id\/__x00__typedintl-def:[^"]+)"/u.exec(started);
  return (await server.transformRequest(idOf(define?.[1])))?.code ?? "";
}

/** Resolves with the next payload the dev server sends to browsers. */
function nextMessage(server: ViteDevServer): Promise<unknown> {
  return new Promise((resolve) => {
    const spy = vi.spyOn(server.ws, "send").mockImplementation((payload: unknown) => {
      spy.mockRestore();
      resolve(payload);
    });
  });
}

/** Resolves once the dev server told browsers to reload the page. */
function reloaded(server: ViteDevServer): Promise<void> {
  return new Promise((resolve) => {
    const spy = vi.spyOn(server.ws, "send").mockImplementation((payload: unknown) => {
      if (JSON.stringify(payload).includes("full-reload")) {
        spy.mockRestore();
        resolve();
      }
    });
  });
}

/** Runs the app under plain Node.js, with the register hook or without. */
const runNode = (hook: boolean, cwd = fixtureCopy("ns-bundled")) =>
  spawnSync(
    process.execPath,
    [...(hook ? ["--import", pathToFileURL(register).href] : []), "src/node.mjs", "de", "th", "en"],
    { cwd, encoding: "utf8", timeout: 30_000 },
  );

describe.skipIf(!existsSync(register))("node: a bundled namespace", () => {
  it("with the hook: every language's words", () => {
    const { stdout, stderr } = runNode(true);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual(SHOWN);
  }, 40_000);

  it("with the hook: words another module holds", () => {
    const { stdout, stderr } = runNode(true, withImportedValues());
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual(SHOWN);
  }, 40_000);

  it("without it: an error that says why, not the main language alone", () => {
    const { status, stderr } = runNode(false);
    expect(status).not.toBe(0);
    expect(stderr).toContain("was not compiled with every locale's words");
  }, 40_000);
});
