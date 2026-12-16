import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import * as full from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import {
  ICUNotCompiledError,
  hasCompiled,
  registerCompiled,
} from "../../src/syntax/icu/runtime/index.js";

const { ICU_COMPILED_VERSION, parseICU } = full;

/** Every ICU feature the evaluator supports, so parity covers the whole IR. */
const fixture = {
  plain: "Welcome",
  greet: "Hello {name}!",
  items:
    "{count, plural, offset:1 =0 {Nobody} =1 {Only {host}} one {{host} and # other} other {{host} and # others}}",
  gender: "{who, select, male {He} female {She} other {They}} replied",
  rank: "You finished {place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
  money: "Total: {amount, number, ::currency/EUR}",
  pct: "Done: {ratio, number, ::percent .0}",
  compact: "{views, number, ::compact-short} views",
  integer: "{n, number, integer} kg",
  dates: "On {d, date, ::yyyyMMMd} at {d, time, ::Hm} ({d, date, long})",
  tags: "Read the <link>{label}</link> or <b>skip</b><br/>",
  nested:
    "{host, select, ada {{guests, plural, =0 {Ada is alone} one {Ada and <b>#</b> guest} other {Ada and <b>#</b> guests}}} other {{guests, plural, other {# guests}}}}",
  escaped: "It''s '{literal}' for {name}",
} as const;

const PARAMS: Record<string, Record<string, unknown> | undefined> = {
  plain: undefined,
  greet: { name: "Ada" },
  items: { count: 3, host: "Ada" },
  gender: { who: "female" },
  rank: { place: 22 },
  money: { amount: 1234.5 },
  pct: { ratio: 0.256 },
  compact: { views: 12_345 },
  integer: { n: 7.6 },
  dates: { d: new Date(Date.UTC(2026, 0, 2, 12, 30)) },
  tags: { label: "docs", link: (chunks: unknown) => ["<a>", chunks, "</a>"] },
  nested: { host: "ada", guests: 2 },
  escaped: { name: "Bo" },
};

const register = (templates: readonly string[]): void => {
  const messages: Record<string, full.IRMessage> = {};
  for (const template of templates) messages[template] = parseICU(template).ir;
  registerCompiled(messages, ICU_COMPILED_VERSION);
};

/** Names exported by an index module, read from its `export` statements (types included). */
function exportNames(relPath: string): string[] {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const names = new Set<string>();
  for (const [, list = ""] of source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/gu)) {
    for (const item of list.split(",")) {
      const name = item.replace(/^\s*type\s+/u, "").trim();
      if (name.length > 0) names.add(name);
    }
  }
  for (const [, name = ""] of source.matchAll(/export\s+(?:const|function|class)\s+(\w+)/gu)) {
    names.add(name);
  }
  return [...names].toSorted();
}

describe("typedintl/syntax/icu/runtime registry", () => {
  it("merges registrations idempotently, keyed by template", () => {
    const one = "Registry one {a}";
    const two = "Registry two {b}";
    expect(hasCompiled(one)).toBe(false);
    register([one]);
    register([one]);
    register([two]);
    expect(hasCompiled(one)).toBe(true);
    expect(hasCompiled(two)).toBe(true);
    expect(precompiled.icuSyntax.format(one, { a: "x" }, "en")).toBe("Registry one x");
    expect(precompiled.icuSyntax.format(two, { b: "y" }, "en")).toBe("Registry two y");
  });

  it("rejects IR from another version without registering it", () => {
    const template = "Stale {x}";
    expect(() => {
      registerCompiled({ [template]: parseICU(template).ir }, ICU_COMPILED_VERSION + 1);
    }).toThrow(
      `[typedintl] Precompiled ICU messages have IR version ${ICU_COMPILED_VERSION + 1}, but this typedintl runtime expects ${ICU_COMPILED_VERSION}`,
    );
    expect(hasCompiled(template)).toBe(false);
  });

  it("shares one registry across duplicate module instances via globalThis", async () => {
    vi.resetModules();
    const copy = await import("../../src/syntax/icu/registry.js");
    expect(copy.registerCompiled).not.toBe(registerCompiled);

    const template = "Shared across chunks {n}";
    copy.registerCompiled({ [template]: parseICU(template).ir }, ICU_COMPILED_VERSION);
    expect(hasCompiled(template)).toBe(true);
    expect(precompiled.icuSyntax.format(template, { n: 1 }, "en")).toBe("Shared across chunks 1");
    expect(typeof Reflect.get(globalThis, Symbol.for("typedintl.icu.compiled"))).toBe("object");
  });
});

describe("@typedintl/core/syntax/icu/precompiled", () => {
  it("exports the same names as typedintl/syntax/icu", () => {
    expect(Object.keys(precompiled).toSorted()).toEqual(Object.keys(full).toSorted());
    expect(exportNames("../../src/syntax/icu/precompiled/index.ts")).toEqual(
      exportNames("../../src/syntax/icu/index.ts"),
    );
    expect(precompiled.ICU_COMPILED_VERSION).toBe(full.ICU_COMPILED_VERSION);
    expect(precompiled.ICUSyntaxError).toBe(full.ICUSyntaxError);
    expect(precompiled.icuSyntax.id).toBe(full.icuSyntax.id);
  });

  it("formats registered IR exactly like the parser build", () => {
    register(Object.values(fixture));
    const styles = { number: { kg: { style: "unit", unit: "kilogram" } } } as const;
    const pairs = [
      [precompiled.icuSyntax, full.icuSyntax],
      [precompiled.createICUSyntax({ styles }), full.createICUSyntax({ styles })],
    ] as const;
    for (const [pre, parsed] of pairs) {
      for (const locale of ["en", "de", "ar"]) {
        for (const [key, template] of Object.entries(fixture)) {
          const params = PARAMS[key];
          expect(pre.format(template, params, locale), `${key} (${locale})`).toEqual(
            parsed.format(template, params, locale),
          );
          expect(pre.formatToParts?.(template, params, locale)).toEqual(
            parsed.formatToParts?.(template, params, locale),
          );
        }
      }
    }
    expect(precompiled.icuSyntax.format(fixture.items, { count: 3, host: "Ada" }, "en")).toBe(
      "Ada and 2 others",
    );
  });

  it("formats packed registrations exactly like the parser build", () => {
    // Replaces the verbose IR registered above: every lookup below decodes the packed form.
    const { source, version } = packCompiled(Object.values(fixture));
    const packed: unknown = runInNewContext(`(${source})`);
    if (!Array.isArray(packed)) throw new TypeError("packed source is not an array");
    registerCompiled(packed, version);
    const styles = { number: { kg: { style: "unit", unit: "kilogram" } } } as const;
    const pairs = [
      [precompiled.icuSyntax, full.icuSyntax],
      [precompiled.createICUSyntax({ styles }), full.createICUSyntax({ styles })],
    ] as const;
    for (const [pre, parsed] of pairs) {
      for (const locale of ["en", "de", "ar"]) {
        for (const [key, template] of Object.entries(fixture)) {
          const params = PARAMS[key];
          expect(pre.format(template, params, locale), `${key} (${locale})`).toEqual(
            parsed.format(template, params, locale),
          );
          expect(pre.formatToParts?.(template, params, locale)).toEqual(
            parsed.formatToParts?.(template, params, locale),
          );
        }
      }
    }
  });

  it("passes plain templates through without registry entries", () => {
    const template = "Never registered, no ICU syntax";
    expect(hasCompiled(template)).toBe(false);
    expect(precompiled.icuSyntax.format(template, undefined, "en")).toBe(template);
    expect(precompiled.icuSyntax.formatToParts?.("", undefined, "en")).toEqual([]);
  });

  it("reports an unregistered template as a format-error and falls back", () => {
    const missing = "Unregistered {name}";
    expect(() => precompiled.icuSyntax.format(missing, { name: "Ada" }, "en")).toThrow(
      ICUNotCompiledError,
    );

    const events: { reason?: string | undefined; error?: unknown }[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { bye: missing } },
      syntax: precompiled.icuSyntax,
      onMissing: (event) => {
        events.push(event);
      },
    });
    expect(() => intl.t("bye", { name: "Ada" })).not.toThrow();
    expect(intl.t("bye", { name: "Ada" })).toBe("bye");
    expect(events[0]?.reason).toBe("format-error");
    expect(events[0]?.error).toBeInstanceOf(ICUNotCompiledError);
    expect(String(events[0]?.error)).toContain("typedintl build plugin");
  });

  it("is SSR-safe: two locales format concurrently from one registry", async () => {
    const en = { items: "{n, plural, one {# item} other {# items}}", hi: "Hi {name}" } as const;
    const de = { items: "{n, plural, one {# Artikel} other {# Artikel}}", hi: "Hallo {name}" };
    // Each locale chunk registers its own IR, as the plugin's per-module transform does.
    register(Object.values(en));
    register(Object.values(de));
    // One request-scoped instance per locale, sharing the adapter and the global registry.
    const render = async (locale: "en" | "de", n: number): Promise<string> => {
      const scoped = createIntl({
        defaultLocale: locale,
        locales: { en, de },
        syntax: precompiled.icuSyntax,
      });
      await Promise.resolve();
      const items = scoped.t("items", { n });
      await new Promise((done) => {
        setTimeout(done, 1);
      });
      return `${scoped.t("hi", { name: locale })} ${items}`;
    };
    const results = await Promise.all([render("en", 1), render("de", 1234), render("en", 3)]);
    expect(results).toEqual(["Hi en 1 item", "Hallo de 1.234 Artikel", "Hi en 3 items"]);
  });

  it("parseICU throws a clear error instead of parsing", () => {
    expect(() => precompiled.parseICU("{n}")).toThrow(
      "[typedintl] parseICU is unavailable: ICU messages are precompiled by the typedintl build plugin",
    );
    expect(() => precompiled.parseICU("{n}")).toThrow("with the `exclude` option");
  });

  it("bundles without the ICU message parser", async () => {
    const result = await build({
      entryPoints: [
        fileURLToPath(new URL("../../src/syntax/icu/precompiled/index.ts", import.meta.url)),
      ],
      bundle: true,
      format: "esm",
      write: false,
      metafile: true,
      alias: {
        "@typedintl/shared": fileURLToPath(
          new URL("../../../shared/src/index.ts", import.meta.url),
        ),
      },
    });
    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.some((file) => file.includes("syntax/icu/engine.ts"))).toBe(true);
    expect(inputs.filter((file) => file.includes("@formatjs"))).toEqual([]);
    expect(inputs.filter((file) => file.endsWith("syntax/icu/parser.ts"))).toEqual([]);
  });
});

/** Bytes of each source module in a bundle of `code` (an entry importing from src). */
async function bundledModules(code: string): Promise<Map<string, number>> {
  const result = await build({
    stdin: { contents: code, resolveDir: fileURLToPath(new URL(".", import.meta.url)) },
    bundle: true,
    format: "esm",
    write: false,
    metafile: true,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    external: ["react", "react-dom"],
    alias: {
      "@typedintl/shared": fileURLToPath(new URL("../../../shared/src/index.ts", import.meta.url)),
    },
  });
  const out = new Map<string, number>();
  for (const output of Object.values(result.metafile.outputs)) {
    for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (bytesInOutput > 0) out.set(file, bytesInOutput);
    }
  }
  return out;
}

const bundles = (modules: Map<string, number>, suffix: string): boolean =>
  [...modules.keys()].some((file) => file.endsWith(suffix));

describe("createIntl / defineI18n from the ICU entries: bundles", () => {
  const precompiledEntry = "../../src/syntax/icu/precompiled/index.ts";

  it("leave the simple syntax out of createIntl / defineI18n from the ICU entry", async () => {
    const lean = await bundledModules(
      `export { createIntl, defineI18n } from "${precompiledEntry}";`,
    );
    expect(bundles(lean, "core/intl.ts")).toBe(true);
    expect(bundles(lean, "core/define.ts")).toBe(true);
    expect(bundles(lean, "core/syntax.ts")).toBe(false);
    expect(bundles(lean, "syntax/icu/parser.ts")).toBe(false);

    const react = await bundledModules(
      `export { defineI18n } from "${precompiledEntry}";
       export { createReactI18n } from "../../src/providers/react/index.ts";`,
    );
    expect(bundles(react, "core/syntax.ts")).toBe(false);
  });

  it("keep the simple syntax in createIntl from the core entry (the default)", async () => {
    const core = await bundledModules(`export { createIntl } from "../../src/core/index.ts";`);
    expect(bundles(core, "core/syntax.ts")).toBe(true);
  });
});
