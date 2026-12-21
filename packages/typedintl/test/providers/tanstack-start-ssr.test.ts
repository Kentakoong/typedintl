import { runInNewContext } from "node:vm";
import {
  HeadContent,
  Outlet,
  Scripts,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { createRequestHandler, defaultStreamHandler } from "@tanstack/react-router/ssr/server";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routeReads } from "../../src/internal/index.js";
import {
  createNamespaceSet,
  namespacePreloadLinks,
  type NamespaceSet,
  namespaces as namespaceModulesLoad,
} from "../../src/namespace/index.js";
import { defineI18n } from "../../src/providers/react/index.js";
import {
  type NamespaceHydrationOptions,
  type NamespaceHydrationRouter,
  routeChunks,
  setupNamespaceHydration,
} from "../../src/providers/tanstack-start/index.js";
import { namespaceModules } from "../helpers/namespaces.js";

/** An app with `common` and `home`; `th`'s `home` lacks `hello`, so a `th` page needs `en`'s. */
function namespaceApp() {
  const modules = namespaceModules();
  const common = modules.namespace("common", { en: { ok: "OK" }, th: { ok: "ตกลง" } });
  const home = modules.namespace("home", {
    en: { title: "Home", hello: "Hello" },
    th: { title: "หน้าแรก" },
  });
  const i18n = defineI18n({ load: namespaceModulesLoad(), locales: ["en", "th"] });
  return { ...modules, common, home, i18n };
}

type App = ReturnType<typeof namespaceApp>;

/** The app's `getRouter()`: one router and namespace set per request, as Start creates them. */
function getRouter(app: App, hooks: Pick<NamespaceHydrationOptions, "onUnpreloaded"> = {}) {
  const { common, home, i18n } = app;
  const namespaces = createNamespaceSet(i18n);
  const rootRoute = createRootRouteWithContext<{
    readonly namespaces: NamespaceSet<"en" | "th">;
  }>()({
    // The root route preloads `common` only.
    loader: ({ context }) => context.namespaces.preload("th", [common]),
    component: function Root(): ReactNode {
      return createElement(
        "html",
        null,
        createElement("head", null, createElement(HeadContent)),
        createElement(
          "body",
          null,
          createElement(
            i18n.IntlProvider,
            { locale: "th", namespaceSet: namespaces },
            createElement(Outlet),
          ),
          createElement(Scripts),
        ),
      );
    },
  });
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: function Home(): ReactNode {
      const tCommon = i18n.useTranslations(common);
      // No route preloads `home`: the render loads and records it.
      const tHome = i18n.useTranslations(home);
      return createElement("p", null, `${tCommon("ok")} ${tHome("title")} ${tHome("hello")}`);
    },
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([homeRoute]),
    context: { namespaces },
    isServer: true,
  });
  setupNamespaceHydration(router, { i18n, namespaces, ...hooks });
  return router;
}

/** The inline scripts of a page, in document order. */
const scriptsOf = (html: string): string[] =>
  [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gu)].map((match) => match[1] ?? "");

/**
 * Runs a page's hydration scripts as a browser would (TanStack's `$_TSR` bootstrap and seroval's
 * stream), and returns what the router dehydrated: `window.$_TSR.router.dehydratedData`.
 */
function dehydratedDataOf(html: string): unknown {
  const script = { remove: () => undefined, previousElementSibling: null };
  const sandbox: Record<string, unknown> = { document: { currentScript: script } };
  sandbox["self"] = sandbox;
  sandbox["window"] = sandbox;
  // TanStack's scripts only (React's own streaming scripts move DOM nodes).
  for (const source of scriptsOf(html)) {
    if (/\$R\b|\$_TSR/u.test(source)) runInNewContext(source, sandbox);
  }
  const tsr: unknown = runInNewContext("self.$_TSR", sandbox);
  const router: unknown = tsr !== null && typeof tsr === "object" ? Reflect.get(tsr, "router") : 0;
  return router !== null && typeof router === "object"
    ? Reflect.get(router, "dehydratedData")
    : undefined;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("setupNamespaceHydration with TanStack Router's SSR handler", () => {
  it("sends a namespace recorded only while rendering, and the browser loads it before hydrating", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = namespaceApp();
    const { id } = server;
    const unpreloaded: unknown[] = [];
    // Start's order (createStartHandler, like createRequestHandler): load the routes, dehydrate,
    // then render.
    const response = await createRequestHandler({
      createRouter: () =>
        getRouter(server, {
          onUnpreloaded: (late) => {
            unpreloaded.push(late);
          },
        }),
      request: new Request("http://localhost/"),
    })(defaultStreamHandler);
    const html = await response.text();
    expect(html).toContain("<p>ตกลง หน้าแรก Hello</p>");

    const state = dehydratedDataOf(html);
    expect(state).toMatchObject({
      typedintlNamespaces: { preloaded: { th: [id("common")] } },
    });
    const namespaces: unknown =
      state !== null && typeof state === "object"
        ? Reflect.get(state, "typedintlNamespaces")
        : undefined;
    const rendered: unknown =
      namespaces !== null && typeof namespaces === "object"
        ? Reflect.get(namespaces, "rendered")
        : undefined;
    // Streamed by seroval after the render: `home`, and `en`'s, which `th` falls back to.
    await expect(rendered).resolves.toEqual({ th: [id("home")], en: [id("home")] });
    // Nothing preloaded `home`: `onUnpreloaded` hears it (nothing by default).
    expect(unpreloaded).toEqual([{ th: [id("home")], en: [id("home")] }]);

    // The browser build (the same namespace ids): fallbacks load on demand, and the router's
    // `hydrate` waits for the namespaces.
    vi.stubGlobal("window", {});
    server.calls.length = 0;
    const client = defineI18n({ load: namespaceModulesLoad(), locales: ["en", "th"] });
    const router = { isServer: false, options: {} };
    setupNamespaceHydration(router, { i18n: client, namespaces: createNamespaceSet(client) });
    const hydrate: unknown = Reflect.get(router.options, "hydrate");
    expect(typeof hydrate).toBe("function");
    if (typeof hydrate === "function") await hydrate.call(router.options, state);
    // Exactly what the server rendered with: no `common/en` (`th` holds every key of it).
    expect(server.calls.toSorted()).toEqual(["common/th", "home/en", "home/th"]);
    const view = client.forLocale("th");
    const tHome = view.t.scope(server.home);
    expect(`${view.t.scope(server.common)("ok")} ${tHome("title")} ${tHome("hello")}`).toBe(
      "ตกลง หน้าแรก Hello",
    );
  });

  it("reports a throwing onUnpreloaded on the server and still streams the namespaces", async () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (error: unknown) => reported.push(error));
    const server = namespaceApp();
    const { id } = server;
    const response = await createRequestHandler({
      createRouter: () =>
        getRouter(server, {
          onUnpreloaded: (late) => {
            throw new Error(`secret ${Object.keys(late).join()}`);
          },
        }),
      request: new Request("http://localhost/"),
    })(defaultStreamHandler);
    const html = await response.text();
    // The error stays on the server: it is not serialized into the page.
    expect(html).not.toContain("secret");
    const state = dehydratedDataOf(html);
    const namespaces: unknown =
      state !== null && typeof state === "object"
        ? Reflect.get(state, "typedintlNamespaces")
        : undefined;
    const rendered: unknown =
      namespaces !== null && typeof namespaces === "object"
        ? Reflect.get(namespaces, "rendered")
        : undefined;
    await expect(rendered).resolves.toEqual({ th: [id("home")], en: [id("home")] });
    expect(reported).toHaveLength(1);
    const [error] = reported;
    expect(
      error instanceof Error && error.cause instanceof Error ? error.cause.message : error,
    ).toBe("secret th,en");
  });

  it("keeps the router's own dehydrate and hydrate", async () => {
    const app = namespaceApp();
    const set = createNamespaceSet(app.i18n);
    await set.preload("th", [app.common]);
    const own = vi.fn<(state: unknown) => unknown>((state) => state);
    const options: NamespaceHydrationRouter["options"] = { dehydrate: () => ({ queries: 1 }) };
    setupNamespaceHydration({ isServer: true, options }, { i18n: app.i18n, namespaces: set });
    const state: unknown = await options.dehydrate?.();
    expect(state).toMatchObject({
      queries: 1,
      typedintlNamespaces: { preloaded: { th: [app.id("common")] } },
    });
    const client: NamespaceHydrationRouter = { isServer: false, options: { hydrate: own } };
    setupNamespaceHydration(client, { i18n: app.i18n, namespaces: set });
    await client.options.hydrate?.(state);
    expect(own).toHaveBeenCalledWith(state);
  });

  it("reports a namespace that fails to load and hydrates with what loaded", async () => {
    const failing = new Error("chunk failed");
    const i18n: NamespaceHydrationOptions["i18n"] = {
      intl: {},
      isLocale: (value) => value === "th" || value === "en",
      preload: (locale) => (locale === "th" ? Promise.reject(failing) : Promise.resolve()),
    };
    const set = { dehydrateUntil: () => ({ preloaded: {}, rendered: Promise.resolve({}) }) };
    const own = vi.fn<(state: unknown) => unknown>();
    const onLoadError = vi.fn<NonNullable<NamespaceHydrationOptions["onLoadError"]>>();
    const client: NamespaceHydrationRouter = { isServer: false, options: { hydrate: own } };
    setupNamespaceHydration(client, { i18n, namespaces: set, onLoadError });
    const state = {
      typedintlNamespaces: {
        preloaded: { en: ["src/common"] },
        rendered: Promise.resolve({ th: ["src/home", "src/common"] }),
      },
    };
    await expect(client.options.hydrate?.(state)).resolves.toBeUndefined();
    expect(own).toHaveBeenCalledWith(state);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(failing, {
      locale: "th",
      namespaces: ["src/home", "src/common"],
    });
  });

  it("by default reports a failed load with reportError, naming the namespaces", async () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (error: unknown) => {
      reported.push(error);
    });
    const failing = new Error("offline");
    const client: NamespaceHydrationRouter = { isServer: false, options: {} };
    setupNamespaceHydration(client, {
      i18n: { intl: {}, isLocale: () => true, preload: () => Promise.reject(failing) },
      namespaces: { dehydrateUntil: () => ({ preloaded: {}, rendered: Promise.resolve({}) }) },
    });
    await client.options.hydrate?.({ typedintlNamespaces: { th: ["common"] } });
    expect(reported).toHaveLength(1);
    const [report] = reported;
    if (!(report instanceof Error)) throw new TypeError("reportError was not given an Error");
    expect(report.message).toContain('Namespaces of "th" failed to load before hydrating (common)');
    expect(report.cause).toBe(failing);
  });

  it("stops hydrating when onLoadError rethrows", async () => {
    const failing = new Error("offline");
    const client: NamespaceHydrationRouter = { isServer: false, options: {} };
    setupNamespaceHydration(client, {
      i18n: { intl: {}, isLocale: () => true, preload: () => Promise.reject(failing) },
      namespaces: { dehydrateUntil: () => ({ preloaded: {}, rendered: Promise.resolve({}) }) },
      onLoadError: (error) => {
        throw error;
      },
    });
    await expect(
      client.options.hydrate?.({ typedintlNamespaces: { th: ["common"] } }),
    ).rejects.toBe(failing);
  });
});

describe("routeChunks", () => {
  const matches = [{ routeId: "__root__" }, { routeId: "/checkout" }, { routeId: "/missing" }];

  it("lists the chunks Start's manifest preloads for the matched routes", () => {
    const router = {
      state: { matches },
      ssr: {
        manifest: {
          routes: {
            __root__: { preloads: ["/assets/root.js"] },
            "/checkout": { preloads: [{ href: "/assets/checkout.js" }, { rel: "x" }, 7, null] },
            "/other": { preloads: ["/assets/other.js"] },
          },
        },
      },
    };
    expect(routeChunks(router)).toEqual(["/assets/root.js", "/assets/checkout.js"]);
  });

  it("is empty in the browser and in development (no manifest)", () => {
    expect(routeChunks({ state: { matches } })).toEqual([]);
    expect(routeChunks({ state: { matches }, ssr: {} })).toEqual([]);
    expect(routeChunks({ state: { matches: [] }, ssr: { manifest: { routes: {} } } })).toEqual([]);
  });

  it("lets head() hint the matched routes' words by route id, with the request's set alone", () => {
    const { i18n } = namespaceApp();
    const namespaces = createNamespaceSet(i18n);
    const router: NamespaceHydrationRouter = {
      isServer: true,
      options: {},
      // Start attaches the manifest after getRouter(): read when the links are made.
      ssr: undefined,
    };
    setupNamespaceHydration(router, { i18n, namespaces });
    Object.assign(router, {
      ssr: { manifest: { routes: { "/checkout": { preloads: ["/assets/checkout.js"] } } } },
    });
    const chunks = {
      base: "/",
      files: ["assets/checkout-th.js"],
      locales: { th: { "src/checkout": [0] } },
      code: { "assets/checkout.js": ["src/checkout"] },
    };
    // TanStack's `head: ({ match, matches }) => ({ links: ... })`: no router there.
    const head = { matches: [{ routeId: "__root__" }, { routeId: "/checkout" }] };
    expect(
      namespacePreloadLinks(chunks, namespaces, {
        routes: head.matches.map((match) => match.routeId),
        locale: "th",
      }),
    ).toEqual([{ rel: "modulepreload", href: "/assets/checkout-th.js" }]);
    // Without the set's router (a browser, a set no router was set up with): the set alone.
    expect(
      namespacePreloadLinks(chunks, createNamespaceSet(i18n), {
        routes: ["/checkout"],
        locale: "th",
      }),
    ).toEqual([]);
  });

  it("tells the set the page's locale, so a head() that names none hints what the app loads in it", () => {
    const { i18n } = namespaceApp();
    const namespaces = createNamespaceSet(i18n);
    let path = "th";
    const router: NamespaceHydrationRouter = { isServer: true, options: {}, ssr: undefined };
    setupNamespaceHydration(router, { i18n, namespaces, locale: () => path });
    const chunks = {
      base: "/",
      files: ["assets/fatal-th.js"],
      locales: { th: {} },
      eager: { th: [0] },
    };
    // Nothing rendered yet, and no `locale` option: the locale the app reads for the page.
    expect(namespacePreloadLinks(chunks, namespaces)).toEqual([
      { rel: "modulepreload", href: "/assets/fatal-th.js" },
    ]);
    path = "en";
    expect(namespacePreloadLinks(chunks, namespaces)).toEqual([]);
    // A set no router was set up with, outside a request: no locale, no hint.
    expect(namespacePreloadLinks(chunks, createNamespaceSet(i18n))).toEqual([]);
  });

  it("gives namespacePreloadLinks the route's chunks, whose words it hints", () => {
    const router = {
      state: { matches: [{ routeId: "/checkout" }] },
      ssr: { manifest: { routes: { "/checkout": { preloads: ["/assets/checkout.js"] } } } },
    };
    const chunks = {
      base: "/",
      files: ["assets/checkout-th.js"],
      locales: { th: { "src/checkout": [0] } },
      code: { "assets/checkout.js": ["src/checkout"] },
    };
    expect(namespacePreloadLinks(chunks, {}, { code: routeChunks(router), locale: "th" })).toEqual([
      { rel: "modulepreload", href: "/assets/checkout-th.js" },
    ]);
  });
});

const localeOf = (value: string): "en" | "th" => (value === "th" ? "th" : "en");

/** A page's document: its head (with the route's `head()`), and the route. */
function Document(): ReactNode {
  return createElement(
    "html",
    null,
    createElement("head", null, createElement(HeadContent)),
    createElement("body", null, createElement(Outlet), createElement(Scripts)),
  );
}

/** What a page's loader returned, when it is a title. */
const titleOf = (data: unknown): string => {
  const title: unknown =
    typeof data === "object" && data !== null ? Reflect.get(data, "title") : undefined;
  return typeof title === "string" ? title : "";
};

/** A `$locale` page whose loader and head translate, tagged as the plugin tags it. */
function readingRouter(app: App, isServer: boolean) {
  const { home, i18n } = app;
  const namespaces = createNamespaceSet(i18n);
  const rootRoute = createRootRouteWithContext<{
    readonly namespaces: NamespaceSet<"en" | "th">;
  }>()({ component: Document });
  const page = createRoute({
    getParentRoute: () => rootRoute,
    path: "/$locale",
    // Neither preloads: `routeReads` (the plugin's call) loads `home` before they run.
    loader: ({ params }) => ({
      title: i18n.forLocale(localeOf(params.locale)).t.scope(home)("title"),
    }),
    head: ({ params }) => ({
      meta: [{ title: i18n.forLocale(localeOf(params.locale)).t.scope(home)("title") }],
    }),
    component: function Page(): ReactNode {
      const data: unknown = page.useLoaderData();
      return createElement("p", null, titleOf(data));
    },
  });
  routeReads(page, { loader: [home], head: [home] });
  const router = createRouter({
    routeTree: rootRoute.addChildren([page]),
    context: { namespaces },
    isServer,
    ...(isServer ? {} : { history: createMemoryHistory({ initialEntries: ["/"] }) }),
  });
  setupNamespaceHydration(router, { i18n, namespaces });
  return { router, namespaces };
}

describe("a route's reads outside components, with TanStack Router's own loading", () => {
  it("server: the loader and the head render words on a cold server, and the page sends them", async () => {
    const warn = vi.spyOn(console, "warn");
    const app = namespaceApp();
    const response = await createRequestHandler({
      createRouter: () => readingRouter(app, true).router,
      request: new Request("http://localhost/th"),
    })(defaultStreamHandler);
    const html = await response.text();
    expect(html).toContain("<p>หน้าแรก</p>");
    expect(html).toContain("<title>หน้าแรก</title>");
    expect(dehydratedDataOf(html)).toMatchObject({
      typedintlNamespaces: { preloaded: { th: [app.id("home")] } },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("browser: a navigation's loader and head read words loaded before they ran", async () => {
    const warn = vi.spyOn(console, "warn");
    vi.stubGlobal("window", {});
    const app = namespaceApp();
    const { router } = readingRouter(app, false);
    await router.navigate({ to: "/$locale", params: { locale: "th" } });
    const match = router.state.matches.at(-1);
    expect(match?.loaderData).toEqual({ title: "หน้าแรก" });
    expect(match?.meta).toEqual([{ title: "หน้าแรก" }]);
    // The hover preload of another locale loads its words too, ahead of the click.
    await router.preloadRoute({ to: "/$locale", params: { locale: "en" } });
    expect(app.calls).toContain("home/en");
    expect(warn).not.toHaveBeenCalled();
  });
});

/**
 * A root and a pathless layout that read `common` outside components, over pages whose locale
 * param is optional: `/{-$locale}` and `/{-$locale}/billing`.
 */
function optionalLocaleRouter(app: App, isServer: boolean, path: string) {
  const { common, home, i18n } = app;
  const namespaces = createNamespaceSet(i18n);
  const rootRoute = createRootRouteWithContext<{
    readonly namespaces: NamespaceSet<"en" | "th">;
  }>()({
    beforeLoad: () => undefined,
    loader: () => "root",
    head: () => ({ meta: [{ title: i18n.forLocale("th").t.scope(common)("ok") }] }),
    component: Document,
  });
  const layout = createRoute({
    getParentRoute: () => rootRoute,
    id: "_layout",
    loader: () => "layout",
    component: Outlet,
  });
  const title = (locale: string | undefined) =>
    i18n.forLocale(localeOf(locale ?? "en")).t.scope(home)("title");
  const index = createRoute({
    getParentRoute: () => layout,
    path: "/{-$locale}",
    loader: ({ params }) => ({ title: title(params.locale) }),
    component: function Page(): ReactNode {
      return createElement("p", null, titleOf(index.useLoaderData()));
    },
  });
  const billing = createRoute({
    getParentRoute: () => layout,
    path: "/{-$locale}/billing",
    loader: ({ params }) => ({ title: title(params.locale) }),
    component: function Page(): ReactNode {
      return createElement("p", null, titleOf(billing.useLoaderData()));
    },
  });
  routeReads(rootRoute, { beforeLoad: [common], loader: [common], head: [common] });
  routeReads(layout, { loader: [common] });
  routeReads(index, { loader: [home] });
  routeReads(billing, { loader: [home] });
  const router = createRouter({
    routeTree: rootRoute.addChildren([layout.addChildren([index, billing])]),
    context: { namespaces },
    isServer,
    ...(isServer ? {} : { history: createMemoryHistory({ initialEntries: [path] }) }),
  });
  setupNamespaceHydration(router, { i18n, namespaces });
  return { router, namespaces };
}

describe("a route with an optional locale param, with TanStack Router's own loading", () => {
  it.each([
    ["/th", "th", "หน้าแรก"],
    ["/th/billing", "th", "หน้าแรก"],
    ["/", "en", "Home"],
    ["/billing", "en", "Home"],
  ] as const)(
    "server: %s loads the words of %s only, the path's locale",
    async (path, locale, text) => {
      const app = namespaceApp();
      let set: NamespaceSet<"en" | "th"> | undefined;
      const response = await createRequestHandler({
        createRouter: () => {
          const made = optionalLocaleRouter(app, true, path);
          set = made.namespaces;
          return made.router;
        },
        request: new Request(`http://localhost${path}`),
      })(defaultStreamHandler);
      expect(await response.text()).toContain(`<p>${text}</p>`);
      const loaded = set?.dehydrate() ?? {};
      // `th`'s `home` lacks a key, so a `th` page also loads `en`'s as its fallback.
      expect(loaded[locale]).toEqual([app.id("common"), app.id("home")].toSorted());
      expect(Object.keys(loaded).includes("th")).toBe(locale === "th");
    },
  );

  it("browser: loads the path's locale on the way in and out of a locale prefix", async () => {
    vi.stubGlobal("window", {});
    const app = namespaceApp();
    await app.i18n.intl.setLocale("th");
    const { router, namespaces } = optionalLocaleRouter(app, false, "/th/billing");
    await router.load();
    expect(namespaces.dehydrate()["th"]).toEqual([app.id("common"), app.id("home")].toSorted());
    expect(router.state.matches.at(-1)?.loaderData).toEqual({ title: "หน้าแรก" });
    // Leaving the locale prefix: the active locale is still `th`, the path now names none.
    await router.navigate({ to: "/billing" });
    expect(namespaces.dehydrate()["en"]).toContain(app.id("common"));
    expect(router.state.matches.at(-1)?.loaderData).toEqual({ title: "Home" });
    await router.navigate({ to: "/{-$locale}/billing", params: { locale: "th" } });
    expect(router.state.matches.at(-1)?.loaderData).toEqual({ title: "หน้าแรก" });
  });
});
