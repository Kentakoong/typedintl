import { describe, it } from "vitest";
import { parseGlob } from "../../src/core/glob.js";
import { catalogFromGlob, createIntl, defineI18n, glob } from "../../src/core/index.js";
import { createErrorClient, createProblems } from "../../src/errors/index.js";
import { createIntlFormatters } from "../../src/intl/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { detectLocale, parseAcceptLanguage } from "../../src/server/index.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";

const en = {
  greeting: "Hello {name}!",
  title: "Home",
  items: "{count, plural, =0 {No items} one {# item} other {# items}}",
  price: "{amount, number, ::currency/USD .00}",
  nested: { deep: { label: "Order #{id}", plain: "Deep plain" } },
} as const;

const simpleIntl = createIntl({ defaultLocale: "en", locales: { en } });
const scopedDeep = simpleIntl.t.scope("nested.deep");
const icuIntl = createIntl({ defaultLocale: "en", locales: { en }, syntax: createICUSyntax() });
const fmt = createIntlFormatters({ locale: "en-US", timeZone: "UTC" });

/** `fr-CA` -> `fr` -> `en` chain; `onlyEn` exists only in the default locale. */
const fallbackIntl = createIntl({
  defaultLocale: "en",
  locale: "fr-CA",
  locales: {
    en: { onlyEn: "Only {name}", shared: "Shared" },
    fr: { shared: "Partagé" },
    "fr-CA": {},
  },
});

const syntheticFiles: Record<string, string> = {
  "locales/en.json": JSON.stringify({ title: "Home", greeting: "Hello {name}" }),
  "locales/th.json": JSON.stringify({ title: "หน้าแรก", greeting: "สวัสดี {name}" }),
};
for (let i = 0; i < 40; i++) {
  syntheticFiles[`src/Page${i}.tsx`] =
    `export function Page${i}() { return <div>{t("title")}{t("greeting", { name: "Ada" })}</div>; }`;
}
/** Calls `t` with keys the bench builds at runtime (outside the catalog's key type). */
const anyT = (intl: { t: unknown }, ...args: unknown[]): unknown =>
  typeof intl.t === "function" ? Reflect.apply(intl.t, undefined, args) : undefined;

/** A large app's shared UI catalog shape: 164 groups of 50 keys. */
const uiCatalog = (tag: string): Record<string, Record<string, string>> =>
  Object.fromEntries(
    Array.from({ length: 164 }, (_group, g) => [
      `g${g}`,
      Object.fromEntries(
        Array.from({ length: 50 }, (_key, k) => [`k${k}`, `Label ${tag} ${g}.${k}`]),
      ),
    ]),
  );

describe("typedintl performance benchmarks", () => {
  it("compares simple string key vs selector lookup", async ({ bench }) => {
    await bench.compare(
      bench("simple string key lookup", () => {
        simpleIntl.t("greeting", { name: "Ada" });
      }),
      bench("selector lookup", () => {
        simpleIntl.t(($) => $.nested.deep.label, { id: "42" });
      }),
      { time: 100 },
    );
  });

  it("benchmarks cached Intl number + date formatting", async ({ bench }) => {
    await bench("cached Intl number + plainDate", () => {
      fmt.number(12345.67);
      fmt.plainDate("2026-11-27");
    }).run({ time: 100 });
  });

  it("benchmarks ICU plural + currency skeleton (cached)", async ({ bench }) => {
    await bench("ICU plural + currency skeleton", () => {
      icuIntl.t("items", { count: 5 });
      icuIntl.t("price", { amount: 99.5 });
    }).run({ time: 100 });
  });

  it("benchmarks CLI checkProject (40 TSX + 2 JSON files)", async ({ bench }) => {
    // Imported lazily so the runtime benches do not depend on the CLI sources compiling.
    const { checkProject, createMemorySourceProvider } = await import("../../../cli/src/index.js");
    const provider = createMemorySourceProvider(syntheticFiles);
    await bench("CLI checkProject", async () => {
      await checkProject(provider, {
        defaultLocale: "en",
        locales: ["en", "th"],
        catalogs: ["locales/*.json"],
        include: ["src/**/*.tsx"],
      });
    }).run({ time: 150 });
  });

  it("benchmarks first load of an 8k-key locale", async ({ bench }) => {
    const enUi = uiCatalog("en");
    const thUi = uiCatalog("th");
    await bench("createIntl + setLocale(th) + t, 8.2k keys", async () => {
      const intl = createIntl({
        defaultLocale: "en",
        locales: { en: enUi, th: undefined },
        load: () => thUi,
      });
      await intl.setLocale("th");
      return intl.t("g7.k3");
    }).run({ time: 200 });
  });

  it("benchmarks the test translation mock", async ({ bench }) => {
    const { createTranslationMock } = await import("../../src/testing/index.js");
    const echo = createTranslationMock({ namespace: "pages.home" });
    const fixtures = createTranslationMock({ messages: { hello: "Hello {name}, {count} new" } });
    await bench("mock t() echo + fixture with params", () => {
      echo("pages.home.hero.title");
      fixtures("hello", { name: "Ada", count: 3 });
    }).run({ time: 100 });
  });

  it("benchmarks the scanner on a form component (translators + zod schema)", async ({ bench }) => {
    const { scanSourceFile } = await import("../../../cli/src/check/scanner.js");
    await bench("scanSourceFile form component", () => {
      scanSourceFile("src/forms/SignUp.tsx", FORM_COMPONENT);
    }).run({ time: 150 });
  });
});

/** A sign-up form: scoped translators, many calls, a zod schema and a translator in deps arrays. */
const FORM_COMPONENT = Array.from(
  { length: 20 },
  (_, index) => `
export function Field${index}({ name }: { name: string }) {
  const t = useTranslations("forms.signUp.field${index}");
  const tc = useTranslations("common");
  const schema = z.object({
    email: z.string().email({ message: msg("errors.email") }).min(3, { message: msg("errors.short") }),
    name: z.string().min(1, "errors.required").max(80, { message: msg("errors.long") }),
  });
  const label = useMemo(() => t("label", { name }), [t, name]);
  const onSubmit = useCallback(() => tc("saved"), [tc]);
  return (
    <form onSubmit={onSubmit} aria-label={t("aria")}>
      <label>{label}</label>
      <input placeholder={t("placeholder")} />
      <p>{t("help", { b: (chunks) => <b>{chunks}</b> })}</p>
      <button>{tc("submit")}</button>
    </form>
  );
}`,
).join("\n");

describe("t() hot path (simple syntax)", () => {
  it("benchmarks flat / nested keys with and without params", async ({ bench }) => {
    await bench.compare(
      bench("t flat, no params", () => {
        simpleIntl.t("title");
      }),
      bench("t flat, params", () => {
        simpleIntl.t("greeting", { name: "Ada" });
      }),
      bench("t nested, no params", () => {
        simpleIntl.t("nested.deep.plain");
      }),
      bench("t nested, params", () => {
        simpleIntl.t("nested.deep.label", { id: "42" });
      }),
      { time: 100 },
    );
  });

  it("benchmarks fallback chains and missing keys", async ({ bench }) => {
    await bench.compare(
      bench("t fallback fr-CA -> fr", () => {
        anyT(fallbackIntl, "shared");
      }),
      bench("t fallback fr-CA -> en (params)", () => {
        anyT(fallbackIntl, "onlyEn", { name: "Ada" });
      }),
      bench("t missing everywhere", () => {
        anyT(fallbackIntl, "nope.missing");
      }),
      bench("has() nested", () => {
        simpleIntl.has("nested.deep.label");
      }),
      bench("scoped t.has()", () => {
        scopedDeep.has("label");
      }),
      { time: 100 },
    );
  });
});

const percent: Intl.NumberFormatOptions = { style: "percent" };
const wholeMoney: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
const longMonth: Intl.DateTimeFormatOptions = { month: "long" };

describe("Intl formatter caching", () => {
  it("benchmarks the options paths (hoisted options, money)", async ({ bench }) => {
    const now = Date.UTC(2026, 10, 27);
    await bench.compare(
      bench("number(v, options)", () => {
        fmt.number(0.5, percent);
      }),
      bench("money(v, currency)", () => {
        fmt.money(1999, "USD");
      }),
      bench("money(v, currency, options)", () => {
        fmt.money(1999, "USD", wholeMoney);
      }),
      bench("datetime(d, options)", () => {
        fmt.datetime(now, longMonth);
      }),
      bench("plainDate(s, options)", () => {
        fmt.plainDate("2026-11-27", longMonth);
      }),
      { time: 100 },
    );
  });

  it("benchmarks cached formatters", async ({ bench }) => {
    const now = Date.UTC(2026, 10, 27);
    await bench.compare(
      bench("number", () => {
        fmt.number(12345.67);
      }),
      bench("datetime", () => {
        fmt.datetime(now);
      }),
      bench("relativeTime", () => {
        fmt.relativeTime(-3, "day");
      }),
      bench("formatList", () => {
        fmt.formatList(["a", "b", "c"]);
      }),
      bench("ICU plural", () => {
        icuIntl.t("items", { count: 5 });
      }),
      { time: 100 },
    );
  });
});

const tenK: Record<string, string> = {};
for (let i = 0; i < 10_000; i++) tenK[`k${i}`] = `Value {name} ${i}`;
const manyLocales: Record<string, Record<string, string>> = { en: tenK };
for (let i = 0; i < 30; i++) manyLocales[`l${i}`] = tenK;

describe("locale switching and init", () => {
  const switcher = createIntl({
    defaultLocale: "en",
    locales: { en: { title: "Home" }, th: { title: "หน้าแรก" } },
  });
  let flip = false;
  const i18n = defineI18n({ messages: { title: "Home" }, load: { th: { title: "หน้าแรก" } } });

  it("benchmarks setLocale / forLocale / preload", async ({ bench }) => {
    await bench.compare(
      bench("setLocale en <-> th", async () => {
        flip = !flip;
        await switcher.setLocale(flip ? "th" : "en");
      }),
      bench("forLocale (cached view)", () => {
        i18n.forLocale("th").t("title");
      }),
      bench("preload (loaded locale)", async () => {
        await i18n.preload("th");
      }),
      { time: 100 },
    );
  });

  it("benchmarks createIntl with 31 locales x 10k keys", async ({ bench }) => {
    await bench("createIntl 31x10k + first t()", () => {
      const intl = createIntl({ defaultLocale: "en", locales: manyLocales });
      anyT(intl, "k9999", { name: "Ada" });
    }).run({ time: 100 });
  });

  it("benchmarks t() over 10k distinct keys", async ({ bench }) => {
    const intl = createIntl({ defaultLocale: "en", locales: manyLocales });
    let i = 0;
    await bench("t over 10k keys", () => {
      anyT(intl, `k${i++ % 10_000}`, { name: "Ada" });
    }).run({ time: 100 });
  });

  it("benchmarks lazy loading a locale", async ({ bench }) => {
    await bench("setLocale with load()", async () => {
      const intl = createIntl({
        defaultLocale: "en",
        locales: { en: { title: "Home" }, th: undefined },
        load: () => Promise.resolve({ title: "หน้าแรก" }),
      });
      await intl.setLocale("th");
    }).run({ time: 100 });
  });
});

const thousand: Record<string, string> = {};
for (let i = 0; i < 1000; i++) thousand[`m${i}`] = `Hello {name} number ${i}`;
const icuThousand = createIntl({
  defaultLocale: "en",
  locales: { en: thousand },
  syntax: createICUSyntax(),
});
const namespaceData = (i: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: 200 }, (_, k) => [`k${k}`, `v${i}-${k}`]));
const hoistedSelector = ($: { nested: { deep: { label: unknown } } }): unknown =>
  $.nested.deep.label;

describe("core runtime scaling", () => {
  it("benchmarks ICU t() across 1000 distinct messages (beyond the old 256-entry LRU)", async ({
    bench,
  }) => {
    let i = 0;
    await bench("ICU t() over 1000 messages", () => {
      Reflect.apply(icuThousand.t, undefined, [`m${i++ % 1000}`, { name: "Ada" }]);
    }).run({ time: 100 });
  });

  it("benchmarks loading 80 namespaces of 200 keys (linear merge)", async ({ bench }) => {
    await bench("loadNamespace x80", async () => {
      const intl = createIntl({
        defaultLocale: "en",
        locales: { en: {} },
        load: (_l, ns) => namespaceData(Number(ns?.slice(2))),
      });
      await Promise.all(Array.from({ length: 80 }, (_, n) => intl.loadNamespace(`ns${n}`)));
    }).run({ time: 150 });
  });

  it("benchmarks a hoisted selector (memoized key)", async ({ bench }) => {
    await bench("hoisted selector lookup", () => {
      Reflect.apply(simpleIntl.t, undefined, [hoistedSelector, { id: 42 }]);
    }).run({ time: 100 });
  });
});

describe("errors", () => {
  const problems = createProblems(apiErrors, { requestId: () => "req_1" });
  const errors = createErrorClient(apiErrors, { intl: createErrorsIntl(), timeZone: "UTC" });
  const thrown = problems.problem("credits.insufficient", { required: 10, balance: 2 });
  const body = problems.toBody(thrown).body;
  const validationBody = problems.toBody(
    problems.validation([
      problems.field("email", "validation.required"),
      problems.field(["items", 0, "name"], "validation.min_length", { min: 3 }),
    ]),
  ).body;

  it("benchmarks server createProblems and client decode", async ({ bench }) => {
    await bench.compare(
      bench("server toBody", () => {
        problems.toBody(thrown);
      }),
      bench("client parse (body) + message", async () => {
        errors.message(await errors.parse(body));
      }),
      bench("client toFormErrors", async () => {
        errors.toFormErrors(await errors.parse(validationBody));
      }),
      { time: 100 },
    );
  });
});

describe("SEO routes and server negotiation", () => {
  const routes = defineLocalizedRoutes({
    locales: ["en", "fr", "ja"] as const,
    defaultLocale: "en",
    prefixMode: "as-needed",
    pathnames: {
      "/": "/",
      "/about": { en: "/about", fr: "/a-propos", ja: "/about" },
      "/blog/[slug]": { en: "/blog/[slug]", fr: "/articles/[slug]", ja: "/blog/[slug]" },
    },
  });
  const header = "fr-CH, fr;q=0.9, en;q=0.8, de;q=0.7, *;q=0.5";
  const request = new Request("https://example.com/blog/x", {
    headers: { "accept-language": header },
  });

  it("benchmarks withLocale / withoutLocale", async ({ bench }) => {
    await bench.compare(
      bench("withLocale /blog/[slug] fr", () => {
        routes.withLocale("/blog/[slug]", "fr", { slug: "hello" });
      }),
      bench("withoutLocale /fr/articles/hello", () => {
        routes.withoutLocale("/fr/articles/hello");
      }),
      { time: 100 },
    );
  });

  it("benchmarks Accept-Language parsing and detection", async ({ bench }) => {
    await bench.compare(
      bench("parseAcceptLanguage", () => {
        parseAcceptLanguage(header);
      }),
      bench("detectLocale (header)", () => {
        detectLocale(request, { locales: ["en", "fr", "ja"], defaultLocale: "en" });
      }),
      { time: 100 },
    );
  });
});

/**
 * Large-app-shaped catalogs: namespaces are folder paths (`locales/<ns path>/<locale>.ts`), the
 * shared UI catalog (8.2k keys in about 600 modules) mounts under `components.ui`.
 */
const DEEP_NS = ["pages", "management", "courses", "[courseId]", "edit", "live-classes"] as const;
const deepCatalog = (leaf: Record<string, unknown>): Record<string, unknown> =>
  DEEP_NS.toReversed().reduce<Record<string, unknown>>(
    (inner, segment) => ({ [segment]: inner }),
    leaf,
  );
const nsLeaf = { title: "Live classes", greeting: "Hello {name}!" };
/** Wide on purpose: the bench builds namespaces at runtime. */
const deepEn: Record<string, unknown> = { ...deepCatalog(nsLeaf), common: nsLeaf };
const deepIntl = createIntl({ defaultLocale: "en", locales: { en: deepEn } });
// Literals, like real call sites (V8 caches `split` for them).
const DEEP_KEY = "pages.management.courses.[courseId].edit.live-classes.greeting";
const DEEP_SCOPE = "pages.management.courses.[courseId].edit.live-classes";

const UI_MODULES = 600;
const UI_LOCALES = ["en", "th", "ja", "ko", "zh", "vi", "id", "ms", "fr", "de", "es", "ar"];
const uiModulePath = (index: number, locale: string): string =>
  `../../packages/i18n/locales/components/ui/group${index % 30}/widget${index}/${locale}.ts`;
const uiModule = (index: number): Record<string, string> => {
  const keys: Record<string, string> = {};
  for (let key = 0; key < 14; key++) keys[`k${key}`] = `Widget ${index} label ${key} {name}`;
  return keys;
};
const uiEager: Record<string, unknown> = {};
for (let index = 0; index < UI_MODULES; index++) {
  uiEager[uiModulePath(index, "th")] = { default: uiModule(index) };
}
const uiAllLocales: Record<string, unknown> = {};
for (const locale of UI_LOCALES) {
  for (let index = 0; index < UI_MODULES; index++)
    uiAllLocales[uiModulePath(index, locale)] = () => 0;
}
const UI_PATTERN = {
  pattern: "../../packages/i18n/locales/components/ui/{namespace}/{locale}.ts",
  mount: "components.ui",
} as const;
const APP_PATTERN = "locales/{namespace}/{locale}.ts";

describe("deep namespaces and mounts", () => {
  it("compares t() on a 6-segment namespace vs a 1-segment one", async ({ bench }) => {
    await bench.compare(
      bench("t 1-segment namespace", () => {
        anyT(deepIntl, "common.greeting", { name: "Ada" });
      }),
      bench("t 6-segment namespace", () => {
        anyT(deepIntl, DEEP_KEY, { name: "Ada" });
      }),
      { time: 100 },
    );
  });

  it("benchmarks a scoped translator on a deep namespace", async ({ bench }) => {
    const reused = { t: deepIntl.t.scope(DEEP_SCOPE) };
    await bench.compare(
      bench("t.scope(deep) create + t()", () => {
        anyT({ t: deepIntl.t.scope(DEEP_SCOPE) }, "greeting", { name: "Ada" });
      }),
      bench("scoped t() (reused)", () => {
        anyT(reused, "greeting", { name: "Ada" });
      }),
      { time: 100 },
    );
  });

  it("benchmarks matching 7.2k module paths (600 namespaces x 12 locales)", async ({ bench }) => {
    await bench("parseGlob 7.2k paths, 2 patterns + mount", () => {
      parseGlob(uiAllLocales, [{ pattern: APP_PATTERN }, UI_PATTERN], UI_LOCALES);
    }).run({ time: 100 });
  });

  it("benchmarks building one mounted 8.4k-key locale and its first t()", async ({ bench }) => {
    await bench("catalogFromGlob 600 modules + createIntl + t", () => {
      const th = catalogFromGlob(uiEager, { pattern: [UI_PATTERN], locale: "th" });
      const intl = createIntl({ defaultLocale: "th", locales: { th } });
      anyT(intl, "components.ui.group9.widget599.k13", { name: "Ada" });
    }).run({ time: 100 });
  });

  it("benchmarks lazy-loading a dotted namespace", async ({ bench }) => {
    const modules = {
      "./locales/pages/home/th.ts": { default: { title: "หน้าแรก" } },
      "./locales/pages/reports/th.ts": () => Promise.resolve({ default: { title: "รายงาน" } }),
    };
    await bench("setLocale + loadNamespace(pages.reports)", async () => {
      const i18n = defineI18n({
        config: { locales: ["en", "th"], catalogs: APP_PATTERN, lazy: ["pages.reports"] },
        messages: { pages: { home: { title: "Home" }, reports: { title: "Reports" } } },
        load: glob(modules),
      });
      await i18n.intl.setLocale("th");
      await i18n.intl.loadNamespace("pages.reports");
    }).run({ time: 100 });
  });
});
