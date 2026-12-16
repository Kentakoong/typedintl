import { getHeapSpaceStatistics } from "node:v8";
import { runInThisContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { createIntl, simpleSyntax } from "../../src/core/index.js";
import { selectPlural } from "../../src/intl/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import {
  createICUSyntax as createFullICUSyntax,
  parseICU,
  type IRPart,
} from "../../src/syntax/icu/index.js";
import { createICUSyntax } from "../../src/syntax/icu/precompiled/index.js";
import { registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { heapAfterGc } from "../helpers/complexity.js";

const TIMEOUT = 120_000;
const KB = 1024;
const MB = 1024 * KB;

const log = (line: string): void => {
  if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) process.stdout.write(`[scale] ${line}\n`);
};

/** Bytes in the young generation, which every short-lived allocation lands in first. */
const youngBytes = (): number =>
  getHeapSpaceStatistics().find((space) => space.space_name === "new_space")?.space_used_size ?? 0;

/**
 * Bytes allocated per call of `fn`: the young-generation growth over `calls` calls right after a
 * full GC, the least of five runs (a run that a scavenge interrupted reads negative and is skipped;
 * the least run is the one without unrelated allocations of the test runner).
 */
function bytesPerCall(fn: () => unknown, calls = 20_000): number {
  const { gc } = globalThis;
  if (gc === undefined) throw new Error("bytesPerCall() needs node --expose-gc");
  let sink = 0;
  for (let index = 0; index < 50_000; index++) sink += fn() === undefined ? 0 : 1;
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 5; run++) {
    gc();
    const before = youngBytes();
    for (let index = 0; index < calls; index++) sink += fn() === undefined ? 0 : 1;
    const grown = youngBytes() - before;
    if (grown >= 0) best = Math.min(best, grown / calls);
  }
  expect(sink).toBeGreaterThan(0);
  return best;
}

describe("lookups that allocate nothing per call", () => {
  const en = {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    onlyEn: "This text is only in English",
    status: { active: "Active", inactive: "Inactive" },
  };
  const de = {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    status: { active: "Aktiv", inactive: "Inaktiv" },
  };
  const values = ["active", "inactive"] as const;

  // Before: fallback 80 B, `t.match` 64 B, `has` 96 B, simple-syntax `t.match` 32 B per call.
  const syntaxes = [
    ["ICU precompiled", createICUSyntax()],
    ["simple", simpleSyntax],
  ] as const;
  for (const [syntaxName, syntax] of syntaxes) {
    describe(`${syntaxName} syntax`, () => {
      const options = { defaultLocale: "en", locales: { en, de }, syntax } as const;
      const { t } = createIntl(options);
      const deIntl = createIntl({ ...options, locale: "de" });
      let index = 0;
      const cases = {
        "t()": () => t("simple"),
        "t() fallback": () => deIntl.t("onlyEn"),
        "t.match": () => t.match("status", values[index++ & 1] ?? "active"),
        "t.has": () => t.has("nested.deep.title"),
        "has() fallback": () => deIntl.has("onlyEn"),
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
});

/** `%StringIsFlat` (V8), when the process runs with `--allow-natives-syntax`. */
function stringIsFlat(): ((text: string) => boolean) | undefined {
  let probe: unknown;
  try {
    probe = runInThisContext("(text) => %StringIsFlat(text)");
  } catch {
    return undefined;
  }
  if (typeof probe !== "function") return undefined;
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
    if (isFlat === undefined) throw new Error("needs node --allow-natives-syntax");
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
