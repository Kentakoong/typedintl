import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import { readsLoaded, routeReads, withReads } from "../../src/internal/index.js";
import { createNamespaceSet, namespaces } from "../../src/namespace/index.js";
import { runWithLocale } from "../../src/server/context.js";
import { flush, inBrowser, namespaceModules } from "../helpers/namespaces.js";

// What the `typedintl()` plugin hands a route module: the namespaces its code outside components
// reads (TanStack's `beforeLoad`, `loader` and `head`, React Router's loaders and `meta`) load
// before that code runs, in the route's locale, so a read there renders words, not a key.

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  registry().watchers.clear();
});

/** A server app with `checkout` (what a route's head reads) and `account` (its component's). */
function serverApp() {
  const modules = namespaceModules();
  const checkout = modules.namespace("checkout", {
    en: { title: "Checkout" },
    th: { title: "ชำระเงิน" },
  });
  const account = modules.namespace("account", { en: { title: "Account" }, th: { title: "บัญชี" } });
  const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
  return { ...modules, account, checkout, i18n };
}

/** The imports of `locale` (a server also loads each one's fallbacks, `en`, with it). */
const of = (calls: readonly string[], locale: string): string[] =>
  calls.filter((call) => call.endsWith(`/${locale}`)).toSorted();

/** A route as TanStack builds it: its options, under `options`, and its id. */
interface FakeRoute {
  readonly id: string;
  readonly options: {
    beforeLoad?: (context: object) => unknown;
    loader?: ((context: object) => unknown) | { readonly handler: (context: object) => unknown };
    head?: (context: object) => unknown;
  };
}

/** TanStack's order: `beforeLoad` (awaited), then the code that reads (`loader`, `head`). */
async function navigate(route: FakeRoute, context: object, read: () => string): Promise<string> {
  await route.options.beforeLoad?.(context);
  return read();
}

describe("routeReads (TanStack routes)", () => {
  it("loads what the route's head reads in its $locale before it runs, recorded on the request's set", async () => {
    const { calls, checkout, i18n } = serverApp();
    const set = createNamespaceSet(i18n);
    const route = routeReads<FakeRoute>(
      { id: "/$locale/checkout", options: {} },
      { beforeLoad: [checkout] },
    );
    const title = await navigate(
      route,
      { params: { locale: "th" }, context: { namespaces: set } },
      () => i18n.forLocale("th").t.scope(checkout)("title"),
    );
    expect(title).toBe("ชำระเงิน");
    expect(of(calls, "th")).toEqual(["checkout/th"]);
    // Sent with the page: the browser has them before it hydrates and runs the head again.
    expect(set.dehydrate()).toEqual({ th: [expect.stringContaining("checkout")] });
  });

  it("keeps the route's own beforeLoad, after the load, and its result", async () => {
    const { checkout, i18n } = serverApp();
    const seen: string[] = [];
    const route = routeReads<FakeRoute>(
      {
        id: "/$locale",
        options: {
          beforeLoad: (context) => {
            seen.push(i18n.forLocale("th").t.scope(checkout)("title"));
            const params: unknown = Reflect.get(context, "params");
            const locale: unknown =
              typeof params === "object" ? Reflect.get(params ?? {}, "locale") : 0;
            return { locale };
          },
        },
      },
      { beforeLoad: [checkout] },
    );
    const result = await route.options.beforeLoad?.({ params: { locale: "th" }, context: {} });
    expect(seen).toEqual(["ชำระเงิน"]);
    expect(result).toEqual({ locale: "th" });
  });

  it("returns at once, with no promise, once the words loaded (a warm server, a revisit)", async () => {
    const { checkout, i18n } = serverApp();
    await i18n.preload("th", { namespaces: [checkout] });
    const route = routeReads<FakeRoute>(
      { id: "/a", options: { beforeLoad: () => "same" } },
      { beforeLoad: [checkout] },
    );
    expect(route.options.beforeLoad?.({ params: { locale: "th" } })).toBe("same");
  });

  it("wraps once, however often the module defines the route again", () => {
    const { checkout } = serverApp();
    const route = routeReads<FakeRoute>({ id: "/a", options: {} }, { beforeLoad: [checkout] });
    const first = route.options.beforeLoad;
    routeReads(route, { beforeLoad: [checkout] });
    expect(route.options.beforeLoad).toBe(first);
  });

  it("loads in the request's locale (localeMiddleware) when no param names one", async () => {
    const { calls, checkout, i18n } = serverApp();
    const set = createNamespaceSet(i18n);
    const route = routeReads<FakeRoute>(
      { id: "/checkout", options: {} },
      { beforeLoad: [checkout] },
    );
    await runWithLocale("th", () =>
      route.options.beforeLoad?.({ params: {}, context: { namespaces: set } }),
    );
    expect(of(calls, "th")).toEqual(["checkout/th"]);
  });

  it("loads in the locale a parent's beforeLoad put in the context", async () => {
    const { calls, checkout, i18n } = serverApp();
    const route = routeReads<FakeRoute>({ id: "/x", options: {} }, { beforeLoad: [checkout] });
    await route.options.beforeLoad?.({ params: { q: "x" }, context: { locale: "th" } });
    expect(of(calls, "th")).toEqual(["checkout/th"]);
    expect(i18n.forLocale("th").t.scope(checkout)("title")).toBe("ชำระเงิน");
  });

  it("without a set (a router with no hydration), loads in every instance, in the active locale", async () => {
    const { calls, checkout, i18n } = serverApp();
    const route = routeReads<FakeRoute>({ id: "/a", options: {} }, { beforeLoad: [checkout] });
    await route.options.beforeLoad?.({ params: {} });
    expect(calls).toEqual(["checkout/en"]);
    expect(i18n.intl.t.scope(checkout)("title")).toBe("Checkout");
  });

  it("a path without its optional locale param loads in the default locale, not the active one", async () => {
    const modules = namespaceModules();
    const checkout = modules.namespace("checkout", { en: { t: "C" }, th: { t: "ช" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    // The page was at /th/...: the instance is still in `th` when the link to /billing loads.
    await i18n.intl.setLocale("th");
    const set = createNamespaceSet(i18n);
    const root = routeReads<FakeRoute>(
      { id: "__root__", options: { head: () => i18n.forLocale("en").t.scope(checkout)("t") } },
      { head: [checkout] },
    );
    const matches = [
      { routeId: "__root__", params: {} },
      { routeId: "/{-$locale}/billing", params: {} },
    ];
    const head = root.options.head?.({ matches, match: { context: { namespaces: set } } });
    await expect(head).resolves.toBe("C");
    expect(modules.calls).toEqual(["checkout/en"]);
    expect(Object.keys(set.dehydrate())).toEqual(["en"]);
  });

  it("an optional locale param that is there, a context's locale and a request's still come first", async () => {
    const { calls, account, checkout, i18n } = serverApp();
    const id = "/{-$locale}/billing";
    const route = routeReads<FakeRoute>({ id, options: {} }, { beforeLoad: [checkout] });
    await route.options.beforeLoad?.({ matches: [{ routeId: id, params: { locale: "th" } }] });
    expect(of(calls, "th")).toEqual(["checkout/th"]);
    const other = routeReads<FakeRoute>({ id, options: {} }, { beforeLoad: [account] });
    await runWithLocale("th", () =>
      other.options.beforeLoad?.({ matches: [{ routeId: id, params: {} }] }),
    );
    expect(of(calls, "th")).toEqual(["account/th", "checkout/th"]);
    expect(i18n.intl.getLocale()).toBe("en");
  });

  it("a loader of a route with an optional locale param reads the route it was given", async () => {
    const modules = namespaceModules();
    const checkout = modules.namespace("checkout", { en: { t: "C" }, th: { t: "ช" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    const route = routeReads<FakeRoute>(
      { id: "/{-$locale}/billing", options: { loader: () => "data" } },
      { loader: [checkout] },
    );
    const { loader } = route.options;
    if (typeof loader !== "function") throw new TypeError("the loader is a function");
    await loader({ params: {}, route });
    expect(modules.calls).toEqual(["checkout/en"]);
  });

  it("starts the reads of the deeper matched routes from the first beforeLoad", async () => {
    const { calls, account, checkout } = serverApp();
    const root = routeReads<FakeRoute>({ id: "__root__", options: {} }, { beforeLoad: [account] });
    routeReads<FakeRoute>({ id: "/$locale/checkout", options: {} }, { beforeLoad: [checkout] });
    const context = {
      params: { locale: "th" },
      matches: [{ routeId: "__root__" }, { routeId: "/$locale/checkout" }],
    };
    await root.options.beforeLoad?.(context);
    expect(of(calls, "th")).toEqual(["account/th", "checkout/th"]);
  });

  it("starts, in the browser, what the rest of the module uses, without waiting for it", async () => {
    const modules = namespaceModules();
    const checkout = modules.namespace("checkout", { en: { t: "C" }, th: { t: "ช" } });
    const account = modules.namespace("account", { en: { t: "A" }, th: { t: "บ" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    const route = routeReads<FakeRoute>({ id: "/a", options: {} }, { beforeLoad: [checkout] }, [
      account,
    ]);
    await route.options.beforeLoad?.({ params: { locale: "th" } });
    await flush();
    expect(modules.calls.toSorted()).toEqual(["account/th", "checkout/th"]);
  });

  it("in the browser, the route's loader waits for the words its component uses", async () => {
    const modules = namespaceModules();
    const checkout = modules.namespace("checkout", { en: { t: "C" }, th: { t: "ช" } });
    const account = modules.namespace("account", { en: { t: "A" }, th: { t: "บ" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    // No loader of its own: the route gets one that only waits.
    const plain = routeReads<FakeRoute>({ id: "/a", options: {} }, {}, [account]);
    const { loader } = plain.options;
    if (typeof loader !== "function") throw new TypeError("the route has a loader");
    await expect(loader({ params: { locale: "th" } })).resolves.toBeUndefined();
    expect(i18n.forLocale("th").t.scope(account)("t")).toBe("บ");
    // Its own loader waits for what it reads and for the component's words, and keeps its result.
    const own = routeReads<FakeRoute>(
      { id: "/b", options: { loader: () => i18n.forLocale("th").t.scope(checkout)("t") } },
      { loader: [checkout] },
      [account],
    );
    const ownLoader = own.options.loader;
    if (typeof ownLoader !== "function") throw new TypeError("the route has a loader");
    await expect(ownLoader({ params: { locale: "th" } })).resolves.toBe("ช");
    // Loaded: the next navigation waits for nothing.
    expect(loader({ params: { locale: "th" } })).toBeUndefined();
  });

  it("in the browser, the route's own loader starts beside its component's words, not after them", async () => {
    const modules = namespaceModules();
    const account = modules.namespace("account", { en: { t: "A" }, th: { t: "บ" } });
    const gate = Promise.withResolvers<void>();
    modules.intercept(() => gate.promise.then(() => ({ default: { t: "บ" } })));
    inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    let started = 0;
    const route = routeReads<FakeRoute>(
      {
        id: "/a",
        options: {
          loader: () => {
            started += 1;
            return "data";
          },
        },
      },
      {},
      [account],
    );
    const { loader } = route.options;
    if (typeof loader !== "function") throw new TypeError("the route has a loader");
    let settled = false;
    const loading = Promise.resolve(loader({ params: { locale: "th" } })).then((value) => {
      settled = true;
      return value;
    });
    // The data is on its way while the words still load; the page waits for both.
    expect(started).toBe(1);
    await flush();
    expect(settled).toBe(false);
    gate.resolve();
    await expect(loading).resolves.toBe("data");
  });

  it("a loader that redirects or throws does so at once, whatever words still load", async () => {
    const modules = namespaceModules();
    const account = modules.namespace("account", { en: { t: "A" }, th: { t: "บ" } });
    const other = modules.namespace("other", { en: { t: "O" }, th: { t: "อ" } });
    const gate = Promise.withResolvers<void>();
    modules.intercept(() => gate.promise.then(() => ({ default: { t: "x" } })));
    inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    const thrower = routeReads<FakeRoute>(
      {
        id: "/a",
        options: {
          loader: () => {
            throw new Error("redirect");
          },
        },
      },
      {},
      [account],
    );
    const rejecter = routeReads<FakeRoute>(
      { id: "/b", options: { loader: () => Promise.reject(new Error("redirect")) } },
      {},
      [other],
    );
    const sync = thrower.options.loader;
    const later = rejecter.options.loader;
    if (typeof sync !== "function" || typeof later !== "function") {
      throw new TypeError("the routes have loaders");
    }
    expect(() => sync({ params: { locale: "th" } })).toThrow("redirect");
    await expect(later({ params: { locale: "th" } })).rejects.toThrow("redirect");
    gate.resolve();
    await flush();
  });

  it("a root loader, which gets no matches, loads in the locale of the page its beforeLoad saw", async () => {
    const modules = namespaceModules();
    const shell = modules.namespace("shell", { en: { t: "S" }, th: { t: "ช" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    const root = routeReads<FakeRoute>(
      { id: "__root__", options: { loader: () => i18n.forLocale("en").t.scope(shell)("t") } },
      { loader: [shell] },
    );
    const location = { href: "/billing?tab=1", pathname: "/billing" };
    await root.options.beforeLoad?.({
      location,
      params: {},
      matches: [
        { routeId: "__root__", params: {} },
        { routeId: "/{-$locale}/billing", params: {} },
      ],
    });
    const { loader } = root.options;
    if (typeof loader !== "function") throw new TypeError("the root has a loader");
    // TanStack's loader context: no `matches`, the root as `route`.
    await expect(loader({ params: {}, route: root, location })).resolves.toBe("S");
    expect(modules.calls).toEqual(["shell/en"]);
    // Another page's loader does not take this page's route.
    const elsewhere = modules.namespace("elsewhere", { en: { t: "E" }, th: { t: "อ" } });
    const pathless = routeReads<FakeRoute>(
      { id: "/_layout", options: { loader: () => "x" } },
      { loader: [elsewhere] },
    );
    const other = pathless.options.loader;
    if (typeof other !== "function") throw new TypeError("the layout has a loader");
    await other({ params: {}, route: pathless, location: { href: "/th/x", pathname: "/th/x" } });
    expect(modules.calls).toEqual(["shell/en", "elsewhere/th"]);
  });

  it("on a server, no page is remembered between a beforeLoad and a later loader", async () => {
    const { calls, checkout } = serverApp();
    const root = routeReads<FakeRoute>(
      { id: "__root__", options: { loader: () => "data" } },
      { loader: [checkout] },
    );
    const location = { href: "/en/billing", pathname: "/en/billing" };
    // One request's matches, with its params and context, are not kept for the next request.
    await root.options.beforeLoad?.({
      location,
      matches: [{ routeId: "/$locale/billing", params: { locale: "en" } }],
    });
    expect(calls).toEqual(["checkout/en"]);
    const { loader } = root.options;
    if (typeof loader !== "function") throw new TypeError("the root has a loader");
    // The loader, which gets no matches, reads the request's locale, not that page's.
    await runWithLocale("th", () => loader({ params: {}, route: root, location }));
    expect(of(calls, "th")).toEqual(["checkout/th"]);
  });

  it("starts the component's words in the route's locale, not the active one", async () => {
    const modules = namespaceModules();
    const account = modules.namespace("account", { en: { t: "A" }, th: { t: "บ" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("th");
    // A link from /th/... to /en/...: the instance is still in `th`.
    const route = routeReads<FakeRoute>({ id: "/$locale/a", options: {} }, {}, [account]);
    await route.options.beforeLoad?.({ params: { locale: "en" } });
    await flush();
    expect(modules.calls).toEqual(["account/en"]);
  });

  it("on a server, a route gets no loader for its component's words: the render loads them", () => {
    const { account } = serverApp();
    const route = routeReads<FakeRoute>({ id: "/a", options: {} }, {}, [account]);
    expect(route.options.loader).toBeUndefined();
  });

  it("lets a failed load render its key, as before, instead of failing the route", async () => {
    const { checkout, intercept } = serverApp();
    intercept(() => Promise.reject(new Error("offline")));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const route = routeReads<FakeRoute>(
      { id: "/a", options: { beforeLoad: () => "ran" } },
      { beforeLoad: [checkout] },
    );
    await expect(route.options.beforeLoad?.({ params: { locale: "th" } })).resolves.toBe("ran");
  });

  it("leaves a value that is no route, or a frozen one, as it is", () => {
    expect(routeReads<unknown>(undefined, { beforeLoad: [] })).toBeUndefined();
    const frozen = Object.freeze({ options: Object.freeze({}) });
    expect(routeReads(frozen, { beforeLoad: [] })).toBe(frozen);
  });

  it("waits in beforeLoad only for its own reads: the loader and head wait for theirs", async () => {
    const { account, checkout, i18n, intercept } = serverApp();
    const gate = Promise.withResolvers<void>();
    intercept((path) =>
      path === "account/th" ? gate.promise.then(() => ({ default: { title: "บัญชี" } })) : undefined,
    );
    const route = routeReads<FakeRoute>(
      {
        id: "/$locale",
        options: {
          loader: () => i18n.forLocale("th").t.scope(account)("title"),
          head: () => i18n.forLocale("th").t.scope(checkout)("title"),
        },
      },
      { loader: [account], head: [checkout] },
    );
    const context = { params: { locale: "th" } };
    // beforeLoad starts every read but waits for none of the loader's (its data loads meanwhile).
    await route.options.beforeLoad?.(context);
    const { loader, head } = route.options;
    if (typeof loader !== "function" || head === undefined) throw new TypeError("not wrapped");
    const data = loader(context);
    let loaded = false;
    void Promise.resolve(data).then(() => {
      loaded = true;
      return undefined;
    });
    await flush();
    expect(loaded).toBe(false);
    gate.resolve();
    await expect(data).resolves.toBe("บัญชี");
    await expect(Promise.resolve(head(context))).resolves.toBe("ชำระเงิน");
  });

  it("wraps a loader given as { handler }", async () => {
    const { checkout, i18n } = serverApp();
    const route = routeReads<FakeRoute>(
      {
        id: "/a",
        options: { loader: { handler: () => i18n.forLocale("th").t.scope(checkout)("title") } },
      },
      { loader: [checkout] },
    );
    const { loader } = route.options;
    if (typeof loader !== "object") throw new TypeError("no handler");
    await expect(loader.handler({ params: { locale: "th" } })).resolves.toBe("ชำระเงิน");
  });

  it("does not run the route's beforeLoad once the navigation was cancelled", async () => {
    const { checkout } = serverApp();
    const original = vi.fn<() => void>();
    const route = routeReads<FakeRoute>(
      { id: "/a", options: { beforeLoad: original } },
      { beforeLoad: [checkout] },
    );
    const abortController = new AbortController();
    const pending = route.options.beforeLoad?.({ params: { locale: "th" }, abortController });
    abortController.abort();
    await pending;
    expect(original).not.toHaveBeenCalled();
  });

  it("loads in the locale param alone: not also the context's or the request's", async () => {
    const { calls, checkout, i18n } = serverApp();
    const set = createNamespaceSet(i18n);
    const route = routeReads<FakeRoute>(
      { id: "/$locale", options: {} },
      { beforeLoad: [checkout] },
    );
    await runWithLocale("en", () =>
      route.options.beforeLoad?.({
        // The deepest match holds every param of the page.
        matches: [{ routeId: "__root__", params: { locale: "th" } }],
        params: {},
        context: { namespaces: set, locale: "en" },
      }),
    );
    expect(of(calls, "th")).toEqual(["checkout/th"]);
    expect(Object.keys(set.dehydrate())).toEqual(["th"]);
  });
});

describe("withReads (React Router loaders and actions)", () => {
  it("loads what the module's loader and meta read in its params' locale, then calls it", async () => {
    const { calls, checkout, i18n } = serverApp();
    const loader = withReads(
      ({ params }: { params: { lang: "en" | "th" } }) =>
        i18n.forLocale(params.lang).t.scope(checkout)("title"),
      [checkout],
    );
    await expect(loader({ params: { lang: "th" } })).resolves.toBe("ชำระเงิน");
    expect(of(calls, "th")).toEqual(["checkout/th"]);
    // Loaded: the loader's own value, synchronously.
    expect(loader({ params: { lang: "th" } })).toBe("ชำระเงิน");
  });

  it("wraps once", () => {
    const { checkout } = serverApp();
    const loader = withReads(() => 1, [checkout]);
    expect(withReads(loader, [checkout])).toBe(loader);
  });

  it("keeps the function's own properties: clientLoader.hydrate", () => {
    const { checkout } = serverApp();
    const clientLoader = Object.assign(() => 1, { hydrate: true as const });
    expect(withReads(clientLoader, [checkout])).toHaveProperty("hydrate", true);
  });
});

describe("readsLoaded (route modules under Vitest)", () => {
  it("loads the reads in every locale of every instance", async () => {
    const { calls, checkout, i18n } = serverApp();
    await readsLoaded([checkout]);
    expect(calls.toSorted()).toEqual(["checkout/en", "checkout/th"]);
    expect(i18n.forLocale("th").t.scope(checkout)("title")).toBe("ชำระเงิน");
  });

  it("resolves at once with no instance or nothing to load", async () => {
    await expect(readsLoaded([])).resolves.toBeUndefined();
  });
});
