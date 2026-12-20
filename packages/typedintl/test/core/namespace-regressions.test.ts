import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defineI18n,
  glob,
  lazyMessages,
  type MissingBehavior,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import { createNamespaceSet, hydrateNamespaces, namespaces } from "../../src/namespace/index.js";
import {
  ensure,
  flush,
  inBrowser,
  namespaceModules,
  prepare,
  retain,
} from "../helpers/namespaces.js";

interface AppOptions {
  /** Imports of `common/th` that fail first. */
  readonly failures?: number;
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
  readonly missing?: MissingBehavior | undefined;
}

function app(options: AppOptions = {}) {
  const modules = namespaceModules();
  const common = modules.namespace("common", { en: { ok: "OK" }, th: { ok: "TH-OK" } });
  const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "TH-Home" } });
  const failures = { left: options.failures ?? 0 };
  modules.intercept((path) => {
    if (failures.left === 0 || path !== "common/th") return undefined;
    failures.left--;
    return Promise.reject(new Error("chunk failed"));
  });
  const i18n = defineI18n({
    load: namespaces(),
    locales: ["en", "th"],
    onMissing: options.onMissing,
    missing: options.missing,
  });
  return { ...modules, common, home, i18n };
}

/** `preload` with names that are not namespaces, as requests may send. */
const preloadNames = async (
  i18n: { readonly preload: (...args: never[]) => Promise<unknown> },
  locale: string,
  names: readonly string[],
): Promise<void> => {
  await Reflect.apply(i18n.preload, i18n, [locale, { namespaces: names }]);
};

const importsOf = (calls: readonly string[], path: string): number =>
  calls.filter((call) => call === path).length;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("namespace runtime: names that hold no namespace", () => {
  it("a render of a name no module defined does not suspend", () => {
    const { i18n, id } = app();
    expect(ensure(i18n.forLocale("en"), `${id("home")}.title`)).toBeUndefined();
    expect(ensure(i18n.forLocale("en"), "common")).toBeUndefined();
  });

  it("a message path in hydrate state never replaces the loaded message", async () => {
    const { calls, home, i18n, id } = app();
    await i18n.preload("en", { namespaces: [home] });
    await hydrateNamespaces(i18n, { en: [`${id("home")}.title`, `${id("home")}.title.x`] });
    await flush();
    expect(i18n.intl.t.scope(home)("title")).toBe("Home");
    expect(calls).toEqual(["home/en"]);
  });

  it("unknown names load, merge and keep nothing (namespace and glob sources)", async () => {
    const { calls, i18n } = app();
    await i18n.preload("en");
    const snapshot = i18n.intl.getSnapshot();
    const unknown = Array.from({ length: 5000 }, (_, index) => `unknown${index}`);
    await preloadNames(i18n, "en", [...unknown, "", "x".repeat(513)]);
    expect(i18n.intl.getSnapshot()).toBe(snapshot);
    expect(calls).toEqual([]);

    const plain = defineI18n({
      locales: ["en", "th"],
      messages: lazyMessages<{ readonly common: { readonly ok: string } }>(),
      load: glob(
        {
          "./locales/common/en.ts": () => Promise.resolve({ ok: "OK" }),
          "./locales/common/th.ts": () => Promise.resolve({ ok: "TH-OK" }),
        },
        { pattern: "locales/{namespace}/{locale}.ts", lazy: ["common"] },
      ),
    });
    await plain.preload("en");
    const before = plain.intl.getSnapshot();
    await Promise.all(unknown.slice(0, 200).map((name) => plain.intl.loadNamespace(name, "en")));
    expect(plain.intl.getSnapshot()).toBe(before);
  });

  it("hydrate state is validated and deduplicated before any load", async () => {
    const { calls, i18n, id } = app();
    await hydrateNamespaces(i18n, {
      en: [id("common"), id("common"), 5, null, "", "x".repeat(513)],
      xx: [id("common")],
      th: id("common"),
    });
    expect(calls).toEqual(["common/en"]);
  });
});

describe("namespace runtime: failed render-time loads", () => {
  it("a failed load is retried by a render after the hold-off, not before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { calls, i18n, id } = app({ failures: 1 });
    const th = i18n.forLocale("th");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const first = ensure(th, id("common"));
    await expect(first).rejects.toThrow("chunk failed");
    // Still within the hold-off: the same rejection (the render reaches its error boundary).
    expect(ensure(th, id("common"))).toBe(first);
    vi.setSystemTime(Date.now() + 1000);
    const retry = ensure(th, id("common"));
    expect(retry).not.toBe(first);
    await retry;
    expect(ensure(th, id("common"))).toBeUndefined();
    expect(importsOf(calls, "common/th")).toBe(2);
  });

  it("t() misses of a failing namespace import it once per hold-off and report once per change", async () => {
    const events: MissingTranslationEvent[] = [];
    const { calls, common, i18n } = app({
      failures: 1000,
      onMissing: (event) => {
        events.push(event);
      },
    });
    await i18n.preload("th");
    const t = i18n.forLocale("th").t.scope(common);
    for (let miss = 0; miss < 5; miss++) {
      t("ok");
      // oxlint-disable-next-line no-await-in-loop -- each miss renders after the last one settled
      await flush();
    }
    expect(importsOf(calls, "common/th")).toBe(1);
    // Once as a miss, once more after the `en` fallback loaded (the snapshot changed): not 5 times.
    const notLoaded = events.filter((event) => event.reason === "not-loaded");
    expect(notLoaded.map((event) => event.fallbackLocale)).toEqual([undefined, "en"]);
  });

  it("without onMissing, a miss still loads its namespace and `missing` still applies", async () => {
    const { calls, common, i18n } = app({ missing: "empty" });
    await i18n.preload("en");
    const t = i18n.intl.t.scope(common);
    expect(t("ok")).toBe("");
    await flush();
    expect(t("ok")).toBe("OK");
    expect(calls).toEqual(["common/en"]);
  });

  it('without `missing`, a miss shows its key in development and "" in production', async () => {
    const dev = app();
    await dev.i18n.preload("en");
    expect(dev.i18n.intl.t.scope(dev.common)("ok")).toBe(`${dev.id("common")}.ok`);
    vi.stubEnv("NODE_ENV", "production");
    try {
      const prod = app();
      await prod.i18n.preload("en");
      const t = prod.i18n.intl.t.scope(prod.common);
      expect(t("ok")).toBe("");
      await flush();
      expect(t("ok")).toBe("OK");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("namespace sets: what one request sends", () => {
  it("keeps what one request loaded during render off every other request's page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { common, home, i18n, id } = app();
    const first = createNamespaceSet(i18n);
    await first.preload("en", [common]);
    const t = i18n.forLocale("en").t.scope(home);
    expect(t("title")).not.toBe("Home");
    await flush();
    const second = createNamespaceSet(i18n);
    await second.preload("en", [common]);
    expect(t("title")).toBe("Home");
    expect(first.dehydrate()).toEqual({ en: [id("common")] });
    expect(second.dehydrate()).toEqual({ en: [id("common")] });
    // What a render records (`<IntlProvider namespaceSet={set}>`) stays on its own set.
    second.record("en", id("home"));
    second.record("xx", id("home"));
    second.record("en", "");
    expect(second.dehydrate()).toEqual({ en: [id("common"), id("home")] });
    expect(first.dehydrate()).toEqual({ en: [id("common")] });
  });

  it("records namespaces only once they loaded, and warns at the cap", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { common, i18n, id, namespace } = app({ failures: 1 });
    const request = createNamespaceSet(i18n);
    await expect(request.preload("th", [common])).rejects.toThrow("chunk failed");
    expect(request.dehydrate()).toEqual({});
    const names = Array.from({ length: 4100 }, (_, index) => `n${index}`);
    for (const name of names) namespace(name, { en: { title: name } });
    await request.preload("en", [common]);
    for (const name of names) request.record("en", id(name));
    expect(request.dehydrate()["en"]).toHaveLength(4096);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("4096 namespaces"));
  });
});

describe("namespace runtime: locale switch", () => {
  it("loads the namespaces of the current locale in the new one before switching", async () => {
    const { common, home, i18n, id } = app();
    await i18n.preload("en", { namespaces: [home, common] });
    await i18n.intl.setLocale("th");
    expect(ensure(i18n.forLocale("th"), id("home"))).toBeUndefined();
    expect(ensure(i18n.forLocale("th"), id("common"))).toBeUndefined();
    expect(i18n.intl.t.scope(common)("ok")).toBe("TH-OK");
    expect(i18n.intl.t.scope(home)("title")).toBe("TH-Home");
  });

  it("a render in a new locale does not wait when that locale's words loaded already", async () => {
    const { calls, common, home, i18n, id } = app();
    await i18n.preload("en", { namespaces: [home, common] });
    await i18n.preload("th", { namespaces: [home, common] });
    const mounted = [retain(i18n.intl, id("home")), retain(i18n.intl, id("common"))];
    const loaded = [...calls];
    // `<IntlProvider locale="th">` on a page in `en`: the switch's loads start, the render reads.
    inBrowser(() => {
      prepare(i18n.intl, "th");
      expect(ensure(i18n.forLocale("th"), id("home"))).toBeUndefined();
      expect(ensure(i18n.forLocale("th"), id("common"))).toBeUndefined();
    });
    await flush();
    expect(ensure(i18n.forLocale("th"), id("home"))).toBeUndefined();
    // Nothing was imported again either.
    expect(calls).toEqual(loaded);
    for (const release of mounted) release();
  });

  it("a render in a new locale waits for the words its switch is still loading", async () => {
    const { common, home, i18n, id } = app();
    await i18n.preload("en", { namespaces: [home, common] });
    const release = retain(i18n.intl, id("home"));
    inBrowser(() => {
      prepare(i18n.intl, "th");
    });
    const th = i18n.forLocale("th");
    const waiting = ensure(th, id("home"));
    expect(waiting).toBeInstanceOf(Promise);
    // A replay at any moment of the load is handed the same promise until the words can be read:
    // also between the import's end and the merge of its words.
    const replays = new Set<unknown>();
    const read = new Set<string>();
    for (let tick = 0; tick < 20; tick++) {
      const replay = ensure(th, id("home"));
      if (replay === undefined) read.add(th.t.scope(home)("title"));
      else replays.add(replay);
      // oxlint-disable-next-line no-await-in-loop -- one microtask at a time
      await Promise.resolve();
    }
    expect(replays).toEqual(new Set([waiting]));
    expect(read).toEqual(new Set(["TH-Home"]));
    release();
  });

  // A load the render did not start (`i18n.preload`, `intl.loadNamespace`): between the end of its
  // import and the merge of its words, the namespace is not complete, whenever the render comes.
  it.each([0, 1, 2, 3, 4, 5, 6, 8, 12])(
    "a render %i ticks into a preload of the new locale never reads the earlier locale's words",
    async (ticks) => {
      const { common, home, i18n, id, intercept } = app();
      await i18n.preload("en", { namespaces: [home, common] });
      const release = retain(i18n.intl, id("home"));
      const gate = Promise.withResolvers<void>();
      intercept((path) =>
        path.endsWith("/th")
          ? gate.promise.then(() => ({ default: { title: "TH-Home", ok: "TH-OK" } }))
          : undefined,
      );
      const preloading = i18n.preload("th", { namespaces: [home] });
      gate.resolve();
      for (let tick = 0; tick < ticks; tick++) {
        // oxlint-disable-next-line no-await-in-loop -- one microtask at a time
        await Promise.resolve();
      }
      const th = i18n.forLocale("th");
      const read = new Set<string>();
      // `<IntlProvider locale="th">` renders now, and replays on every later tick.
      inBrowser(() => {
        prepare(i18n.intl, "th");
      });
      for (let tick = 0; tick < 20; tick++) {
        if (ensure(th, id("home")) === undefined) read.add(th.t.scope(home)("title"));
        // oxlint-disable-next-line no-await-in-loop -- one microtask at a time
        await Promise.resolve();
      }
      await preloading;
      await flush();
      expect(ensure(th, id("home"))).toBeUndefined();
      expect(read).toEqual(new Set(["TH-Home"]));
      release();
    },
  );

  it("namespaces asked for in the tick their instance is built complete once merged", async () => {
    const modules = namespaceModules();
    const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "TH-Home" } });
    const early = modules.namespace("early", { en: { title: "Early" }, th: { title: "TH-Early" } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const set = createNamespaceSet(i18n);
    // Both start before anything else runs: a preload, and what the page carried.
    const preloading = i18n.preload("en", { namespaces: [home] });
    const hydrating = hydrateNamespaces(i18n, { en: [modules.id("early")] });
    expect(set.isLoaded("en", [home])).toBe(false);
    await Promise.all([preloading, hydrating]);
    expect(set.isLoaded("en", [home, early])).toBe(true);
    expect(ensure(i18n.intl, modules.id("home"))).toBeUndefined();
    expect(ensure(i18n.intl, modules.id("early"))).toBeUndefined();
    expect(i18n.intl.t.scope(early)("title")).toBe("Early");
  });

  it("the newest setLocale wins even when an older one's namespaces load slower", async () => {
    vi.useFakeTimers();
    const modules = namespaceModules();
    const delays: Readonly<Record<string, number>> = { th: 50, de: 1, en: 1 };
    const common = modules.namespace("common", {
      en: { ok: "en-ok" },
      th: { ok: "th-ok" },
      de: { ok: "de-ok" },
    });
    modules.intercept(
      (path) =>
        new Promise((resolve) => {
          const locale = path.slice(path.indexOf("/") + 1);
          setTimeout(() => {
            resolve({ default: { ok: `${locale}-ok` } });
          }, delays[locale]);
        }),
    );
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th", "de"] });
    const preloading = i18n.preload("en", { namespaces: [common] });
    await vi.runAllTimersAsync();
    await preloading;
    const slow = i18n.intl.setLocale("th");
    const fast = i18n.intl.setLocale("de");
    await vi.runAllTimersAsync();
    await Promise.all([slow, fast]);
    expect(i18n.intl.getLocale()).toBe("de");
    expect(i18n.intl.t.scope(common)("ok")).toBe("de-ok");
    // Back to a locale whose namespaces loaded already, while a slow switch is pending.
    const pending = i18n.intl.setLocale("th");
    const back = i18n.intl.setLocale("en");
    await vi.runAllTimersAsync();
    await Promise.all([pending, back]);
    expect(i18n.intl.getLocale()).toBe("en");
  });
});
