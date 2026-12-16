import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defineI18n,
  glob,
  lazyMessages,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import { createNamespaceSet, hydrateNamespaces, splitNamespaces } from "../../src/split/index.js";

type Contract = {
  readonly pages: { readonly shared: string; readonly home: { readonly title: string } };
  readonly common: { readonly ok: string };
};

const PATTERN = "locales/{namespace}/{locale}.ts";

/** `pages` is an ancestor module of `pages.home`. */
const MODULES: Readonly<Record<string, Record<string, string>>> = {
  "./locales/pages/en.ts": { shared: "Pages" },
  "./locales/pages/home/en.ts": { title: "Home" },
  "./locales/pages/home/th.ts": { title: "TH-Home" },
  "./locales/common/en.ts": { ok: "OK" },
  "./locales/common/th.ts": { ok: "TH-OK" },
};

const ENSURE = Symbol.for("typedintl.ensure");

interface AppOptions {
  /** Imports of `common/th` that fail first. */
  readonly failures?: number;
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
}

function app(options: AppOptions = {}) {
  const calls: string[] = [];
  const failures = { left: options.failures ?? 0 };
  const modules: Record<string, () => Promise<unknown>> = {};
  for (const [path, catalog] of Object.entries(MODULES)) {
    modules[path] = () => {
      calls.push(path);
      if (failures.left > 0 && path.includes("common/th")) {
        failures.left--;
        return Promise.reject(new Error("chunk failed"));
      }
      return Promise.resolve({ default: catalog });
    };
  }
  const i18n = defineI18n({
    locales: ["en", "th"],
    messages: lazyMessages<Contract>(),
    load: splitNamespaces(modules, { pattern: PATTERN }),
    onMissing: options.onMissing,
  });
  const ensure = (locale: "en" | "th", namespace: string): unknown => {
    const hook: unknown = Reflect.get(i18n.forLocale(locale), ENSURE);
    return typeof hook === "function" ? Reflect.apply(hook, undefined, [namespace]) : "no hook";
  };
  /** Untyped `t` of a locale, for keys the test builds. */
  const t = (locale: "en" | "th", key: string): unknown =>
    Reflect.apply(i18n.forLocale(locale).t, undefined, [key]);
  return { calls, ensure, i18n, t };
}

/** `preload` with names that are not namespaces of the contract, as requests may send. */
const preloadNames = async (
  i18n: { readonly preload: (...args: never[]) => Promise<unknown> },
  locale: string,
  namespaces: readonly string[],
): Promise<void> => {
  await Reflect.apply(i18n.preload, i18n, [locale, { namespaces }]);
};

const tick = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
const importsOf = (calls: readonly string[], part: string): number =>
  calls.filter((call) => call.includes(part)).length;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("split namespaces: a namespace below an ancestor module", () => {
  it("is complete once preloaded: no render-time load, and the namespace set skips preload", async () => {
    const { calls, ensure, i18n } = app();
    const preload = vi.fn<typeof i18n.preload>(i18n.preload);
    const request = createNamespaceSet({ ...i18n, preload });
    await request.preload("en", ["pages.home", "common"]);
    expect(ensure("en", "pages.home")).toBeUndefined();
    expect(ensure("en", "common")).toBeUndefined();
    await createNamespaceSet({ ...i18n, preload }).preload("en", ["pages.home"]);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(importsOf(calls, "pages/en")).toBe(1);
  });

  it("is complete in a locale whose fallback holds the ancestor", async () => {
    const { ensure, i18n, t } = app();
    await i18n.preload("th", { namespaces: ["pages.home"] });
    expect(ensure("th", "pages.home")).toBeUndefined();
    expect(t("th", "pages.home.title")).toBe("TH-Home");
  });

  it("a render-time load of a message path settles once instead of suspending forever", async () => {
    const { ensure, i18n } = app();
    await i18n.preload("en");
    const first = ensure("en", "pages.home.title");
    expect(first).toBeInstanceOf(Promise);
    await first;
    expect(ensure("en", "pages.home.title")).toBeUndefined();
  });
});

describe("split namespaces: names that hold no namespace", () => {
  it("a message path in hydrate state never replaces the loaded message", async () => {
    const { i18n, t } = app();
    await i18n.preload("en", { namespaces: ["pages.home"] });
    await hydrateNamespaces(i18n, { en: ["pages.home.title", "pages.home.title.x"] });
    expect(t("en", "pages.home.title")).toBe("Home");
    await preloadNames(i18n, "en", ["common.ok"]);
    await i18n.preload("en", { namespaces: ["common"] });
    expect(t("en", "common.ok")).toBe("OK");
  });

  it("unknown names load, merge and keep nothing (split and glob sources)", async () => {
    const split = app();
    await split.i18n.preload("en");
    const snapshot = split.i18n.intl.getSnapshot();
    const unknown = Array.from({ length: 5000 }, (_, index) => `unknown${index}.x`);
    await preloadNames(split.i18n, "en", [...unknown, "", "x".repeat(513)]);
    expect(split.i18n.intl.getSnapshot()).toBe(snapshot);
    expect(split.calls).toEqual([]);

    const modules = Object.fromEntries(
      Object.entries(MODULES).map(([path, catalog]) => [path, () => Promise.resolve(catalog)]),
    );
    const plain = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<Contract>(),
      load: glob(modules, { pattern: PATTERN, lazy: ["common"] }),
    });
    await plain.preload("en");
    const before = plain.intl.getSnapshot();
    await Promise.all(unknown.slice(0, 200).map((name) => plain.intl.loadNamespace(name, "en")));
    expect(plain.intl.getSnapshot()).toBe(before);
  });

  it("hydrate state is validated and deduplicated before any load", async () => {
    const { calls, i18n } = app();
    const preload = vi.fn<typeof i18n.preload>(i18n.preload);
    await hydrateNamespaces(
      { ...i18n, preload },
      { en: ["common", "common", 5, null, "", "x".repeat(513)], xx: ["common"], th: "common" },
    );
    expect(preload).toHaveBeenCalledTimes(1);
    expect(preload).toHaveBeenCalledWith("en", { namespaces: ["common"] });
    expect(importsOf(calls, "common/en")).toBe(1);
  });
});

describe("split namespaces: failed render-time loads", () => {
  it("a failed load is retried by a render after the hold-off, not before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { calls, ensure, i18n } = app({ failures: 1 });
    await i18n.preload("th");
    const first = ensure("th", "common");
    await expect(first).rejects.toThrow("chunk failed");
    // Still within the hold-off: the same rejection (the render reaches its error boundary).
    expect(ensure("th", "common")).toBe(first);
    vi.setSystemTime(Date.now() + 1000);
    const retry = ensure("th", "common");
    expect(retry).not.toBe(first);
    await retry;
    expect(ensure("th", "common")).toBeUndefined();
    expect(importsOf(calls, "common/th")).toBe(2);
  });

  it("t() misses of a failing namespace import it once per hold-off and report once per change", async () => {
    const events: MissingTranslationEvent[] = [];
    const { calls, i18n, t } = app({
      failures: 1000,
      onMissing: (event) => {
        events.push(event);
      },
    });
    await i18n.preload("th");
    const misses = async (left: number): Promise<void> => {
      if (left === 0) return;
      t("th", "common.ok");
      await tick();
      await misses(left - 1);
    };
    await misses(5);
    expect(importsOf(calls, "common/th")).toBe(1);
    // Once as a miss, once more after the `en` fallback loaded (the snapshot changed): not 5 times.
    const notLoaded = events.filter((event) => event.reason === "not-loaded");
    expect(notLoaded.map((event) => event.fallbackLocale)).toEqual([undefined, "en"]);
  });

  it("without onMissing, a miss still loads its namespace and `missing` still applies", async () => {
    const calls: string[] = [];
    const i18n = defineI18n({
      locales: ["en"],
      messages: lazyMessages<Contract>(),
      missing: "empty",
      load: splitNamespaces(
        {
          "./locales/common/en.ts": () => {
            calls.push("common");
            return Promise.resolve({ default: { ok: "OK" } });
          },
        },
        { pattern: PATTERN },
      ),
    });
    await i18n.preload("en");
    expect(i18n.intl.t("common.ok")).toBe("");
    await tick();
    expect(i18n.intl.t("common.ok")).toBe("OK");
    expect(calls).toEqual(["common"]);
  });
});

describe("split namespaces: what one request sends", () => {
  it("keeps what one request loaded during render off every other request's page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { i18n, t } = app();
    const first = createNamespaceSet(i18n);
    await first.preload("en", ["common"]);
    expect(t("en", "pages.home.title")).toBe("pages.home.title");
    await tick();
    await tick();
    const second = createNamespaceSet(i18n);
    await second.preload("en", ["common"]);
    expect(t("en", "pages.home.title")).toBe("Home");
    expect(first.dehydrate()).toEqual({ en: ["common"] });
    expect(second.dehydrate()).toEqual({ en: ["common"] });
    // What a render records (`<IntlProvider namespaceSet={set}>`) stays on its own set.
    second.record("en", "pages.home");
    second.record("xx", "pages.home");
    second.record("en", "");
    expect(second.dehydrate()).toEqual({ en: ["common", "pages.home"] });
    expect(first.dehydrate()).toEqual({ en: ["common"] });
  });

  it("records namespaces only once they loaded, and warns at the cap", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { i18n } = app({ failures: 1 });
    const request = createNamespaceSet(i18n);
    await expect(request.preload("th", ["common"])).rejects.toThrow("chunk failed");
    expect(request.dehydrate()).toEqual({});
    const names = Array.from({ length: 4100 }, (_, index) => `common.n${index}`);
    await request.preload("en", ["common"]);
    await Reflect.apply(request.preload, request, ["en", names]);
    expect(request.dehydrate()["en"]).toHaveLength(4096);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("4096 namespaces"));
  });
});

describe("split namespaces: locale switch", () => {
  it("loads the namespaces of the current locale in the new one before switching", async () => {
    const { ensure, i18n, t } = app();
    await i18n.preload("en", { namespaces: ["pages.home", "common"] });
    await i18n.intl.setLocale("th");
    expect(ensure("th", "pages.home")).toBeUndefined();
    expect(ensure("th", "common")).toBeUndefined();
    expect(Reflect.apply(i18n.intl.t, undefined, ["common.ok"])).toBe("TH-OK");
    expect(t("th", "pages.home.title")).toBe("TH-Home");
  });
});

describe("split namespaces: overlapping locale switches", () => {
  it("the newest setLocale wins even when an older one's namespaces load slower", async () => {
    vi.useFakeTimers();
    const delays: Readonly<Record<string, number>> = { th: 50, de: 1, en: 1 };
    const modules: Record<string, () => Promise<unknown>> = {};
    for (const locale of ["en", "th", "de"]) {
      modules[`./locales/common/${locale}.ts`] = () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ default: { ok: `${locale}-ok` } });
          }, delays[locale]);
        });
    }
    const i18n = defineI18n({
      locales: ["en", "th", "de"],
      messages: lazyMessages<Pick<Contract, "common">>(),
      load: splitNamespaces(modules, { pattern: PATTERN }),
    });
    const preloading = i18n.preload("en", { namespaces: ["common"] });
    await vi.runAllTimersAsync();
    await preloading;
    const slow = i18n.intl.setLocale("th");
    const fast = i18n.intl.setLocale("de");
    await vi.runAllTimersAsync();
    await Promise.all([slow, fast]);
    expect(i18n.intl.getLocale()).toBe("de");
    // Back to a locale whose namespaces loaded already, while a slow switch is pending.
    const pending = i18n.intl.setLocale("th");
    const back = i18n.intl.setLocale("en");
    await vi.runAllTimersAsync();
    await Promise.all([pending, back]);
    expect(i18n.intl.getLocale()).toBe("en");
  });
});
