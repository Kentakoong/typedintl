import { runInThisContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { createIntl, simpleSyntax, type SyntaxAdapter } from "../../src/core/index.js";
import { selectPlural } from "../../src/intl/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import {
  createICUSyntax as createFullICUSyntax,
  parseICU,
  type IRPart,
} from "../../src/syntax/icu/index.js";
import { createICUSyntax } from "../../src/syntax/icu/precompiled/index.js";
import { registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { bytesPerCall, heapAfterGc } from "../helpers/allocation.js";

const TIMEOUT = 120_000;
const KB = 1024;
const MB = 1024 * KB;

const log = (line: string): void => {
  if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) process.stdout.write(`[scale] ${line}\n`);
};

/** `t.match` without the catalog's key and value types (ids, free text). */
const matchAny = (
  intl: { readonly t: { readonly match: (...args: never[]) => unknown } },
  key: string,
  value: string | number,
): unknown => Reflect.apply(intl.t.match, undefined, [key, value]);

let kept: unknown;

describe("bytesPerCall", () => {
  // A broken measure reads 0 and passes every "allocates nothing" test below.
  it("sees a small object stored outside the loop", { timeout: TIMEOUT }, () => {
    const bytes = bytesPerCall(() => (kept = { a: 1 }));
    log(`allocation control {a: 1}: ${bytes.toFixed(1)} B/call`);
    expect(bytes).toBeGreaterThanOrEqual(16);
    expect(kept).toEqual({ a: 1 });
  });
});

describe("lookups that allocate nothing per call", () => {
  const en = {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    onlyEn: "This text is only in English",
    status: { active: "Active", inactive: "Inactive", 1: "One", 2: "Two" },
    ns: { title: "Title", status: { active: "Active", inactive: "Inactive" } },
  };
  const de = {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    status: { active: "Aktiv", inactive: "Inaktiv", 1: "Eins", 2: "Zwei" },
    ns: { title: "Titel", status: { active: "Aktiv", inactive: "Inaktiv" } },
  };
  const values = ["active", "inactive"] as const;

  // Before (#69): fallback 80 B, `t.match` 64 B, `has` 96 B, simple-syntax `t.match` 32 B per
  // call. Before this change: a missing key 48 B with `onMissing` unset, `t.scope()` 56 B per call.
  const syntaxes = [
    ["ICU precompiled", createICUSyntax()],
    ["simple", simpleSyntax],
  ] as const;
  for (const [syntaxName, syntax] of syntaxes) {
    describe(`${syntaxName} syntax`, () => {
      const options = { defaultLocale: "en", locales: { en, de }, syntax } as const;
      const { t } = createIntl(options);
      const deIntl = createIntl({ ...options, locale: "de" });
      const scoped = t.scope("ns");
      const untyped = (key: string): unknown => Reflect.apply(t, undefined, [key]);
      let index = 0;
      const cases = {
        "t()": () => t("simple"),
        "t() fallback": () => deIntl.t("onlyEn"),
        "t() missing key, no onMissing": () => untyped("nope.missing"),
        "t.match": () => t.match("status", values[index++ & 1] ?? "active"),
        "t.match numeric": () => matchAny({ t }, "status", 1 + (index++ & 1)),
        "t.has": () => t.has("nested.deep.title"),
        "has() fallback": () => deIntl.has("onlyEn"),
        "t.scope() per call": () => t.scope("ns")("title"),
        "scoped t()": () => scoped("title"),
        "scoped t.match": () => scoped.match("status", values[index++ & 1] ?? "active"),
      };
      for (const [name, fn] of Object.entries(cases)) {
        it(`${name} allocates nothing`, { timeout: TIMEOUT }, () => {
          const bytes = bytesPerCall(fn);
          log(`allocation ${syntaxName} ${name}: ${bytes.toFixed(1)} B/call`);
          expect(bytes).toBeLessThan(4);
        });
      }
    });
  }

  it("simple-syntax t.match with selectPlural", { timeout: TIMEOUT }, () => {
    const other = "{count} items";
    const items = {
      zero: "No items",
      one: "{count} item",
      two: other,
      few: other,
      many: other,
      other,
    };
    const intl = createIntl({ defaultLocale: "en", locales: { en: { items } } });
    let count = 0;
    const bytes = bytesPerCall(() => intl.t.match("items", selectPlural("en", count++ % 3)));
    log(`allocation simple t.match: ${bytes.toFixed(1)} B/call`);
    expect(bytes).toBeLessThan(4);
  });

  // Before: a closure per catalog lookup for adapters with `resolveKey` (48 B per has()).
  it("a syntax with resolveKey allocates nothing for t() and has()", { timeout: TIMEOUT }, () => {
    const probing: SyntaxAdapter = {
      id: "probing",
      format: (template) => template,
      resolveKey: (key, _locale, _params, has) => (has(key) ? key : undefined),
    };
    const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: probing });
    expect(bytesPerCall(() => intl.t("simple"))).toBeLessThan(4);
    expect(bytesPerCall(() => intl.has("nested.deep.title"))).toBeLessThan(4);
  });

  // The i18next adapter builds its plural keys (`item_one`) per call; plain lookups allocate
  // nothing. Before: has() 240 B, t(count) 296 B, t() 168 B per call.
  it(
    "i18next: plain t() allocates nothing; plural lookups stay bounded",
    { timeout: TIMEOUT },
    () => {
      const intl = createIntl({
        defaultLocale: "en",
        // No placeholders: this measures the lookup, not the formatting.
        locales: { en: { plain: "Plain", item_one: "One item", item_other: "Many items" } },
        syntax: i18nextSyntax,
      });
      const plain = bytesPerCall(() => intl.t("plain"));
      const has = bytesPerCall(() => intl.has("item"));
      const counted = bytesPerCall(() => intl.t("item", { count: 2 }));
      log(`allocation i18next t(): ${plain} B, has(): ${has} B, t(count): ${counted} B per call`);
      expect(plain).toBeLessThan(4);
      expect(has).toBeLessThan(64);
      expect(counted).toBeLessThan(256);
    },
  );

  // Values past the cache (ids, free text) are joined per call. Before: 310 B per call (#69),
  // 254 B (#68).
  it("wide t.match values allocate only their key", { timeout: TIMEOUT }, () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en }, missing: "empty" });
    let index = 0;
    const bytes = bytesPerCall(() => matchAny(intl, "status", index++ % 5000));
    log(`allocation wide t.match: ${bytes.toFixed(1)} B/call`);
    expect(bytes).toBeLessThan(240);
  });
});

// Review finding 69-1: before, one translator retained 205 MB for 2000 bases x 1000 values, and
// 4096 values of 20k characters were kept twice (157 MB).
describe("t.match key cache stays bounded", () => {
  it("retains little for many bases x many values", { timeout: TIMEOUT }, () => {
    const status: Record<string, string> = {};
    for (let index = 0; index < 50; index++) status[`v${index}`] = `S${index}`;
    const en: Record<string, unknown> = {};
    for (let base = 0; base < 2000; base++) en[`k${base}`] = status;
    const intl = createIntl({ defaultLocale: "en", locales: { en }, missing: "empty" });
    const before = heapAfterGc();
    for (let base = 0; base < 2000; base++) {
      for (let value = 0; value < 1000; value++) matchAny(intl, `k${base}`, `u${value}`);
    }
    const retained = heapAfterGc() - before;
    log(`retained by 2000 x 1000 t.match misses: ${(retained / MB).toFixed(2)} MB`);
    expect(retained).toBeLessThan(4 * MB);
    expect(matchAny(intl, "k1", "v1")).toBe("S1");
  });

  it("never stores long values", { timeout: TIMEOUT }, () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: { s: {} } }, missing: "empty" });
    const filler = "x".repeat(20_000);
    const before = heapAfterGc();
    for (let index = 0; index < 4096; index++) matchAny(intl, "s", `${index}${filler}`);
    const retained = heapAfterGc() - before;
    log(`retained by 4096 t.match values of 20k chars: ${(retained / KB).toFixed(0)} KB`);
    expect(retained).toBeLessThan(1 * MB);
    expect(matchAny(intl, "s", "y")).toBe("");
  });
});

type Callable = (...args: unknown[]) => unknown;
const isCallable = (value: unknown): value is Callable => typeof value === "function";

// Each view kept its own memos per key: this test read 70.5 MB (root keys) and 213 MB (scoped)
// on main before 0.6.0, and 198.5 MB for root keys while `t()` kept an entry per key and view.
// Views of one locale share their entries now (a time zone changes no key's template): ~1.7 MB.
describe("views share what t() keeps per key", () => {
  const WITH_TIME_ZONE = Symbol.for("typedintl.withTimeZone");
  const zones = Intl.supportedValuesOf("timeZone").slice(0, 300);
  const keys = Array.from({ length: 4000 }, (_, index) => `k${index}`);
  const catalog = (): Record<string, unknown> => {
    const words: Record<string, string> = {};
    for (const key of keys) words[key] = `Text of ${key}`;
    return { ...words, ns: { ...words } };
  };
  /** `t` of the view of `intl` in `zone` (as the React provider gets it), scoped to `ns` if set. */
  const tInZone = (intl: object, zone: string, ns?: string): Callable => {
    const withTimeZone: unknown = Reflect.get(intl, WITH_TIME_ZONE);
    if (!isCallable(withTimeZone)) throw new TypeError("no time-zone hook");
    const view = withTimeZone(zone);
    const t: unknown =
      typeof view === "object" && view !== null ? Reflect.get(view, "t") : undefined;
    if (!isCallable(t)) throw new TypeError("no view translator");
    if (ns === undefined) return t;
    const scope: unknown = Reflect.get(t, "scope");
    const scoped = isCallable(scope) ? scope(ns) : undefined;
    if (!isCallable(scoped)) throw new TypeError("no scoped translator");
    return scoped;
  };
  /** Heap retained by reading every key in every zone's view (scoped to `ns` if set). */
  const retainedByViews = (ns?: string): number => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog() } });
    const before = heapAfterGc();
    let total = 0;
    for (const zone of zones) {
      const t = tInZone(intl, zone, ns);
      for (const key of keys) total += String(t(key)).length;
    }
    const retained = heapAfterGc() - before;
    expect(total).toBe(zones.length * keys.reduce((sum, key) => sum + `Text of ${key}`.length, 0));
    // Keep the instance (and its views) alive across the second measurement.
    expect(intl.t("k1")).toBe("Text of k1");
    return retained;
  };

  it("300 time-zoned views of 4000 keys retain under 4 MB", { timeout: TIMEOUT }, () => {
    expect(zones).toHaveLength(300);
    const retained = retainedByViews();
    log(`retained by 300 views x 4000 keys: ${(retained / MB).toFixed(2)} MB`);
    expect(retained).toBeLessThan(4 * MB);
  });

  it("and their scoped translators under 4 MB", { timeout: TIMEOUT }, () => {
    const retained = retainedByViews("ns");
    log(`retained by 300 views x 4000 scoped keys: ${(retained / MB).toFixed(2)} MB`);
    expect(retained).toBeLessThan(4 * MB);
  });
});

/** `%StringIsFlat` (V8); throws, naming the cause, when the process cannot call it. */
function stringIsFlat(): (text: string) => boolean {
  let probe: unknown;
  try {
    probe = runInThisContext("(text) => %StringIsFlat(text)");
  } catch (error) {
    // A missing flag and an intrinsic this V8 no longer has both throw a SyntaxError here.
    throw new Error(
      "%StringIsFlat is unavailable: run with --allow-natives-syntax (vitest.scale.config.ts sets it), on a V8 that still has the intrinsic",
      { cause: error },
    );
  }
  if (typeof probe !== "function")
    throw new TypeError("%StringIsFlat did not compile to a function");
  return (text) => {
    const flat: unknown = Reflect.apply(probe, undefined, [text]);
    return flat === true;
  };
}

/** Every text value in `parts`, at any depth. */
function texts(parts: readonly IRPart[], out: string[] = []): string[] {
  for (const part of parts) {
    if (part.type === "text") out.push(part.value);
    else if (part.type === "tag") texts(part.children, out);
    else if (part.type === "match")
      for (const branch of Object.values(part.cases)) texts(branch, out);
  }
  return out;
}

/** 10k messages shaped like a real catalog: 70% text, 20% two params, 10% plural. */
function catalogOf(count: number): {
  readonly en: Record<string, string>;
  readonly de: Record<string, string>;
  readonly icu: string[];
  readonly params: (key: string) => Record<string, unknown> | undefined;
} {
  const en: Record<string, string> = {};
  const de: Record<string, string> = {};
  const kinds = new Map<string, "plural" | "interp" | "text">();
  for (let index = 0; index < count; index++) {
    const section = Math.floor(index / 50);
    const key = `s${section}_k${index % 50}`;
    const slot = index % 10;
    if (slot === 0) {
      en[key] =
        `{count, plural, =0 {No files in folder ${index}} one {# file in folder ${index}} other {# files in folder ${index}}}`;
      de[key] =
        `{count, plural, =0 {Keine Dateien in Ordner ${index}} one {# Datei in Ordner ${index}} other {# Dateien in Ordner ${index}}}`;
      kinds.set(key, "plural");
    } else if (slot <= 2) {
      en[key] =
        `Hello {firstName} {lastName}, you have notification ${index} in section ${section}`;
      de[key] =
        `Hallo {firstName} {lastName}, du hast Benachrichtigung ${index} in Abschnitt ${section}`;
      kinds.set(key, "interp");
    } else {
      en[key] = `Label number ${index} for section ${section} of the application`;
      de[key] = `Beschriftung Nummer ${index} für Abschnitt ${section} der Anwendung`;
      kinds.set(key, "text");
    }
  }
  const icu = [...kinds].flatMap(([key, kind]) =>
    kind === "text" ? [] : [en[key] ?? "", de[key] ?? ""],
  );
  const interp = { firstName: "Ada", lastName: "Lovelace" };
  const plural = { count: 3 };
  return {
    // Flat copies, as catalogs read from JSON or modules are.
    en: structuredClone(en),
    de: structuredClone(de),
    icu,
    params: (key) => {
      const kind = kinds.get(key);
      if (kind === "interp") return interp;
      return kind === "plural" ? plural : undefined;
    },
  };
}

/** Heap retained by formatting every key of `catalog` in en and de with `syntax`. */
function retainedByFormatting(
  catalog: ReturnType<typeof catalogOf>,
  syntax: ReturnType<typeof createICUSyntax>,
): number {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: catalog.en, de: catalog.de },
    syntax,
  });
  const before = heapAfterGc();
  let total = 0;
  for (const locale of ["en", "de"] as const) {
    void intl.setLocale(locale);
    for (const key of Object.keys(catalog.en)) total += intl.t(key, catalog.params(key)).length;
  }
  expect(total).toBeGreaterThan(0);
  const retained = heapAfterGc() - before;
  // Keep the instance (and its caches) alive across the second measurement.
  expect(intl.getLocale()).toBe("de");
  return retained;
}

/** Register `templates` packed, as the build plugins do; only the registry keeps the payload. */
function registerPacked(templates: readonly string[]): void {
  const packed: unknown = JSON.parse(packCompiled(templates).source);
  if (!Array.isArray(packed)) throw new TypeError("packed");
  registerCompiled(packed, 2);
}

describe("compiled ICU messages stay compact in memory", () => {
  it("runtime parser IR keeps flat text (no cons-string trees)", { timeout: TIMEOUT }, () => {
    const isFlat = stringIsFlat();
    const { icu } = catalogOf(500);
    const templates = [
      ...icu,
      "A long literal before {name} and a long literal after it, with 'quoted {text}' too",
      "{n, plural, one {# long plural branch text for one} other {# long plural branch text, other}}",
      "<b>Bold text that is long enough</b> then text after the tag that is long too",
    ];
    let checked = 0;
    for (const template of templates) {
      for (const value of texts(parseICU(template).ir.parts)) {
        // V8 copies strings under 13 characters instead of slicing or concatenating them.
        if (value.length < 13) continue;
        checked++;
        expect({ value, flat: isFlat(value) }).toEqual({ value, flat: true });
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  // Before: 10.6 MB retained by formatting (parsed IR of 6k templates), now ~3.3 MB.
  it("runtime-parsed IR of 6k templates retains under 4.5 MB", { timeout: TIMEOUT }, () => {
    const catalog = catalogOf(10_000);
    const retained = retainedByFormatting(catalog, createFullICUSyntax());
    log(`retained by formatting, runtime parser: ${(retained / MB).toFixed(2)} MB`);
    expect(retained).toBeLessThan(4.5 * MB);
  });

  // Before: 2.3 MB (decoded IR with over-sized arrays and one part object per `{name}` / `#`), now
  // ~0.4 MB.
  it("decoded packed IR of 6k templates retains under 1 MB", { timeout: TIMEOUT }, () => {
    const catalog = catalogOf(10_000);
    registerPacked(catalog.icu);
    const retained = retainedByFormatting(catalog, createICUSyntax());
    log(`retained by formatting, packed decoder: ${(retained / KB).toFixed(0)} KB`);
    expect(retained).toBeLessThan(1 * MB);
  });
});
