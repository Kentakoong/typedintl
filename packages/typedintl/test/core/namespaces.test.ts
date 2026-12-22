import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createIntl,
  defineI18n,
  defineMessages,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import type { NamespaceRuntimeOptions } from "../../src/namespace/index.js";
import {
  createNamespaceSet,
  hydrateNamespaces,
  namespaces,
  preloadNamespaces,
} from "../../src/namespace/index.js";
import { cpuMicrosAsync, inSequence, midpoint } from "../helpers/complexity.js";
import { ensure, flush, inBrowser, namespaceModules, retain } from "../helpers/namespaces.js";

interface AppOptions {
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
  readonly namespaces?: NamespaceRuntimeOptions | undefined;
}

/** An app whose namespaces are its catalog modules: `common`, `home` (`th` lacks `hello`), `auth`. */
function app(options: AppOptions = {}) {
  const modules = namespaceModules();
  const common = modules.namespace("common", { en: { ok: "OK" }, th: { ok: "ตกลง" } });
  const home = modules.namespace("home", {
    en: { title: "Home", hello: "Hi {name}" },
    th: { title: "หน้าแรก" },
  });
  const auth = modules.namespace("auth", {
    en: { title: "Sign in", login: { submit: "Log in" } },
    th: { title: "เข้าสู่ระบบ", login: { submit: "เข้า" } },
  });
  const i18n = defineI18n({
    locales: ["en", "th"],
    onMissing: options.onMissing,
    load: namespaces(options.namespaces),
  });
  return { ...modules, auth, common, home, i18n };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("namespace runtime: loading", () => {
  it("preload loads the namespace in the locale and its fallbacks, once", async () => {
    const { calls, home, i18n } = app();
    const th = await i18n.preload("th", { namespaces: [home] });
    // On a server every fallback loads with its locale.
    expect(calls.toSorted()).toEqual(["home/en", "home/th"]);
    const t = th.t.scope(home);
    expect(t("title")).toBe("หน้าแรก");
    expect(t("hello", { name: "Ada" })).toBe("Hi Ada");
    await i18n.preload("th", { namespaces: [home] });
    expect(calls).toHaveLength(2);
  });

  it("loadNamespace resolves to the namespace's translator in the locale asked for", async () => {
    const { auth, calls, i18n } = app();
    const t = await i18n.intl.loadNamespace(auth, "th");
    expect(t("login.submit")).toBe("เข้า");
    expect(calls.toSorted()).toEqual(["auth/en", "auth/th"]);
    const tEn = await i18n.intl.loadNamespace(auth);
    expect(tEn("title")).toBe("Sign in");
    expect(calls).toHaveLength(2);
    // A subtree of it, synchronously, once loaded.
    expect(i18n.forLocale("th").t.scope(auth, "login")("submit")).toBe("เข้า");
  });

  it("a locale's base catalog holds no namespace: loading it imports nothing", async () => {
    const { calls, i18n } = app();
    await i18n.preload("th");
    await i18n.intl.setLocale("th");
    expect(calls).toEqual([]);
  });

  it("reports a key of an unloaded namespace as not-loaded and loads it", async () => {
    const events: MissingTranslationEvent[] = [];
    const { auth, calls, common, i18n, id } = app({
      onMissing: (event) => {
        events.push(event);
      },
    });
    const th = await i18n.preload("th", { namespaces: [common] });
    const t = th.t.scope(auth);
    expect(t("title")).not.toBe("เข้าสู่ระบบ");
    expect(events).toEqual([
      { locale: "th", key: `${id("auth")}.title`, reason: "not-loaded", namespace: id("auth") },
    ]);
    await flush();
    expect(calls).toContain("auth/th");
    expect(t("title")).toBe("เข้าสู่ระบบ");
  });

  it("a plain miss in a loaded namespace stays a plain miss", async () => {
    const events: MissingTranslationEvent[] = [];
    const { common, i18n, id } = app({
      onMissing: (event) => {
        events.push(event);
      },
    });
    const th = await i18n.preload("th", { namespaces: [common] });
    const anyT: (key: string) => unknown = th.t.scope(common);
    anyT("nope");
    expect(events).toEqual([{ locale: "th", key: `${id("common")}.nope` }]);
  });

  it("a key served by a fallback while its own namespace is unloaded is reported too", async () => {
    const events: MissingTranslationEvent[] = [];
    const { common, i18n, id } = app({
      onMissing: (event) => {
        events.push(event);
      },
    });
    await i18n.preload("en", { namespaces: [common] });
    const t = i18n.forLocale("th").t.scope(common);
    expect(t("ok")).toBe("OK");
    expect(events).toEqual([
      {
        locale: "th",
        key: `${id("common")}.ok`,
        fallbackLocale: "en",
        reason: "not-loaded",
        namespace: id("common"),
      },
    ]);
    await flush();
    expect(t("ok")).toBe("ตกลง");
  });

  it("the render hook resolves once the namespace and its fallbacks loaded", async () => {
    const { calls, home, i18n, id } = app();
    const th = i18n.forLocale("th");
    const pending = ensure(th, id("home"));
    expect(pending).toBeInstanceOf(Promise);
    expect(ensure(th, id("home"))).toBe(pending);
    await pending;
    expect(calls.toSorted()).toEqual(["home/en", "home/th"]);
    expect(ensure(th, id("home"))).toBeUndefined();
    expect(th.t.scope(home)("title")).toBe("หน้าแรก");
  });

  it("warns of a render-time load in the browser only: a server has nothing to start it ahead", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const server = app();
    await ensure(server.i18n.forLocale("th"), server.id("home"));
    expect(warn).not.toHaveBeenCalled();
    vi.stubGlobal("window", globalThis);
    const browser = app();
    await ensure(browser.i18n.forLocale("th"), browser.id("home"));
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("started loading during render"),
    );
  });

  it("onRenderLoad hears each render-time load once, in place of the warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const seen: string[] = [];
    const { i18n, id } = app({
      namespaces: {
        onRenderLoad: (locale, namespace) => {
          seen.push(`${locale}:${namespace}`);
        },
      },
    });
    const th = i18n.forLocale("th");
    const pending = ensure(th, id("common"));
    expect(ensure(th, id("common"))).toBe(pending);
    await pending;
    expect(ensure(th, id("common"))).toBeUndefined();
    expect(seen).toEqual([`th:${id("common")}`]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("an id no module defined suspends nothing", () => {
    const { i18n } = app();
    expect(ensure(i18n.intl, "nothing/here")).toBeUndefined();
  });

  it("without a React binding, a locale switch loads every loaded namespace", async () => {
    const { auth, calls, common, i18n } = app();
    await i18n.preload("en", { namespaces: [common, auth] });
    calls.length = 0;
    await i18n.intl.setLocale("th");
    expect(calls.toSorted()).toEqual(["auth/th", "common/th"]);
    expect(i18n.intl.t.scope(common)("ok")).toBe("ตกลง");
  });

  it("a mounted unscoped useTranslations() switches with every loaded namespace", async () => {
    const { auth, calls, common, home, i18n, id } = app();
    await i18n.preload("en", { namespaces: [common, auth] });
    const releaseCommon = retain(i18n.intl, id("common"));
    const releaseAll = retain(i18n.intl, "");
    calls.length = 0;
    await i18n.intl.setLocale("th");
    expect(calls.toSorted()).toEqual(["auth/th", "common/th"]);
    // Released (twice: a no-op), only `common` stays mounted, and it loaded in `en` already.
    releaseAll();
    releaseAll();
    await i18n.preload("th", { namespaces: [home] });
    calls.length = 0;
    await i18n.intl.setLocale("en");
    expect(calls).toEqual([]);
    releaseCommon();
  });

  it("localeSwitch: mounted loads only the namespaces mounted components read", async () => {
    const { auth, calls, common, i18n, id } = app();
    await i18n.preload("en", { namespaces: [common, auth] });
    const release = retain(i18n.intl, id("common"));
    calls.length = 0;
    await i18n.intl.setLocale("th");
    expect(calls).toEqual(["common/th"]);
    release();
  });

  it("localeSwitch: loaded loads every loaded namespace, mounted or not", async () => {
    const { auth, calls, common, i18n, id } = app({ namespaces: { localeSwitch: "loaded" } });
    await i18n.preload("en", { namespaces: [common, auth] });
    const release = retain(i18n.intl, id("common"));
    calls.length = 0;
    await i18n.intl.setLocale("th");
    expect(calls.toSorted()).toEqual(["auth/th", "common/th"]);
    release();
  });

  it("a failed namespace load rejects preload, and a later preload retries it", async () => {
    const { common, i18n, intercept } = app();
    intercept((path) => (path === "common/en" ? Promise.reject(new Error("offline")) : undefined));
    await expect(i18n.preload("en", { namespaces: [common] })).rejects.toThrow("offline");
    intercept(undefined);
    const en = await i18n.preload("en", { namespaces: [common] });
    expect(en.t.scope(common)("ok")).toBe("OK");
  });

  it("a namespace defined again (a hot update) reloads where it had loaded", async () => {
    const modules = namespaceModules();
    const first = modules.namespace("hot", { en: { title: "Old" } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    expect((await i18n.intl.loadNamespace(first))("title")).toBe("Old");
    const second = modules.namespace("hot", { en: { title: "New" } });
    await flush();
    expect(i18n.intl.t.scope(second)("title")).toBe("New");
    expect(modules.calls).toEqual(["hot/en", "hot/en"]);
  });
});

describe("defineMessages without the plugin", () => {
  it("carries the default locale's words: t.scope reads them with no load", () => {
    const home = defineMessages({ title: "Home", hello: "Hi {name}" });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    const t = i18n.intl.t.scope(home);
    expect(t("title")).toBe("Home");
    expect(t("hello", { name: "Ada" })).toBe("Hi Ada");
  });

  it("loadNamespace resolves at once, and other locales fall back to the default's words", async () => {
    const home = defineMessages({ title: "Home", nested: { deep: "Deep" } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    expect((await i18n.intl.loadNamespace(home))("title")).toBe("Home");
    const de = await i18n.intl.loadNamespace(home, "de");
    expect(de("title")).toBe("Home");
    expect(i18n.forLocale("de").t.scope(home, "nested")("deep")).toBe("Deep");
    await i18n.intl.setLocale("de");
    expect(i18n.intl.t.scope(home)("title")).toBe("Home");
  });

  it("needs no render-time load in the default locale, nor in one without a module", () => {
    const home = defineMessages({ title: "Home" });
    const seen: string[] = [];
    const i18n = defineI18n({
      locales: ["en", "de"],
      load: namespaces({
        onRenderLoad: (locale, namespace) => {
          seen.push(`${locale}:${namespace}`);
        },
      }),
    });
    const id = namespaceIdOf(i18n.intl, home);
    expect(ensure(i18n.forLocale("en"), id)).toBeUndefined();
    expect(ensure(i18n.forLocale("de"), id)).toBeUndefined();
    expect(seen).toEqual([]);
  });

  it("merges each handle's words under its own id, in whole-catalog apps too", () => {
    const one = defineMessages({ title: "One" });
    const two = defineMessages({ title: "Two" });
    const i18n = defineI18n({ messages: { common: { ok: "OK" } } });
    const snapshot = i18n.intl.getSnapshot();
    expect(i18n.intl.t.scope(one)("title")).toBe("One");
    expect(i18n.intl.t.scope(two)("title")).toBe("Two");
    expect(i18n.intl.t("common.ok")).toBe("OK");
    // Read for the first time: nothing rendered with it before, so nothing is notified.
    expect(i18n.intl.getSnapshot()).toBe(snapshot);
    const intl = createIntl({ defaultLocale: "en", locales: { en: {}, de: {} } });
    expect(intl.t.scope(one)("title")).toBe("One");
  });

  it("a value that is not a namespace is refused", () => {
    // @ts-expect-error -- words are not a namespace
    expect(() => defineMessages("Home")).toThrow("defineMessages() takes an object");
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    const scope: unknown = Reflect.get(i18n.intl.t, "scope");
    const call = (): unknown =>
      typeof scope === "function" ? Reflect.apply(scope, i18n.intl.t, [{ title: "Home" }]) : 0;
    expect(call).toThrow("Expected a namespace");
  });
});

/** The key a namespace value reads under on `intl` (its id). */
function namespaceIdOf(intl: object, namespace: unknown): string {
  const keyOf: unknown = Reflect.get(intl, Symbol.for("typedintl.namespaceKey"));
  return typeof keyOf === "function" ? String(Reflect.apply(keyOf, intl, [namespace])) : "";
}

describe("namespace sets: server render state for hydration", () => {
  it("dehydrates the namespaces one request preloaded and hydrates the same set", async () => {
    const server = app();
    const request = createNamespaceSet(server.i18n);
    await request.preload("th", [server.home, server.common]);
    const view = server.i18n.forLocale("th");
    // Another request on the same instance: never in this request's state.
    await server.i18n.preload("th", { namespaces: [server.auth] });
    const state: unknown = JSON.parse(JSON.stringify(request.dehydrate()));
    // `th`'s `home` lacks `hello`: the page needs `en`'s too, which a browser loads on demand.
    expect(state).toEqual({
      th: [server.id("home"), server.id("common")],
      en: [server.id("home")],
    });

    // The browser build defines the same ids (the plugin names them alike in both builds).
    server.calls.length = 0;
    const client = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    await hydrateNamespaces(client, state);
    expect(server.calls.toSorted()).toEqual(["common/th", "home/en", "home/th"]);
    const hydrated = client.forLocale("th");
    expect(hydrated.t.scope(server.home)("title")).toBe(view.t.scope(server.home)("title"));
    expect(hydrated.t.scope(server.common)("ok")).toBe(view.t.scope(server.common)("ok"));
  });

  it("a namespace set skips preload once the locale and its namespaces loaded", async () => {
    const { auth, common, home, i18n, id } = app();
    const preload = vi.fn<typeof i18n.preload>(i18n.preload);
    const request = createNamespaceSet({ ...i18n, preload });
    await request.preload("th", [common, home]);
    expect(preload).toHaveBeenCalledTimes(1);
    await request.preload("th", [common, home]);
    expect(preload).toHaveBeenCalledTimes(1);
    await request.preload("th", [common, auth]);
    expect(preload).toHaveBeenLastCalledWith("th", { namespaces: [id("common"), id("auth")] });
    expect(request.dehydrate()).toEqual({
      th: [id("common"), id("home"), id("auth")],
      en: [id("home")],
    });
  });

  it("a warm preload returns undefined, and each request records only its own", async () => {
    const { calls, common, home, i18n, id } = app();
    const request = createNamespaceSet(i18n);
    const cold = request.preload("th", [common]);
    expect(cold).toBeInstanceOf(Promise);
    await cold;
    expect(request.preload("th", [common])).toBeUndefined();
    const loaded = calls.length;
    // The next request on the warm instance: no promise and no import for what loaded.
    const next = createNamespaceSet(i18n);
    expect(next.preload("th", [common])).toBeUndefined();
    await next.preload("th", [home]);
    expect(next.preload("th", [home, common])).toBeUndefined();
    expect(calls.length).toBeGreaterThan(loaded);
    expect(request.dehydrate()).toEqual({ th: [id("common")] });
    expect(next.dehydrate()).toEqual({ th: [id("common"), id("home")], en: [id("home")] });
    expect(createNamespaceSet(i18n).dehydrate()).toEqual({});
  });

  it("records what a render used, and drops names no module defined", () => {
    const { i18n, id } = app();
    const request = createNamespaceSet(i18n);
    request.record("th", id("home"));
    request.record("th", id("home"));
    request.record("th", "nope/unknown");
    request.record("xx", id("home"));
    request.record("th", "");
    request.record("th", "x".repeat(513));
    expect(request.dehydrate()).toEqual({ th: [id("home")] });
  });

  it("dehydrateUntil sends what loaded so far, and then what the render recorded", async () => {
    const { common, home, i18n, id } = app();
    const request = createNamespaceSet(i18n);
    await request.preload("th", [common]);
    const finished = Promise.withResolvers<void>();
    const { preloaded, rendered } = request.dehydrateUntil(finished.promise);
    expect(preloaded).toEqual({ th: [id("common")] });
    // The render loads and records `home` (and needs `en`'s, which `th` falls back to).
    await i18n.intl.loadNamespace(home, "th");
    request.record("th", id("home"));
    finished.resolve();
    await expect(rendered).resolves.toEqual({ th: [id("home")], en: [id("home")] });
  });

  it("dehydrateUntil settles with what was recorded when the render failed", async () => {
    const { i18n, id } = app();
    const request = createNamespaceSet(i18n);
    const { rendered } = request.dehydrateUntil(Promise.reject(new Error("aborted")));
    request.record("th", id("common"));
    await expect(rendered).resolves.toEqual({ th: [id("common")] });
  });

  it("hydrateNamespaces ignores unknown locales and values that are not namespace lists", async () => {
    const client = app();
    await hydrateNamespaces(client.i18n, null);
    await hydrateNamespaces(client.i18n, ["th"]);
    await hydrateNamespaces(client.i18n, {
      xx: [client.id("common")],
      th: client.id("common"),
      en: [1, "", "x".repeat(600)],
    });
    await hydrateNamespaces(
      client.i18n,
      JSON.parse(`{"__proto__": {"th": ["${client.id("common")}"]}}`),
    );
    expect(client.calls).toEqual([]);
  });

  it("hydrateNamespaces does not wait for ids whose modules are not defined yet", async () => {
    const modules = namespaceModules();
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const settled = vi.fn<() => void>();
    const hydrating = hydrateNamespaces(i18n, { th: [modules.id("later")] }).then(settled);
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);
    await hydrating;
    expect(modules.calls).toEqual([]);
    // The chunk that defines it evaluates: it loads in the page's locale at once.
    const later = modules.namespace("later", { en: { title: "Later" }, th: { title: "ทีหลัง" } });
    await flush();
    expect(modules.calls).toContain("later/th");
    expect(i18n.forLocale("th").t.scope(later)("title")).toBe("ทีหลัง");
    // Defined once more (another chunk): nothing loads twice.
    const loads = modules.calls.length;
    modules.namespace("other", { en: { title: "Other" } });
    await flush();
    expect(modules.calls).toHaveLength(loads);
  });

  it("hydrateNamespaces waits for the defined ids and rejects with a failed load", async () => {
    const { common, i18n, id, intercept } = app();
    const gate = Promise.withResolvers<void>();
    intercept((path) =>
      path === "common/th" ? gate.promise.then(() => ({ default: { ok: "ตกลง" } })) : undefined,
    );
    const settled = vi.fn<() => void>();
    const hydrating = hydrateNamespaces(i18n, { th: [id("common")] }).then(settled);
    await flush();
    expect(settled).not.toHaveBeenCalled();
    gate.resolve();
    await hydrating;
    expect(i18n.forLocale("th").t.scope(common)("ok")).toBe("ตกลง");

    const failing = app();
    failing.intercept(() => Promise.reject(new Error("offline")));
    await expect(hydrateNamespaces(failing.i18n, { th: [failing.id("common")] })).rejects.toThrow(
      "offline",
    );
    const errors: unknown[] = [];
    await hydrateNamespaces(
      failing.i18n,
      { en: [failing.id("home")] },
      {
        onLoadError: (_error, failure) => {
          errors.push(failure);
        },
      },
    );
    expect(errors).toEqual([{ locale: "en", namespaces: [failing.id("home")] }]);
  });

  it("hydrateNamespaces takes dehydrateUntil's output and loads the late list as it arrives", async () => {
    const { calls, i18n, id } = app();
    const late = Promise.withResolvers<unknown>();
    const hydrating = hydrateNamespaces(i18n, {
      preloaded: { th: [id("common")] },
      rendered: late.promise,
    });
    await flush();
    expect(calls).toContain("common/th");
    late.resolve({ th: [id("home")] });
    await hydrating;
    expect(calls).toContain("home/th");
    // A late list that never arrives (the server failed) counts as empty.
    await hydrateNamespaces(i18n, {
      preloaded: { th: [id("auth")] },
      rendered: Promise.reject(new Error("stream closed")),
    });
    expect(calls).toContain("auth/th");
  });

  it("a namespace set rejects like preload for an unknown locale, and records nothing", async () => {
    const { common, i18n } = app();
    const request = createNamespaceSet(i18n);
    // A locale outside the type, as a route param could be at runtime.
    const pending: unknown = Reflect.apply(request.preload, undefined, ["xx", [common]]);
    await expect(pending).rejects.toThrow('Unknown locale "xx"');
    expect(request.dehydrate()).toEqual({});
  });
});

describe("namespaces in the browser: fallbacks load on demand", () => {
  it("a complete namespace downloads no fallback module", async () => {
    const { auth, calls, common, i18n } = inBrowser(() => app());
    const th = await i18n.preload("th", { namespaces: [common, auth] });
    expect(calls.toSorted()).toEqual(["auth/th", "common/th"]);
    expect(th.t.scope(common)("ok")).toBe("ตกลง");
  });

  it("a key the locale lacks loads its fallback's module, reports not-loaded, then falls back", async () => {
    const events: MissingTranslationEvent[] = [];
    const { calls, home, i18n, id } = inBrowser(() =>
      app({
        onMissing: (event) => {
          events.push(event);
        },
      }),
    );
    const th = await i18n.preload("th", { namespaces: [home] });
    expect(calls).toEqual(["home/th"]);
    const t = th.t.scope(home);
    expect(t("hello", { name: "Ada" })).not.toBe("Hi Ada");
    expect(events).toEqual([
      { locale: "th", key: `${id("home")}.hello`, reason: "not-loaded", namespace: id("home") },
    ]);
    await flush();
    expect(calls.toSorted()).toEqual(["home/en", "home/th"]);
    expect(t("hello", { name: "Ada" })).toBe("Hi Ada");
  });

  it("a miss that downloads a fallback's words says so once, in development", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, home, i18n, id } = inBrowser(() => app());
    const th = await i18n.preload("th", { namespaces: [home] });
    const t = th.t.scope(home);
    t("hello", { name: "Ada" });
    t("hello", { name: "Grace" });
    await flush();
    expect(calls.toSorted()).toEqual(["home/en", "home/th"]);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      `[typedintl] "th" lacks "${id("home")}.hello": it loads namespace "${id("home")}" in "en" ` +
        "(translate it, or set preloadFallbacks)",
    );
    // A complete namespace stays quiet.
    warn.mockClear();
    expect(th.t.scope(home)("title")).toBe("หน้าแรก");
    expect(warn).not.toHaveBeenCalled();
  });

  it("a switch to a locale that lacks some words loads its fallback first: no key renders", async () => {
    const modules = namespaceModules();
    const page = modules.namespace("page", {
      en: { title: "Page", only: "Only English" },
      fr: { title: "Page", only: "Seulement" },
      de: { title: "Seite" },
      th: { title: "หน้า", only: "เท่านั้น" },
    });
    const i18n = inBrowser(() =>
      defineI18n({ load: namespaces(), locales: ["en", "fr", "de", "th"] }),
    );
    await i18n.intl.setLocale("fr");
    await i18n.intl.loadNamespace(page);
    // Rendered: a switch loads it in the new locale.
    retain(i18n.intl, modules.id("page"));
    expect(modules.calls).toEqual(["page/fr"]);
    // Thai holds every word French does: no fallback downloads.
    await i18n.intl.setLocale("th");
    expect(modules.calls.toSorted()).toEqual(["page/fr", "page/th"]);
    await i18n.intl.setLocale("de");
    expect(i18n.intl.t.scope(page)("title")).toBe("Seite");
    expect(i18n.intl.t.scope(page)("only")).toBe("Only English");
    expect(modules.calls.toSorted()).toEqual(["page/de", "page/en", "page/fr", "page/th"]);
  });

  it("preloadFallbacks loads them with every namespace, as the server does", async () => {
    const { calls, common, i18n } = inBrowser(() =>
      app({ namespaces: { preloadFallbacks: true } }),
    );
    await i18n.preload("th", { namespaces: [common] });
    expect(calls.toSorted()).toEqual(["common/en", "common/th"]);
  });

  it("a regional locale loads its parent with it, and only the default on demand", async () => {
    const modules = namespaceModules();
    const common = modules.namespace("common", {
      en: { ok: "OK", cancel: "Cancel" },
      fr: { ok: "D'accord", cancel: "Annuler" },
      "fr-CA": { ok: "Correct" },
    });
    const i18n = inBrowser(() =>
      defineI18n({ load: namespaces(), locales: ["en", "fr", "fr-CA"] }),
    );
    const view = await i18n.preload("fr-CA", { namespaces: [common] });
    expect(modules.calls.toSorted()).toEqual(["common/fr", "common/fr-CA"]);
    expect(view.t.scope(common)("cancel")).toBe("Annuler");
    expect(view.t.scope(common)("ok")).toBe("Correct");
  });

  it("an import()-preload in a sparse regional locale loads its parent alone, as a render does", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // This test's instance only: `preloadNamespaces` reaches every instance of the realm.
    registry().watchers.clear();
    const modules = namespaceModules();
    // No `de-CH` module: complete in `de`, its parent.
    const checkout = modules.namespace("checkout", {
      en: { title: "Checkout", card: "Card number" },
      de: { title: "Kasse", card: "Kartennummer" },
    });
    const i18n = inBrowser(() =>
      defineI18n({ load: namespaces(), locales: ["en", "de", "de-CH"] }),
    );
    vi.stubGlobal("window", {});
    await i18n.intl.setLocale("de-CH");
    // The plugin's `import()` wrapper, then the lazy module's first render, before the words came.
    preloadNamespaces([checkout]);
    const rendering = ensure(i18n.intl, modules.id("checkout"));
    expect(rendering).toBeInstanceOf(Promise);
    await rendering;
    await flush();
    expect(i18n.intl.t.scope(checkout)("card")).toBe("Kartennummer");
    await flush();
    expect(modules.calls).toEqual(["checkout/de"]);
    // The render joined the preload's load: it did not start one.
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("during render"));
  });

  it("the server records a fallback only for a module that lacks some of its messages", async () => {
    const modules = namespaceModules();
    const cart = modules.namespace("cart", {
      en: { items_one: "{count} item", items_other: "{count} items" },
      th: { items_other: "{count} ชิ้น" },
    });
    const menu = modules.namespace("menu", {
      en: { open: "Open", close: "Close" },
      th: { open: "เปิด", close: "ปิด" },
    });
    const server = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const request = createNamespaceSet(server);
    await request.preload("th", [cart, menu]);
    expect(request.dehydrate()).toEqual({
      th: [modules.id("cart"), modules.id("menu")],
      en: [modules.id("cart")],
    });
    modules.calls.length = 0;
    const browser = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    await hydrateNamespaces(browser, request.dehydrate());
    expect(modules.calls.toSorted()).toEqual(["cart/en", "cart/th", "menu/th"]);
    expect(browser.forLocale("th").t.scope(cart)("items_one", { count: "1" })).toBe("1 item");
  });
});

describe("namespace sets: isLoaded", () => {
  it("answers for what a preload loaded, on every set of the instance, and loads nothing", async () => {
    const { calls, common, home, i18n } = app();
    const request = createNamespaceSet(i18n);
    expect(request.isLoaded("th", [common])).toBe(false);
    expect(request.isLoaded("th", [])).toBe(true);
    await flush();
    expect(calls).toEqual([]);
    await request.preload("th", [common]);
    expect(request.isLoaded("th", [common])).toBe(true);
    expect(request.isLoaded("th", [common, home])).toBe(false);
    expect(request.isLoaded("en", [common])).toBe(true);
    // Loaded by `i18n.preload`, not by a set: another set of the instance sees it too.
    await i18n.preload("th", { namespaces: [home] });
    const other = createNamespaceSet(i18n);
    expect(other.isLoaded("th", [common, home])).toBe(true);
    // A question records nothing.
    expect(other.dehydrate()).toEqual({});
  });

  it("answers for what hydration loaded", async () => {
    const { common, home, i18n, id } = inBrowser(() => app());
    const set = createNamespaceSet(i18n);
    await hydrateNamespaces(i18n, { th: [id("home")] });
    expect(set.isLoaded("th", [home])).toBe(true);
    expect(set.isLoaded("th", [common])).toBe(false);
    expect(set.isLoaded("en", [common])).toBe(false);
  });

  it("answers for what a locale switch loaded for mounted namespaces", async () => {
    const { auth, calls, common, i18n, id } = app();
    const set = createNamespaceSet(i18n);
    await set.preload("en", [common, auth]);
    const release = retain(i18n.intl, id("common"));
    expect(set.isLoaded("th", [common])).toBe(false);
    await i18n.intl.setLocale("th");
    // The switch loaded what is mounted, and only that.
    expect(set.isLoaded("th", [common])).toBe(true);
    expect(set.isLoaded("th", [auth])).toBe(false);
    calls.length = 0;
    expect(set.preload("th", [common])).toBeUndefined();
    expect(calls).toEqual([]);
    release();
  });

  it("an unknown locale is never loaded", () => {
    const { common, i18n } = app();
    const set = createNamespaceSet(i18n);
    // Locales outside the type, as a route param could be at runtime.
    expect(Reflect.apply(set.isLoaded, undefined, ["fr", []])).toBe(false);
    expect(Reflect.apply(set.isLoaded, undefined, ["__proto__", [common]])).toBe(false);
  });

  it("a namespace not translated into a locale is loaded once its fallback's module is", async () => {
    const modules = namespaceModules();
    const only = modules.namespace("only", { en: { title: "Only" } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const set = createNamespaceSet(i18n);
    // `th` has no module of it: a `th` page renders `en`'s words, so it waits for them.
    expect(set.isLoaded("th", [only])).toBe(false);
    expect(ensure(i18n.forLocale("th"), modules.id("only"))).toBeInstanceOf(Promise);
    await set.preload("th", [only]);
    expect(set.isLoaded("th", [only])).toBe(true);
    expect(i18n.forLocale("th").t.scope(only)("title")).toBe("Only");
    // The page needs `en`'s module: the set sends it.
    expect(set.dehydrate()).toEqual({ th: [modules.id("only")], en: [modules.id("only")] });
    expect(modules.calls).toEqual(["only/en"]);
  });

  it("in the browser, a render waits for the fallback of a namespace its locale lacks", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const modules = namespaceModules();
    const only = modules.namespace("only", { en: { title: "Only" } });
    const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
    const th = i18n.forLocale("th");
    const pending = inBrowser(() => ensure(th, modules.id("only")));
    expect(pending).toBeInstanceOf(Promise);
    await pending;
    expect(ensure(th, modules.id("only"))).toBeUndefined();
    expect(th.t.scope(only)("title")).toBe("Only");
    expect(modules.calls).toEqual(["only/en"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a locale switch loads the fallback of a mounted namespace the new locale lacks", async () => {
    const modules = namespaceModules();
    const only = modules.namespace("only", { en: { title: "Only" }, de: { title: "Nur" } });
    const i18n = inBrowser(() =>
      defineI18n({ load: namespaces(), locales: ["en", "de", "th"], fallbackLocale: "de" }),
    );
    await i18n.preload("en", { namespaces: [only] });
    const release = retain(i18n.intl, modules.id("only"));
    // `th` has no module of it: it renders `de`'s (its fallback), loaded before the switch.
    await i18n.intl.setLocale("th");
    expect(modules.calls).toEqual(["only/en", "only/de"]);
    expect(ensure(i18n.intl, modules.id("only"))).toBeUndefined();
    expect(i18n.intl.t.scope(only)("title")).toBe("Nur");
    release();
  });

  it("is false while a load is in flight and after it failed, true once a retry loaded", async () => {
    const { common, i18n, intercept } = app();
    let fail = true;
    const gate = Promise.withResolvers<void>();
    intercept((path) =>
      path === "common/th"
        ? gate.promise.then(() => {
            if (fail) throw new Error("offline");
            return { default: { ok: "ตกลง" } };
          })
        : undefined,
    );
    const set = createNamespaceSet(i18n);
    const pending = set.preload("th", [common]);
    await flush();
    expect(set.isLoaded("th", [common])).toBe(false);
    gate.resolve();
    await expect(pending).rejects.toThrow("offline");
    expect(set.isLoaded("th", [common])).toBe(false);
    expect(set.dehydrate()).toEqual({});
    fail = false;
    await set.preload("th", [common]);
    expect(set.isLoaded("th", [common])).toBe(true);
  });

  it("in a whole-catalog app, what a render recorded is sent but never loaded", () => {
    let loads = 0;
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: { common: { ok: "OK" } },
      load: (locale) => {
        loads++;
        return Promise.resolve({ common: { ok: locale } });
      },
    });
    const set = createNamespaceSet(i18n);
    // `<IntlProvider namespaceSet>` records each `useTranslations`, loaded or not.
    set.record("th", "common");
    expect(set.dehydrate()).toEqual({ th: ["common"] });
    expect(set.isLoaded("th", [])).toBe(false);
    expect(loads).toBe(0);
  });
});

/**
 * `apps` apps of `count` namespaces each, defined once. Each call hydrates a new instance of
 * every app, one after another, and returns the CPU time (µs) of the hydrations alone.
 */
function hydrations(apps: number, count: number): () => Promise<number> {
  const defined = Array.from({ length: apps }, () => {
    const modules = namespaceModules();
    const names = Array.from({ length: count }, (_, index) => `n${index}`);
    for (const name of names) modules.namespace(name, { en: { title: name } });
    return { en: names.map((name) => modules.id(name)) };
  });
  return () => {
    const prepared = defined.map((state) => ({
      i18n: defineI18n({ load: namespaces(), locales: ["en"] }),
      state,
    }));
    return cpuMicrosAsync(() =>
      inSequence(apps, async (index) => {
        const next = prepared[index];
        if (next !== undefined) await hydrateNamespaces(next.i18n, next.state);
      }),
    );
  };
}

describe("namespace runtime: budgets", () => {
  it("hydration loads at most 4096 namespaces", async () => {
    const modules = namespaceModules();
    const names = Array.from({ length: 4100 }, (_, index) => `n${index}`);
    for (const name of names) modules.namespace(name, { en: { title: name } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    await hydrateNamespaces(i18n, { en: names.map((name) => modules.id(name)) });
    expect(modules.calls).toHaveLength(4096);
    expect(modules.calls).not.toContain("n4096/en");
  });

  // A run is a few tenths of a second of CPU, but wall-clock time on a machine with many times
  // more runnable processes than cores is many times that: hence the timeout above the default.
  it("loading namespaces costs time linear in their number", { timeout: 30_000 }, async () => {
    // Both samples load 4000 namespaces: as eight apps of 500, then as one app. Equal work for
    // equal time, so a sample is never so short that a lucky one sets the limit, and a slow runner
    // or a collection weighs on both alike. Linear reads 1 to 2x (the one app keeps more alive);
    // each load copying the set of those before it reads 4x. CPU time, alternated, the best of 5.
    const inEight = hydrations(8, 500);
    const inOne = hydrations(1, 4000);
    await inEight();
    await inOne();
    const samples = await inSequence(5, async () => ({
      split: await inEight(),
      whole: await inOne(),
    }));
    const split = Math.min(...samples.map((sample) => sample.split));
    const whole = Math.min(...samples.map((sample) => sample.whole));
    expect(
      whole / split,
      `${whole} µs for 4000 namespaces, against ${split} µs for 8 x 500`,
    ).toBeLessThan(midpoint(1, 8));
  });
});
