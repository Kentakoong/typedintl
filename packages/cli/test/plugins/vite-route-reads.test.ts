import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { namespaceId } from "../../src/plugins/namespace-index.js";
import {
  buildApp,
  coreDist,
  fixtureCopy,
  fixtures,
  runBuilt,
  serveApp,
} from "../helpers/namespace-build.js";

// Routes that read namespaces outside components (vite-ns-routes): a TanStack root and page whose
// `head` and `loader` translate, and a React Router route module whose `loader` and `meta` do.
// None preloads anything. In every mode the plugin runs in, those reads render words in the
// route's locale, the request's namespace set records them (the page sends them), and a route's
// component words are left to `useTranslations`. Vitest: vitest-envs.scale.test.ts.

const TIMEOUT = 120_000;
const repository = path.join(fixtures, "../../../..");
const stubs = (root: string) => ({
  "@tanstack/react-router": path.join(root, "src/stub/tanstack.ts"),
  "react-router": path.join(root, "src/stub/react-router.ts"),
});
const PAGES = {
  de: "Eckladen | Kasse | Versand in 2 Tagen | Deine Bestellungen | 3 Bestellungen",
  en: "Corner shop | Checkout | Ships in 2 days | Your orders | 3 orders",
};

interface Rendered {
  readonly page: string;
  readonly sent: Readonly<Record<string, readonly string[]>>;
}
type RenderRoutes = (locale: "en" | "de") => Promise<Rendered>;

const isRender = (value: unknown): value is RenderRoutes => typeof value === "function";

/** The ids of the namespaces of `root`, by name. */
const idsOf = (root: string) => {
  const id = (name: string): string => namespaceId({ root, workspaceRoot: repository }, name);
  return {
    common: id("common"),
    checkout: id("checkout"),
    account: id("account"),
    orders: id("orders"),
  };
};

/** The line of a bundle that defines `name` (a namespace handle). */
const definitionOf = (code: string, name = ""): string =>
  code.split("\n").find((line) => line.includes(`${name} = `)) ?? "";

/** What a set sent, each locale's ids sorted (routes load side by side, in no set order). */
const sorted = (sent: Rendered["sent"]) =>
  Object.fromEntries(Object.entries(sent).map(([locale, ids]) => [locale, ids.toSorted()]));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Renders each locale (German first, on a cold app), with no warning of a read before its load. */
async function renderBoth(render: RenderRoutes): Promise<Record<"de" | "en", Rendered>> {
  const warn = vi.spyOn(console, "warn");
  const de = await render("de");
  const en = await render("en");
  expect(warn).not.toHaveBeenCalled();
  return { de, en };
}

describe.skipIf(!existsSync(coreDist))("a route's reads outside components (vite.build)", () => {
  it(
    "server build: the head, the loaders and meta render words, and the set sends the route's",
    async () => {
      const root = fixtureCopy("vite-ns-routes");
      const run = await buildApp(root, {
        name: "server",
        entry: "src/server.ts",
        ssr: true,
        alias: stubs(root),
      });
      const render = await runBuilt(run, "server.js", "renderRoutes");
      if (!isRender(render)) throw new TypeError("no renderer");
      const { de, en } = await renderBoth(render);
      expect(de.page).toBe(PAGES.de);
      expect(en.page).toBe(PAGES.en);
      const ids = idsOf(root);
      // What the routes read: the browser loads them before it hydrates. Not the component's.
      expect(sorted(de.sent)).toEqual({ de: [ids.checkout, ids.common] });
    },
    TIMEOUT,
  );

  it(
    "browser build: the route gets its reads, its component's words only to start",
    async () => {
      const root = fixtureCopy("vite-ns-routes");
      const run = await buildApp(root, {
        name: "client",
        entry: "src/server.ts",
        alias: stubs(root),
      });
      const entry = run.files.get("server.js") ?? "";
      // `__typedintl_routeReads(Route, { loader: [checkout], head: [checkout] }, [files.group("...")])`,
      // with the handles' local names: each option waits for its own.
      const call =
        /routeReads\(Route\$?\d*,\s*\{\s*loader:\s*\[([\w$]+)\],\s*head:\s*\[[\w$]+\]\s*\},\s*\[[\w$]+\.group\("typedintl-\*-(\w+)"\)\]\)/u.exec(
          entry,
        );
      expect(call).not.toBeNull();
      const ids = idsOf(root);
      expect(definitionOf(entry, call?.[1])).toContain(JSON.stringify(ids.checkout));
      // Its component's words are named by their words file, not by a definition.
      expect(run.files.get(`assets/typedintl-de-${call?.[2] ?? "?"}.json`)).toContain(
        JSON.stringify(ids.account),
      );
      // React Router: the browser's own loader is wrapped; its server loader is not in it.
      expect(entry).toMatch(/withReads\(clientLoader, \[[\w$]+\]\)/u);
      expect(entry).not.toMatch(/withReads\(loader,/u);
      const render = await runBuilt(run, "server.js", "renderRoutes");
      if (!isRender(render)) throw new TypeError("no renderer");
      const { de, en } = await renderBoth(render);
      expect(de.page).toBe(PAGES.de);
      expect(en.page).toBe(PAGES.en);
    },
    TIMEOUT,
  );
});

describe.skipIf(!existsSync(coreDist))("a route's reads outside components (vite dev)", () => {
  it(
    "server rendering renders words, and the browser's code gets the same reads",
    async () => {
      const root = fixtureCopy("vite-ns-routes");
      const alias = stubs(root);
      // `TYPEDINTL_DEBUG_ROUTES`: each route's reads, by option, in Vite's log.
      vi.stubEnv("TYPEDINTL_DEBUG_ROUTES", "1");
      const logged: string[] = [];
      const customLogger = {
        info: (message: string) => logged.push(message),
        warn: () => undefined,
        warnOnce: () => undefined,
        error: () => undefined,
        clearScreen: () => undefined,
        hasErrorLogged: () => false,
        hasWarned: false,
      };
      const server = await serveApp("vite", root, {
        plugins: [{ name: "test:stubs", config: () => ({ resolve: { alias }, customLogger }) }],
      });
      const module = await server.ssrLoadModule("/src/server.ts");
      const render: unknown = module["render"];
      if (!isRender(render)) throw new TypeError("no renderer");
      const { de, en } = await renderBoth(render);
      expect(de.page).toBe(PAGES.de);
      expect(en.page).toBe(PAGES.en);
      const ids = idsOf(root);
      expect(sorted(de.sent)).toEqual({ de: [ids.checkout, ids.common] });

      const client = await server.environments.client.transformRequest("/src/routes/checkout.ts");
      expect(client?.code).toMatch(
        /__typedintl_routeReads\(Route, \{ loader: \[__typedintl_ns\d\], head: \[__typedintl_ns\d\] \}, \[__typedintl_ns\d\]\);/u,
      );
      const orders = await server.environments.client.transformRequest("/src/routes/orders.ts");
      expect(orders?.code).toContain("__typedintl_withReads(clientLoader, [__typedintl_ns0]);");
      expect(orders?.code).toContain("export { __typedintl_route0 as clientLoader };");
      expect(orders?.code).not.toContain("withReads(loader");
      // Its reads start as the browser evaluates it, so `meta` finds them sooner.
      expect(orders?.code).toContain("__typedintl_preload([__typedintl_ns0]);");
      const checkoutLine = logged.find((line) => line.includes("routes/checkout.ts"));
      expect(checkoutLine).toMatch(/loader: .*checkout\.ts; head: .*checkout\.ts/u);
      expect(checkoutLine).not.toContain("account");
    },
    TIMEOUT,
  );
});

/**
 * The fixture with a helper module (`words.ts`) that exports more than the route imports: the
 * checkout route's loader imports `deliveryNote` (checkout's words), and the module also exports
 * `ordersTitle` (orders' words) and `accountLine` (account's), which nothing on that route calls.
 */
function withLargerHelper(): string {
  const root = fixtureCopy("vite-ns-routes");
  const file = path.join(root, "src/words.ts");
  writeFileSync(
    file,
    [
      readFileSync(file, "utf8"),
      'import orders from "#locales/orders";',
      'import * as lines from "./lines";',
      "/** Not imported by the checkout route. */",
      "export const ordersTitle = (locale: Locale): string =>",
      '  i18n.forLocale(locale).t.scope(orders)("title");',
      "export const accountLine = lines.accountLine;",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(root, "src/lines.ts"),
    [
      'import account from "#locales/account";',
      'import { i18n, type Locale } from "./i18n";',
      "export const accountLine = (locale: Locale): string =>",
      '  i18n.forLocale(locale).t.scope(account)("title");',
      "",
    ].join("\n"),
  );
  return root;
}

describe.skipIf(!existsSync(coreDist))("a route's reads follow the exports it imports", () => {
  it(
    "dev: a helper module's other exports add nothing to the route's reads or uses",
    async () => {
      const root = withLargerHelper();
      const server = await serveApp("vite", root, {
        plugins: [{ name: "test:stubs", config: () => ({ resolve: { alias: stubs(root) } }) }],
      });
      const module = await server.ssrLoadModule("/src/server.ts");
      const render: unknown = module["render"];
      if (!isRender(render)) throw new TypeError("no renderer");
      const { de, en } = await renderBoth(render);
      expect(de.page).toBe(PAGES.de);
      expect(en.page).toBe(PAGES.en);
      const ids = idsOf(root);
      expect(sorted(de.sent)).toEqual({ de: [ids.checkout, ids.common] });
      const client = await server.environments.client.transformRequest("/src/routes/checkout.ts");
      // One namespace for the loader and the head (checkout), one use (the component's account):
      // not orders, which only `ordersTitle` reads.
      expect(client?.code).toMatch(
        /__typedintl_routeReads\(Route, \{ loader: \[__typedintl_ns(\d)\], head: \[__typedintl_ns\1\] \}, \[__typedintl_ns\d\]\);/u,
      );
      expect(client?.code).not.toContain("locales/en/orders.ts");
    },
    TIMEOUT,
  );

  it(
    "browser build: the same reads, and the page renders",
    async () => {
      const root = withLargerHelper();
      const run = await buildApp(root, {
        name: "client",
        entry: "src/server.ts",
        alias: stubs(root),
      });
      const entry = run.files.get("server.js") ?? "";
      const call =
        /routeReads\(Route\$?\d*,\s*\{\s*loader:\s*\[([\w$]+)\],\s*head:\s*\[[\w$]+\]\s*\},\s*\[[\w$]+\.group\("typedintl-\*-(\w+)"\)\]\)/u.exec(
          entry,
        );
      expect(call).not.toBeNull();
      const ids = idsOf(root);
      expect(definitionOf(entry, call?.[1])).toContain(JSON.stringify(ids.checkout));
      // Its component's words are named by their words file, not by a definition.
      expect(run.files.get(`assets/typedintl-de-${call?.[2] ?? "?"}.json`)).toContain(
        JSON.stringify(ids.account),
      );
      const render = await runBuilt(run, "server.js", "renderRoutes");
      if (!isRender(render)) throw new TypeError("no renderer");
      const { de } = await renderBoth(render);
      expect(de.page).toBe(PAGES.de);
    },
    TIMEOUT,
  );
});

/**
 * A plugin that adds an import to the helper module as it serves or builds it (`enforce: "pre"`):
 * `deliveryNote` then also reads orders' words, through a module its source never imports.
 */
function injectingOrders(root: string): Plugin {
  writeFileSync(
    path.join(root, "src/orders-line.ts"),
    [
      'import orders from "#locales/orders";',
      'import { i18n, type Locale } from "./i18n";',
      "export const ordersLine = (locale: Locale): string =>",
      '  i18n.forLocale(locale).t.scope(orders)("title");',
      "",
    ].join("\n"),
  );
  return {
    name: "test:inject-orders",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/src/words.ts")) return null;
      return `import { ordersLine } from "./orders-line";\n${code.replace(
        '("delivery", { days: "2" })',
        '("delivery", { days: "2" }) + ordersLine(locale)',
      )}`;
    },
  };
}

describe.skipIf(!existsSync(coreDist))("an import a transform adds to a helper module", () => {
  it(
    "dev: counts in the route's reads",
    async () => {
      const root = fixtureCopy("vite-ns-routes");
      const server = await serveApp("vite", root, {
        plugins: [
          { name: "test:stubs", config: () => ({ resolve: { alias: stubs(root) } }) },
          injectingOrders(root),
        ],
      });
      const client = await server.environments.client.transformRequest("/src/routes/checkout.ts");
      expect(client?.code).toMatch(
        /__typedintl_routeReads\(Route, \{ loader: \[__typedintl_ns\d, __typedintl_ns\d\], head: \[__typedintl_ns\d\] \}/u,
      );
      expect(client?.code).toContain("locales/en/orders.ts");
    },
    TIMEOUT,
  );

  it(
    "browser build: counts in the route's reads",
    async () => {
      const root = fixtureCopy("vite-ns-routes");
      const run = await buildApp(root, {
        name: "client",
        entry: "src/server.ts",
        alias: stubs(root),
        plugins: [injectingOrders(root)],
      });
      const entry = run.files.get("server.js") ?? "";
      const call = /routeReads\(Route\$?\d*,\s*\{\s*loader:\s*\[([\w$]+), ([\w$]+)\]/u.exec(entry);
      expect(call).not.toBeNull();
      const ids = idsOf(root);
      const loader = [definitionOf(entry, call?.[1]), definitionOf(entry, call?.[2])].join("\n");
      expect(loader).toContain(JSON.stringify(ids.checkout));
      expect(loader).toContain(JSON.stringify(ids.orders));
    },
    TIMEOUT,
  );
});
