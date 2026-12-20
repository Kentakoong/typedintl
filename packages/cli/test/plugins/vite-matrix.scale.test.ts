import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppBuild,
  buildApp,
  closeServers,
  coreDist,
  filesMatching,
  filesWith,
  fixtureCopy,
  type NamespaceInfo,
  namespacesOn,
  serveApp,
  type ViteName,
  workspaceCopy,
  wordsChunkRe,
} from "../helpers/namespace-build.js";

// The plugin in every mode an app runs it, on each Vite major: production builds for the browser
// and for the server, `vite dev` (server rendering through `ssrLoadModule`, and the browser's
// transforms), hot updates of language files, and the runtime behaviours that ride on them
// (hydration, `React.lazy` hoisting, the chunk map, sparse locales). Each run checks that an import
// of a namespace module became a handle with a real id and a loader per locale, and that a
// non-default locale renders its own words. What other files cover already:
//
// - vite-namespaces.test.ts: Vite 8 client builds of vite-ns-app (grouping, hoisting of lazy
//   routes, chunk map and cold preload hints) and of vite-ns-workspace; Vite 8 dev definitions.
// - vite-namespaces-majors.scale.test.ts: Vite 6 and 7 client builds of vite-ns-app.
// - vite-serve.test.ts: dev SSR and the browser's transforms of vite-ns-app on Vite 6, 7 and 8.
// - locale-imports.test.ts: a browser run of the Vite 8 client build loads one locale's chunks.

const MAJORS = ["vite", "vite7", "vite6"] as const satisfies readonly ViteName[];

afterEach(closeServers, 120_000);
const TIMEOUT = 180_000;
const browserRun = path.join(import.meta.dirname, "../helpers/browser-run.mjs");

/** vite-ns-app's renders: German, and English. */
const APP = {
  de: "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
  en: "Hello Ada | Your account | Sign out",
};
/** vite-ns-workspace's renders: the app's words, the kit's and the kit's own code's. */
const SIGNUP = {
  de: "Registrieren | E-Mail-Adresse | Gib deine E-Mail-Adresse ein",
  en: "Sign up | Email address | Enter your email",
};
/** vite-ns-react's words in each locale: Thai has no `account` namespace (English). */
const WORDS = {
  de: "Hallo Ada | Dein Warenkorb | Summe 12 | Dein Konto",
  th: "สวัสดี Ada | ตะกร้าของคุณ | รวม 12 | Your account",
  en: "Hello Ada | Your cart | Total 12 | Your account",
};

/** A renderer a fixture put on `globalThis[name]`. */
function renderer(name: string): (locale: string, page?: string) => Promise<unknown> {
  const value: unknown = Reflect.get(globalThis, name);
  if (typeof value !== "function") throw new TypeError(`no renderer on globalThis.${name}`);
  return async (...args) => {
    const out: unknown = await Reflect.apply(value, undefined, args);
    return out;
  };
}

/** Runs a built entry (its side effects put the fixture's renderer on `globalThis`). */
async function runEntry(run: AppBuild, entry: string): Promise<Record<string, unknown>> {
  const module: unknown = await import(pathToFileURL(path.join(run.outDir, entry)).href);
  return typeof module === "object" && module !== null ? { ...module } : {};
}

/** vite-ns-app's entry ran: its namespace is a handle, and it renders German and English. */
async function expectApp(): Promise<void> {
  const common = namespacesOn("pageNamespaces")["common"];
  expect(common?.id).toMatch(/^[^#].*:common$/u);
  expect(common?.locales).toEqual(["de", "en"]);
  const render = renderer("renderPage");
  await expect(render("de", "checkout")).resolves.toBe(APP.de);
  await expect(render("en", "account")).resolves.toBe(APP.en);
}

/** vite-ns-workspace's entry ran: the app's and the kit's namespaces are handles. */
async function expectSignup(): Promise<void> {
  const found = namespacesOn("signupNamespaces");
  expect(found["home"]).toEqual({ id: "apps/web:home", locales: ["de", "en"] });
  expect(found["forms"]).toEqual({ id: "packages/kit:forms", locales: ["de", "en"] });
  expect(found["emailField"]).toEqual(found["forms"]);
  const render = renderer("renderSignup");
  await expect(render("de")).resolves.toBe(SIGNUP.de);
  await expect(render("en")).resolves.toBe(SIGNUP.en);
}

/** The modules namespace imports became in served browser code (their `/@id/` URLs). */
const NAMESPACE_URL_RE = /["'](\/@id\/__x00__typedintl-ns:[^"']+)["']/gu;
const DEFINE_URL_RE = /["'](\/@id\/__x00__typedintl-def:[^"']+)["']/u;
const DEFINE_RE = /defineNamespace\("([^"]+)"/u;
const LOADER_RE = /^\s*"([\w-]+)": \(\) => import\(/gmu;
/** The module id a `/@id/` URL names. */
const idOf = (url: string): string => url.replace("/@id/__x00__", "\0");

/** Each namespace an import in served browser code became: its definition's id and loaders. */
async function servedNamespaces(server: ViteDevServer, url: string): Promise<NamespaceInfo[]> {
  const code = (await server.transformRequest(url))?.code ?? "";
  const uses = [...new Set([...code.matchAll(NAMESPACE_URL_RE)].map((match) => match[1] ?? ""))];
  return Promise.all(
    uses.map(async (use) => {
      const started = (await server.transformRequest(idOf(use)))?.code ?? "";
      const define = DEFINE_URL_RE.exec(started)?.[1] ?? "";
      const defined = (await server.transformRequest(idOf(define)))?.code ?? "";
      return {
        id: DEFINE_RE.exec(defined)?.[1] ?? "",
        locales: [...defined.matchAll(LOADER_RE)].map((match) => match[1] ?? "").toSorted(),
      };
    }),
  );
}

describe.skipIf(!existsSync(coreDist)).each(MAJORS)("%s: an app (vite-ns-app)", (vite) => {
  it(
    "server build: the namespaces are handles, and German renders",
    async () => {
      const run = await buildApp(fixtureCopy("vite-ns-app"), { name: "ssr", vite, ssr: true });
      expect(run.warnings).toEqual([]);
      // The server bundle loads each locale's words on demand too: none in its entry.
      expect(run.files.get("main.js")).not.toContain("Zur Kasse gehen");
      await runEntry(run, "main.js");
      await expectApp();
    },
    TIMEOUT,
  );
});

describe.skipIf(!existsSync(coreDist)).each(MAJORS)(
  "%s: a workspace package (vite-ns-workspace)",
  (vite) => {
    it(
      "client build: the app's and the kit's namespaces are handles, and German renders",
      async () => {
        const top = workspaceCopy();
        const run = await buildApp(path.join(top, "apps/web"), { name: "client", vite }, top);
        expect(run.warnings).toEqual([]);
        // The kit's words are grouped like the app's: one chunk per locale, not the entry.
        expect(filesWith(run, "E-Mail-Adresse")).toHaveLength(1);
        expect(filesWith(run, "E-Mail-Adresse")[0]).toMatch(wordsChunkRe("de"));
        await runEntry(run, "main.js");
        await expectSignup();
      },
      TIMEOUT,
    );

    it(
      "server build: the kit is bundled, its namespaces are handles, and German renders",
      async () => {
        const top = workspaceCopy();
        const run = await buildApp(
          path.join(top, "apps/web"),
          { name: "ssr", vite, ssr: true },
          top,
        );
        expect(run.warnings).toEqual([]);
        expect(run.files.get("main.js")).not.toContain("E-Mail-Adresse");
        await runEntry(run, "main.js");
        await expectSignup();
      },
      TIMEOUT,
    );

    it(
      "dev SSR: the app's and the kit's namespaces are handles, and German renders",
      async () => {
        const server = await serveApp(vite, path.join(workspaceCopy(), "apps/web"));
        // The entry exports nothing: it hands its renderer over on globalThis.
        expect(Object.keys(await server.ssrLoadModule("/src/main.ts"))).toEqual([]);
        await expectSignup();
      },
      TIMEOUT,
    );

    it(
      "dev client: the app's, the kit's and the kit's own imports are namespaces per locale",
      async () => {
        const top = workspaceCopy();
        const server = await serveApp(vite, path.join(top, "apps/web"));
        const main = await servedNamespaces(server, "/src/main.ts");
        expect(main.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
          { id: "apps/web:home", locales: ["de", "en"] },
          { id: "packages/kit:forms", locales: ["de", "en"] },
        ]);
        // The kit's own code, served from outside the app's root.
        const kit = `/@fs${path.join(top, "packages/kit/src/email-field.ts").replaceAll("\\", "/")}`;
        await expect(servedNamespaces(server, kit)).resolves.toEqual([
          { id: "packages/kit:forms", locales: ["de", "en"] },
        ]);
      },
      TIMEOUT,
    );
  },
);

/**
 * A build's warnings, without the bundler's notes on React's `"use client"` directives (the
 * provider's module starts with one: no client components here).
 */
const ownWarnings = (run: AppBuild): string[] =>
  run.warnings.filter((warning) => !/module level directive/iu.test(warning));

/** Marks every words chunk of a build: evaluating one records its file on `globalThis`. */
function markWordsChunks(run: AppBuild): void {
  const words = ["de", "en", "th"].map((locale) => wordsChunkRe(locale));
  // Not the runtime chunk Vite 6 and 7 split out (`typedintl-runtime-<hash>.js`).
  for (const file of filesMatching(run, /typedintl-/u).filter((name) =>
    words.some((re) => re.test(name)),
  )) {
    appendFileSync(
      path.join(run.outDir, file),
      `\n(globalThis.__typedintlLoadedChunks ??= []).push(${JSON.stringify(file)});\n`,
    );
  }
}

interface BrowserRun {
  readonly hydrated: { readonly errors: readonly string[]; readonly text: string };
  readonly switched: readonly string[];
  readonly loaded: readonly string[];
}

const isBrowserRun = (value: unknown): value is BrowserRun =>
  typeof value === "object" && value !== null && "hydrated" in value && "switched" in value;

/** Runs a client bundle in a jsdom process of its own (see helpers/browser-run.mjs). */
function inBrowser(bundle: string, job: object): BrowserRun {
  const file = `${bundle}.job.json`;
  writeFileSync(file, JSON.stringify(job));
  const result = spawnSync(process.execPath, [browserRun, bundle, file], {
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.status !== 0) throw new Error(`browser run failed:\n${result.stderr}`);
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isBrowserRun(parsed)) throw new TypeError(`not a browser run: ${result.stdout}`);
  return parsed;
}

interface RenderedPage {
  readonly html: string;
  readonly state: Readonly<Record<string, readonly string[]>>;
}

const isRenderedPage = (value: unknown): value is RenderedPage =>
  typeof value === "object" && value !== null && "html" in value && "state" in value;

/** A server entry's `renderPage` (vite-ns-react). */
async function renderPage(
  server: Record<string, unknown>,
  locale: string,
  page: string,
): Promise<RenderedPage> {
  const render = server["renderPage"];
  if (typeof render !== "function") throw new TypeError("no renderPage");
  const page$: unknown = await Reflect.apply(render, undefined, [locale, page]);
  if (!isRenderedPage(page$)) throw new TypeError("renderPage returned no page");
  return page$;
}

/** The namespace names of a dehydrated state (ids end in `:<name>`). */
const namesOf = (state: RenderedPage["state"], locale: string): string[] =>
  (state[locale] ?? []).map((id) => id.replace(/^.*:/u, "")).toSorted();

/** The words a server entry's `words` renders in each locale, one instance switching. */
async function switchWords(server: Record<string, unknown>): Promise<string[]> {
  const create = server["createI18n"];
  const words = server["words"];
  if (typeof create !== "function" || typeof words !== "function") throw new TypeError("no words");
  const i18n: unknown = Reflect.apply(create, undefined, []);
  const out: string[] = [];
  for (const locale of ["de", "th", "en"]) {
    // oxlint-disable-next-line no-await-in-loop -- One locale after the other, as a user switches.
    out.push(String(await Reflect.apply(words, undefined, [i18n, locale])));
  }
  return out;
}

describe.skipIf(!existsSync(coreDist)).each(MAJORS)(
  "%s: runtime behaviours (vite-ns-react)",
  (vite) => {
    it(
      "builds: server render, then hydration in a browser without a mismatch, React.lazy hoisted",
      async () => {
        const root = fixtureCopy("vite-ns-react");
        const client = await buildApp(root, {
          name: "client",
          vite,
          entry: "src/entry-client.ts",
        });
        const server = await buildApp(root, {
          name: "server",
          vite,
          ssr: true,
          entry: "src/entry-server.ts",
          plugin: { clientOutDir: path.relative(root, client.outDir) },
        });
        expect(ownWarnings(client)).toEqual([]);
        expect(ownWarnings(server)).toEqual([]);

        // React.lazy's import() starts its page's words in the same expression: they load with
        // the page's chunk, not after it ran.
        const entry = client.files.get("entry-client.js") ?? "";
        for (const page of ["cart", "account"]) {
          const lazy = entry
            .split("\n")
            .filter((line) => line.includes(`import("./assets/${page}-`));
          expect(lazy).toHaveLength(1);
          expect(lazy[0]).toMatch(
            /\blazy\)?\((?:async )?\(\) => \(preloadNamespaces\(\[[^\]]+\]\), /u,
          );
        }
        // Each locale's words of a page are one chunk of that locale; Thai has none for account.
        expect(filesWith(client, "Dein Warenkorb")[0]).toMatch(wordsChunkRe("de"));
        expect(filesWith(client, "ตะกร้าของคุณ")[0]).toMatch(wordsChunkRe("th"));
        expect(filesMatching(client, wordsChunkRe("th"))).toHaveLength(2);

        // The server: handles per locale, the page's HTML in German, and what it rendered with.
        const built = await runEntry(server, "entry-server.js");
        const namespaces = built["namespaces"];
        if (typeof namespaces !== "function") throw new TypeError("no namespaces()");
        const found: unknown = Reflect.apply(namespaces, undefined, []);
        expect(found).toMatchObject({
          account: { locales: ["de", "en"] },
          cart: { locales: ["de", "en", "th"] },
          shell: { locales: ["de", "en", "th"] },
        });
        await expect(switchWords(built)).resolves.toEqual([WORDS.de, WORDS.th, WORDS.en]);
        const rendered = await renderPage(built, "de", "cart");
        expect(rendered.html).toContain("Dein Warenkorb");
        expect(namesOf(rendered.state, "de")).toEqual(["cart", "shell"]);

        // A cold server's preload hints for the page's chunk: the page's German words.
        const links = built["namespacePreloadLinks"];
        if (typeof links !== "function") throw new TypeError("no namespacePreloadLinks");
        const cartChunk = filesMatching(client, /^assets\/cart-[\w-]+\.js$/u)[0] ?? "";
        expect(
          Reflect.apply(links, undefined, [{}, { code: [`/${cartChunk}`], locale: "de" }]),
        ).toEqual([
          { rel: "modulepreload", href: `/${filesWith(client, "Dein Warenkorb")[0] ?? "?"}` },
        ]);
        // With the entry's chunk (the app's root renders the shell): the shell's words too.
        expect(
          Reflect.apply(links, undefined, [
            {},
            { code: ["/entry-client.js", `/${cartChunk}`], locale: "de" },
          ]),
        ).toEqual([
          { rel: "modulepreload", href: `/${filesWith(client, "Hallo")[0] ?? "?"}` },
          { rel: "modulepreload", href: `/${filesWith(client, "Dein Warenkorb")[0] ?? "?"}` },
        ]);

        // The browser: loads what the server recorded, hydrates without a mismatch.
        markWordsChunks(client);
        const browser = inBrowser(path.join(client.outDir, "entry-client.js"), {
          ...rendered,
          locale: "de",
          page: "cart",
          switchLocales: ["de", "th", "en"],
        });
        expect(browser.hydrated.errors).toEqual([]);
        expect(browser.hydrated.text).toBe("Hallo AdaDein WarenkorbSumme 12");
        // Only German words loaded for it.
        expect(browser.loaded.length).toBeGreaterThan(0);
        expect(browser.loaded.filter((file) => !wordsChunkRe("de").test(file))).toEqual([]);
        expect(browser.switched).toEqual([WORDS.de, WORDS.th, WORDS.en]);
      },
      TIMEOUT,
    );

    it(
      "builds: a sparse locale's page hydrates with the fallback's words",
      async () => {
        const root = fixtureCopy("vite-ns-react");
        const client = await buildApp(root, { name: "client", vite, entry: "src/entry-client.ts" });
        const server = await buildApp(root, {
          name: "server",
          vite,
          ssr: true,
          entry: "src/entry-server.ts",
        });
        const built = await runEntry(server, "entry-server.js");
        const rendered = await renderPage(built, "th", "account");
        expect(rendered.html).toContain("Your account");
        // Thai has no account namespace: the server also records the English one it rendered.
        expect(namesOf(rendered.state, "th")).toEqual(["account", "shell"]);
        expect(namesOf(rendered.state, "en")).toEqual(["account"]);
        const browser = inBrowser(path.join(client.outDir, "entry-client.js"), {
          ...rendered,
          locale: "th",
          page: "account",
          switchLocales: [],
        });
        expect(browser.hydrated.errors).toEqual([]);
        expect(browser.hydrated.text).toBe("สวัสดี AdaYour account");
      },
      TIMEOUT,
    );

    it(
      "dev SSR: handles per locale, a lazy page in German, locale switches and the fallback",
      async () => {
        const server = await serveApp(vite, fixtureCopy("vite-ns-react"));
        const entry: Record<string, unknown> = await server.ssrLoadModule("/src/entry-server.ts");
        const namespaces = entry["namespaces"];
        if (typeof namespaces !== "function") throw new TypeError("no namespaces()");
        const found: unknown = Reflect.apply(namespaces, undefined, []);
        expect(found).toMatchObject({
          account: { locales: ["de", "en"] },
          cart: { locales: ["de", "en", "th"] },
        });
        expect(JSON.stringify(found)).toMatch(/"id":"[^#"][^"]*:account"/u);
        await expect(switchWords(entry)).resolves.toEqual([WORDS.de, WORDS.th, WORDS.en]);
        const rendered = await renderPage(entry, "de", "cart");
        expect(rendered.html).toContain("Hallo Ada");
        expect(rendered.html).toContain("Summe 12");
        expect(namesOf(rendered.state, "de")).toEqual(["cart", "shell"]);
      },
      TIMEOUT,
    );

    it(
      "dev client: each page's import is a namespace with a loader per locale it has, hoisted",
      async () => {
        const server = await serveApp(vite, fixtureCopy("vite-ns-react"));
        const [cart] = await servedNamespaces(server, "/src/pages/cart.ts");
        expect(cart?.id).toMatch(/:cart$/u);
        expect(cart?.locales).toEqual(["de", "en", "th"]);
        const [account] = await servedNamespaces(server, "/src/pages/account.ts");
        expect(account?.locales).toEqual(["de", "en"]);
        // Each page's import() is hoisted, as in a build: its words load with its code, not
        // after it rendered ("started loading during render").
        expect((await server.transformRequest("/src/app.ts"))?.code).toMatch(
          /lazy\(\(\) => \(__typedintl_preload\(\[__typedintl_ns\d\]\), import\("\/src\/pages\/cart\.ts"\)\)\)/u,
        );
      },
      TIMEOUT,
    );
  },
);

/** Resolves with the next payload the dev server sends to browsers. */
function nextMessage(server: ViteDevServer): Promise<unknown> {
  return new Promise((resolve) => {
    const spy = vi.spyOn(server.ws, "send").mockImplementation((payload: unknown) => {
      spy.mockRestore();
      resolve(payload);
    });
  });
}

describe.skipIf(!existsSync(coreDist)).each(MAJORS)("%s: hot updates (vite-ns-app)", (vite) => {
  it(
    "an edited language file updates its namespace in place, and serves the new words",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const server = await serveApp(vite, root, { hmr: true });
      await server.ssrLoadModule("/src/main.ts");
      await expect(renderer("renderPage")("de", "checkout")).resolves.toBe(APP.de);
      // The browser has the route, its namespace and the German words.
      const [served] = await servedNamespaces(server, "/src/routes/checkout.ts");
      expect(served?.locales).toEqual(["de", "en"]);
      // The URL the definition's German loader imports (each locale's words under their own).
      const words = "/src/locales/de/checkout.ts?typedintl-words";
      await server.transformRequest(words);

      const file = path.join(root, "src/locales/de/checkout.ts");
      const sent = nextMessage(server);
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace("Zur Kasse gehen", "Zur Kasse wechseln"),
      );
      server.watcher.emit("change", file);
      // A hot update whose boundary is the namespace's definition: no page reload.
      const message = await sent;
      expect(message).toMatchObject({ type: "update" });
      expect(JSON.stringify(message)).toContain("typedintl-def");
      // The browser gets the new words; the server renders them on the next request.
      expect((await server.transformRequest(words))?.code).toContain("Zur Kasse wechseln");
      await server.ssrLoadModule("/src/main.ts");
      await expect(renderer("renderPage")("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse wechseln | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it(
    "an added namespace is a namespace at once: the page reloads and its words are served",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const server = await serveApp(vite, root, { hmr: true });
      await server.ssrLoadModule("/src/main.ts");
      const reloaded = nextMessage(server);
      writeFileSync(
        path.join(root, "src/locales/de/orders.ts"),
        'import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages({ title: "Bestellungen" });\n',
      );
      const added = path.join(root, "src/locales/en/orders.ts");
      writeFileSync(
        added,
        'import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages({ title: "Orders" });\n',
      );
      writeFileSync(
        path.join(root, "src/routes/orders.ts"),
        [
          'import orders from "#locales/orders";',
          'import { i18n } from "../i18n";',
          "",
          'export async function render(locale: "en" | "de"): Promise<string> {',
          "  await i18n.intl.setLocale(locale);",
          "  await i18n.intl.loadNamespace(orders);",
          '  return i18n.intl.t.scope(orders)("title");',
          "}",
          "",
        ].join("\n"),
      );
      server.watcher.emit("add", added);
      await expect(reloaded).resolves.toEqual({ type: "full-reload" });
      const [served] = await servedNamespaces(server, "/src/routes/orders.ts");
      expect(served?.id).toMatch(/:orders$/u);
      expect(served?.locales).toEqual(["de", "en"]);
      const route: Record<string, unknown> = await server.ssrLoadModule("/src/routes/orders.ts");
      const render = route["render"];
      if (typeof render !== "function") throw new TypeError("no render");
      await expect(Reflect.apply(render, undefined, ["de"])).resolves.toBe("Bestellungen");
    },
    TIMEOUT,
  );
});
