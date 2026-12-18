import { runInNewContext } from "node:vm";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { createRequestHandler, defaultStreamHandler } from "@tanstack/react-router/ssr/server";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyMessages } from "../../src/core/index.js";
import { defineI18n } from "../../src/providers/react/index.js";
import {
  type NamespaceHydrationOptions,
  type NamespaceHydrationRouter,
  setupNamespaceHydration,
} from "../../src/providers/tanstack-start/index.js";
import { createNamespaceSet, type NamespaceSet, splitNamespaces } from "../../src/split/index.js";

type Contract = {
  readonly common: { readonly ok: string };
  readonly pages: { readonly home: { readonly title: string; readonly hello: string } };
};

/** `th`'s `pages.home` lacks `hello`: a `th` page needs `en`'s module for it. */
const FILES: Readonly<Record<string, Record<string, string>>> = {
  "./locales/common/en.ts": { ok: "OK" },
  "./locales/common/th.ts": { ok: "ตกลง" },
  "./locales/pages/home/en.ts": { title: "Home", hello: "Hello" },
  "./locales/pages/home/th.ts": { title: "หน้าแรก" },
};

/** A split app over a lazy glob of `FILES`, recording each import. */
function splitApp() {
  const calls: string[] = [];
  const modules: Record<string, () => Promise<unknown>> = {};
  for (const [path, catalog] of Object.entries(FILES)) {
    modules[path] = () => {
      calls.push(path.replace("./locales/", "").replace(/\.ts$/u, ""));
      return Promise.resolve({ default: catalog });
    };
  }
  const i18n = defineI18n({
    locales: ["en", "th"],
    messages: lazyMessages<Contract>(),
    load: splitNamespaces(modules, { pattern: "locales/{namespace}/{locale}.ts" }),
  });
  return { calls, i18n };
}

type App = ReturnType<typeof splitApp>;

/** The app's `getRouter()`: one router and namespace set per request, as Start creates them. */
function getRouter(app: App, hooks: Pick<NamespaceHydrationOptions, "onUnpreloaded"> = {}) {
  const { i18n } = app;
  const namespaces = createNamespaceSet(i18n);
  const rootRoute = createRootRouteWithContext<{
    readonly namespaces: NamespaceSet<typeof i18n>;
  }>()({
    // The route table preloads `common` only.
    loader: ({ context }) => context.namespaces.preload("th", ["common"]),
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
      const common = i18n.useTranslations("common");
      // No route preloads `pages.home`: the render loads and records it.
      const home = i18n.useTranslations("pages.home");
      return createElement("p", null, `${common("ok")} ${home("title")} ${home("hello")}`);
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
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = splitApp();
    // Start's order (createStartHandler, like createRequestHandler): load the routes, dehydrate,
    // then render.
    const response = await createRequestHandler({
      createRouter: () => getRouter(server),
      request: new Request("http://localhost/"),
    })(defaultStreamHandler);
    const html = await response.text();
    expect(html).toContain("<p>ตกลง หน้าแรก Hello</p>");

    const state = dehydratedDataOf(html);
    expect(state).toMatchObject({
      typedintlNamespaces: { preloaded: { th: ["common"] } },
    });
    const namespaces: unknown =
      state !== null && typeof state === "object"
        ? Reflect.get(state, "typedintlNamespaces")
        : undefined;
    const rendered: unknown =
      namespaces !== null && typeof namespaces === "object"
        ? Reflect.get(namespaces, "rendered")
        : undefined;
    // Streamed by seroval after the render: `pages.home`, and `en`'s, which `th` falls back to.
    await expect(rendered).resolves.toEqual({ th: ["pages.home"], en: ["pages.home"] });
    // The route table missed `pages.home`: reported in development.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("th: pages.home; en: pages.home"));

    // The browser: fallbacks load on demand, and the router's `hydrate` waits for the namespaces.
    vi.stubGlobal("window", {});
    const client = splitApp();
    const router = { isServer: false, options: {} };
    setupNamespaceHydration(router, {
      i18n: client.i18n,
      namespaces: createNamespaceSet(client.i18n),
    });
    const hydrate: unknown = Reflect.get(router.options, "hydrate");
    expect(typeof hydrate).toBe("function");
    if (typeof hydrate === "function") await hydrate.call(router.options, state);
    // Exactly what the server rendered with: no `common/en` (`th` holds every key of it).
    expect(client.calls.toSorted()).toEqual(["common/th", "pages/home/en", "pages/home/th"]);
    const view = client.i18n.forLocale("th");
    expect(
      `${view.t("common.ok")} ${view.t("pages.home.title")} ${view.t("pages.home.hello")}`,
    ).toBe("ตกลง หน้าแรก Hello");
  });

  it("reports a throwing onUnpreloaded on the server and still streams the namespaces", async () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (error: unknown) => reported.push(error));
    const server = splitApp();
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
    await expect(rendered).resolves.toEqual({ th: ["pages.home"], en: ["pages.home"] });
    expect(reported).toHaveLength(1);
    const [error] = reported;
    expect(
      error instanceof Error && error.cause instanceof Error ? error.cause.message : error,
    ).toBe("secret th,en");
  });

  it("keeps the router's own dehydrate and hydrate", async () => {
    const app = splitApp();
    const set = createNamespaceSet(app.i18n);
    await set.preload("th", ["common"]);
    const own = vi.fn<(state: unknown) => unknown>((state) => state);
    const options: NamespaceHydrationRouter["options"] = { dehydrate: () => ({ queries: 1 }) };
    setupNamespaceHydration({ isServer: true, options }, { i18n: app.i18n, namespaces: set });
    const state: unknown = await options.dehydrate?.();
    expect(state).toMatchObject({
      queries: 1,
      typedintlNamespaces: { preloaded: { th: ["common"] } },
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
        preloaded: { en: ["common"] },
        rendered: Promise.resolve({ th: ["pages.home", "common"] }),
      },
    };
    await expect(client.options.hydrate?.(state)).resolves.toBeUndefined();
    expect(own).toHaveBeenCalledWith(state);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(failing, {
      locale: "th",
      namespaces: ["pages.home", "common"],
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
