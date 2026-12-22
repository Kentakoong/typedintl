import { describe, expect, it } from "vitest";
import { parseGlob } from "../../src/core/glob.js";
import { type CatalogPatternEntry, createIntl, defineI18n } from "../../src/core/index.js";
import { getNumberFormat } from "../../src/intl/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { parseAcceptLanguage } from "../../src/server/index.js";
import { createICUSyntax, parseICU } from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { ICU_COMPILED_VERSION, registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { cpuMicros, growthBelow, midpoint } from "../helpers/complexity.js";

const TIMEOUT = 120_000;

/** Calls `t(key)` for `calls` keys cycling through `keys`. */
function lookups(t: (key: string) => unknown, keys: readonly string[], calls: number): number {
  let sink = 0;
  for (let index = 0; index < calls; index++) {
    const out = t(keys[index % keys.length] ?? "");
    if (typeof out === "string") sink += out.length;
  }
  expect(sink).toBeGreaterThan(0);
  return sink;
}

const asT =
  (intl: { readonly t: unknown }) =>
  (key: string): unknown =>
    typeof intl.t === "function" ? Reflect.apply(intl.t, undefined, [key]) : undefined;

/** A lazy catalog loader for the init benchmarks. */
const load = (): Promise<Record<string, unknown>> => Promise.resolve({ hi: "Hallo" });

/** Hostile and ordinary `Accept-Language` headers of `length` characters. */
const headers = (length: number): string[] => [
  "en-US;q=0.9,".repeat(Math.ceil(length / 12)).slice(0, length),
  ";".repeat(length),
  "a-".repeat(Math.ceil(length / 2)).slice(0, length),
  ",".repeat(length),
  `en;${"q=1;".repeat(Math.ceil(length / 4))}`.slice(0, length),
  "x".repeat(length),
];

/** Parses each header of {@link headers} 200 times. */
const parseHeaders = (length: number): void => {
  const list = headers(length);
  for (let round = 0; round < 200; round++) {
    for (const header of list) parseAcceptLanguage(header);
  }
};

describe("constant-time lookups", () => {
  it(
    "t() does not slow down as the catalog grows from 1k to 100k keys",
    { timeout: TIMEOUT },
    () => {
      const intlFor = new Map<number, (key: string) => unknown>();
      const keysFor = new Map<number, string[]>();
      for (const size of [1000, 100_000]) {
        const catalog: Record<string, Record<string, string>> = {};
        for (let index = 0; index < size; index++) {
          const section = `s${index % 100}`;
          catalog[section] ??= {};
          catalog[section][`k${index}`] = `Message ${index}`;
        }
        intlFor.set(size, asT(createIntl({ defaultLocale: "en", locales: { en: catalog } })));
        // The same number of distinct keys, spread over the whole catalog.
        keysFor.set(
          size,
          Array.from({ length: 1000 }, (_, index) => {
            const at = Math.floor((index * size) / 1000);
            return `s${at % 100}.k${at}`;
          }),
        );
      }
      const threshold = midpoint(1, 100);
      const growth = growthBelow(
        (size) =>
          lookups(intlFor.get(size) ?? asT({ t: undefined }), keysFor.get(size) ?? [], 200_000),
        [1000, 100_000],
        threshold,
        { label: "t() vs catalog size 1k->100k" },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );

  it(
    "t() cost grows at most linearly with key depth (never quadratically)",
    { timeout: TIMEOUT },
    () => {
      const keyFor = new Map<number, string>();
      const intlFor = new Map<number, (key: string) => unknown>();
      for (const depth of [4, 16]) {
        const segments = Array.from({ length: depth }, (_, index) => `level${index}`);
        let node: unknown = "Deep message";
        for (const segment of segments.toReversed()) node = { [segment]: node };
        intlFor.set(
          depth,
          asT(createIntl({ defaultLocale: "en", locales: { en: { root: node } } })),
        );
        keyFor.set(depth, `root.${segments.join(".")}`);
      }
      const threshold = midpoint(4, 16);
      const growth = growthBelow(
        (depth) =>
          lookups(intlFor.get(depth) ?? asT({ t: undefined }), [keyFor.get(depth) ?? ""], 100_000),
        [4, 16],
        threshold,
        { label: "t() vs key depth 4->16" },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );

  it(
    "t() does not slow down as the number of locales grows from 2 to 200",
    { timeout: TIMEOUT },
    () => {
      const intlFor = new Map<number, (key: string) => unknown>();
      for (const count of [2, 200]) {
        const locales: Record<string, object> = {};
        for (let index = 0; index < count; index++) {
          locales[index === 0 ? "en" : `x${index}`] = {
            hello: `Hello ${index}`,
            nav: { home: "Home" },
          };
        }
        const intl = createIntl({ defaultLocale: "en", fallbackLocale: "en", locales });
        void intl.setLocale(`x${count - 1}`);
        intlFor.set(count, asT(intl));
      }
      const threshold = midpoint(1, 100);
      const growth = growthBelow(
        (count) =>
          lookups(
            intlFor.get(count) ?? asT({ t: undefined }),
            ["hello", "nav.home", "missing.key"],
            200_000,
          ),
        [2, 200],
        threshold,
        { label: "t() vs locale count 2->200" },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );

  it(
    "precompiled registry lookups stay flat from 1k to 100k registered templates",
    { timeout: TIMEOUT },
    () => {
      const ir = parseICU("Registered {name}").ir;
      const probe = Array.from({ length: 1000 }, (_, index) => `scale-reg ${index} {name}`);
      registerCompiled(
        Object.fromEntries(probe.map((template) => [template, ir])),
        ICU_COMPILED_VERSION,
      );
      const { icuSyntax } = precompiled;
      const format = (): void => {
        for (let round = 0; round < 100; round++) {
          for (const template of probe) icuSyntax.format(template, { name: "x" }, "en");
        }
      };
      const bestOf = (rounds: number): number =>
        Math.min(...Array.from({ length: rounds }, () => cpuMicros(format)));
      // The registry only grows, so the sizes cannot alternate: measure 1k, then grow to 100k.
      format();
      const small = bestOf(7);
      const filler: Record<string, typeof ir> = {};
      for (let index = 0; index < 99_000; index++) filler[`scale-fill ${index} {name}`] = ir;
      registerCompiled(filler, ICU_COMPILED_VERSION);
      const threshold = midpoint(1, 100);
      let ratio = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 3 && ratio >= threshold; attempt++) {
        ratio = Math.min(ratio, bestOf(7) / Math.max(small, 500));
      }
      if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
        process.stdout.write(
          `[scale] registry lookup 1k->100k templates: ${ratio.toFixed(2)}x (limit ${threshold.toFixed(1)}x)\n`,
        );
      }
      expect(ratio).toBeLessThan(threshold);
    },
  );

  it(
    "a precompiled format costs about the same as a runtime-parsed (memoized) one",
    { timeout: TIMEOUT },
    () => {
      // Both adapters evaluate the same IR; only the template-to-IR lookup differs (the realm
      // registry vs the parser's memo). Reading the registry with `Reflect.get(globalThis, …)`
      // made every precompiled call ~1.5x the runtime parser's (measured 1.50-1.55x here); with a
      // plain property read it is 1.15-1.2x (the registry's bucket indirection).
      const templates = [
        "Lookup {firstName} {lastName}!",
        "{gender, select, female {She invited you} male {He invited you} other {They invited you}}",
        "Please read the <b>terms</b> carefully.",
      ];
      const params = { firstName: "Ada", lastName: "Lovelace", gender: "female", b: String };
      registerCompiled(
        Object.fromEntries(templates.map((template) => [template, parseICU(template).ir])),
        ICU_COMPILED_VERSION,
      );
      const adapters = [createICUSyntax(), precompiled.createICUSyntax()] as const;
      const threshold = midpoint(1.2, 1.55);
      // The limit is close to both sides (1.2x against 1.55x or more with that read back), so
      // take many short samples: the best of 25 is far less likely to include a collection or a
      // preemption than the best of 5 long ones.
      const growth = growthBelow(
        (variant) => {
          const adapter = adapters[variant] ?? adapters[0];
          for (let round = 0; round < 5000; round++) {
            for (const template of templates) adapter.format(template, params, "en");
          }
        },
        [0, 1],
        threshold,
        { label: "precompiled vs runtime-parser format", rounds: 25 },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );

  it(
    "an ICU plural costs about the same as a two-argument interpolation",
    { timeout: TIMEOUT },
    () => {
      // `Intl.PluralRules#select` and `Intl.NumberFormat#format` cost ~100-150 ns a call each, so
      // calling both for every `{count, plural, … # …}` made it ~3.5x a `{a} {b}` interpolation
      // (measured 3.54x here). With per-locale memos for small counts it is 1.4-2x, and without
      // either one of the two memos 4.3x or more: the limit sits between those.
      const adapter = createICUSyntax();
      const interpolation = "Hello {firstName} {lastName}!";
      const plural = "{count, plural, =0 {No items} one {# item} other {# items}}";
      const params = { firstName: "Ada", lastName: "Lovelace", count: 3 };
      const threshold = midpoint(1.5, 4.3);
      // A sample is a millisecond or two, so one collection or JIT compile moves it by half:
      // take the best of many.
      const growth = growthBelow(
        (variant) => {
          const template = variant === 0 ? interpolation : plural;
          for (let round = 0; round < 20_000; round++) adapter.format(template, params, "en");
        },
        [0, 1],
        threshold,
        { label: "ICU plural vs interpolation format", rounds: 30 },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );

  it(
    "Intl formatter cache hits cost the same with 4 or 200 cached formatters",
    { timeout: TIMEOUT },
    () => {
      const locales = ["en", "de", "fr", "ja", "th", "ar", "hi", "ru", "pt", "es", "it", "ko"];
      const optionsFor = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          locale: locales[index % locales.length] ?? "en",
          options: {
            maximumFractionDigits: index % 20,
            minimumIntegerDigits: 1 + (Math.floor(index / 20) % 10),
          },
        }));
      const sets = new Map([
        [4, optionsFor(4)],
        [200, optionsFor(200)],
      ]);
      const threshold = midpoint(1, 50);
      const growth = growthBelow(
        (count) => {
          const entries = sets.get(count) ?? [];
          for (let index = 0; index < 200_000; index++) {
            const entry = entries[index % entries.length];
            if (entry !== undefined) getNumberFormat(entry.locale, entry.options);
          }
        },
        [4, 200],
        threshold,
        { label: "formatter cache hit 4->200 entries" },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );
});

describe("linear (or better) setup and routing", () => {
  it(
    "createIntl and defineI18n init grow at most linearly with the locale count",
    { timeout: TIMEOUT },
    () => {
      const configFor = new Map<
        number,
        { locales: string[]; map: Record<string, object | undefined> }
      >();
      for (const count of [250, 4000]) {
        const locales = Array.from({ length: count }, (_, index) =>
          index === 0 ? "en" : `x${index}`,
        );
        const map = Object.fromEntries(
          locales.map((locale, index) => [locale, index === 0 ? { hi: "Hi" } : undefined]),
        );
        configFor.set(count, { locales, map });
      }
      // Linear setup measures ~21x at 16x the size (per-locale cost rises a little with large
      // dictionary-mode objects); quadratic would be 256x. At 4x the size (250 -> 1000) the two
      // overlapped on loaded CI runners: 5.5-6.3x locally and 8.5x on CI, against a limit of 8x.
      const threshold = midpoint(24, 256);
      const growth = growthBelow(
        (count) => {
          const config = configFor.get(count);
          if (config === undefined) return;
          for (let round = 0; round < 20; round++) {
            createIntl({ defaultLocale: "en", locales: config.map, load });
            defineI18n({
              config: { locales: config.locales, defaultLocale: "en" },
              messages: { hi: "Hi" },
              load,
            });
          }
        },
        [250, 4000],
        threshold,
        { label: "createIntl+defineI18n init vs locales 250->4000" },
      );
      expect(growth.ratio).toBeLessThan(threshold);
    },
  );

  it(
    "withLocale and match grow at most linearly with the route table size",
    { timeout: TIMEOUT },
    () => {
      const routesFor = new Map<number, ReturnType<typeof defineLocalizedRoutes<"en" | "de">>>();
      // 100 -> 400 spans the old cliff: route templates shared a 256-entry module memo with request
      // paths, so past ~128 routes at 2 locales every lookup missed and cost jumped ~48x.
      for (const size of [100, 400, 1600]) {
        const pathnames: Record<string, { en: string; de: string }> = {};
        for (let index = 0; index < size; index++) {
          pathnames[`/page${index}/[id]`] = { en: `/page${index}/[id]`, de: `/seite${index}/[id]` };
        }
        routesFor.set(
          size,
          defineLocalizedRoutes({
            locales: ["en", "de"],
            defaultLocale: "en",
            prefixMode: "as-needed",
            pathnames,
          }),
        );
      }
      const threshold = midpoint(4, 16);
      const run = (size: number): void => {
        const routes = routesFor.get(size);
        if (routes === undefined) return;
        // Worst case: the last route, and a path that matches nothing.
        for (let index = 0; index < 50; index++) {
          routes.match(`/de/seite${size - 1}/${index % 50}`);
          routes.withLocale.unsafe(`/nowhere/${index % 50}`, "de");
        }
      };
      for (const [small, large] of [
        [100, 400],
        [400, 1600],
      ] as const) {
        const growth = growthBelow(run, [small, large], threshold, {
          label: `match/withLocale vs routes ${small}->${large}`,
        });
        expect(growth.ratio).toBeLessThan(threshold);
      }
    },
  );

  it(
    "Accept-Language parsing is linear in header length and bounded past the cap",
    { timeout: TIMEOUT },
    () => {
      const linear = midpoint(4, 16);
      const below = growthBelow(parseHeaders, [1000, 4000], linear, {
        label: "Accept-Language 1k->4k chars",
      });
      expect(below.ratio).toBeLessThan(linear);
      // Past the 4096-character cap the work is constant.
      const capped = midpoint(1, 16);
      const above = growthBelow(parseHeaders, [4096, 65_536], capped, {
        label: "Accept-Language 4k->64k chars (capped)",
      });
      expect(above.ratio).toBeLessThan(capped);
    },
  );
});

/** `count` namespace-first catalog modules of one locale. */
const modulesFor = (count: number): Record<string, unknown> => {
  const modules: Record<string, unknown> = {};
  for (let index = 0; index < count; index++) {
    modules[`./locales/pages/group${index % 40}/page${index}/th.ts`] = {};
  }
  return modules;
};

/** One app pattern and `count - 1` package patterns. */
const patternsFor = (count: number): CatalogPatternEntry[] => [
  { pattern: "locales/{namespace}/{locale}.ts" },
  ...Array.from({ length: count - 1 }, (_, index) => ({
    pattern: `../../packages/p${index}/locales/{namespace}/{locale}.ts`,
  })),
];

describe("folder-path namespaces and several patterns", () => {
  const SEGMENTS = ["pages", "management", "courses", "[courseId]", "edit", "live-classes", "tabs"];

  it(
    "a scoped t() on a deep namespace costs about what the full literal key costs",
    { timeout: TIMEOUT },
    () => {
      let node: unknown = { label: "Deep", other: "Other" };
      for (const segment of SEGMENTS.toReversed()) node = { [segment]: node };
      // Wide on purpose: the namespace is built at runtime.
      const en: Record<string, unknown> = { root: node };
      const intl = createIntl({ defaultLocale: "en", locales: { en } });
      const namespace = `root.${SEGMENTS.join(".")}`;
      const full = asT(intl);
      const scoped = asT({ t: intl.t.scope(namespace) });
      const fullKeys = [`${namespace}.label`, `${namespace}.other`];
      const run = (which: number): number =>
        which === 1
          ? lookups(full, fullKeys, 200_000)
          : lookups(scoped, ["label", "other"], 200_000);
      // Joined scoped keys are memoized: a fresh `prefix + key` per call measured ~1.5x.
      const growth = growthBelow(run, [1, 2], 1.3, { label: "scoped vs full-key t() at depth 8" });
      expect(growth.ratio).toBeLessThan(1.3);
    },
  );

  it("resolving a glob grows at most linearly with paths x patterns", { timeout: TIMEOUT }, () => {
    const small = { modules: modulesFor(500), patterns: patternsFor(2) };
    const large = { modules: modulesFor(4000), patterns: patternsFor(16) };
    // 8x the paths and 8x the patterns: linear in their product is 64x, quadratic far more.
    const threshold = midpoint(64, 4096);
    const growth = growthBelow(
      (size) => {
        const { modules, patterns } = size === 1 ? small : large;
        expect(parseGlob(modules, patterns, ["th"])).toHaveLength(size === 1 ? 500 : 4000);
      },
      [1, 64],
      threshold,
      { label: "parseGlob vs paths x patterns 1->64" },
    );
    expect(growth.ratio).toBeLessThan(threshold);
  });

  it("t() does not slow down as mounted catalogs grow from 1 to 60", { timeout: TIMEOUT }, () => {
    const intlFor = new Map<number, (key: string) => unknown>();
    const keysFor = new Map<number, string[]>();
    for (const mounts of [1, 60]) {
      const components: Record<string, Record<string, Record<string, string>>> = {};
      for (let mount = 0; mount < mounts; mount++) {
        const keys: Record<string, string> = {};
        for (let key = 0; key < 140; key++) keys[`k${key}`] = `Mount ${mount} key ${key}`;
        components[`m${mount}`] = { widget: keys };
      }
      intlFor.set(
        mounts,
        asT(createIntl({ defaultLocale: "en", locales: { en: { components } } })),
      );
      keysFor.set(
        mounts,
        Array.from({ length: 140 }, (_, index) => `components.m${index % mounts}.widget.k${index}`),
      );
    }
    const threshold = midpoint(1, 60);
    const growth = growthBelow(
      (mounts) =>
        lookups(intlFor.get(mounts) ?? asT({ t: undefined }), keysFor.get(mounts) ?? [], 200_000),
      [1, 60],
      threshold,
      { label: "t() vs mounted catalogs 1->60" },
    );
    expect(growth.ratio).toBeLessThan(threshold);
  });
});
