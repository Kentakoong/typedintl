/**
 * Bundle size: one client entry per library, bundled by esbuild with identical settings.
 *
 * - "runtime": imports the library, sets up en with three messages and formats one simple, one
 *   interpolated and one plural message (the smallest real use).
 * - "+200×2": the same setup with 200 generated messages in en and de, every key formatted once
 *   (so a compiler cannot tree-shake unused messages away).
 *
 * Each bundle is executed once in Node and its output checked before it is measured.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "esbuild";
import { ADAPTERS, type AdapterId } from "./adapters/index.ts";
import { type Locale, scaleMessages } from "./messages.ts";
import {
  type CatalogSet,
  catalogFile,
  GEN,
  namespaceFile,
  paraglideDir,
  ROOT,
  SCENARIO_NAMESPACE,
  scaleNamespaceOf,
  writeFile,
} from "./paths.ts";

type Variant = "runtime" | "full";

interface Spec {
  readonly imports: string;
  /** Instance setup; the catalogs are in scope as `en` (and `de`). */
  readonly setup: (locales: readonly Locale[], set: CatalogSet) => string;
  /** Expressions where `KEY` is the message key. */
  readonly text: string;
  readonly interp: string;
  readonly plural: string;
  /**
   * Generated catalogs to import (defaults to the adapter id); none for Paraglide and for
   * namespace modules (their setup imports them).
   */
  readonly catalogs?: string | false;
  readonly alias?: Record<string, string>;
}

const both = (locales: readonly Locale[], fn: (locale: Locale) => string): string =>
  locales.map(fn).join(", ");

const typedintlSetup =
  (syntax: string) =>
  (locales: readonly Locale[]): string =>
    `const intl = createIntl({ defaultLocale: "en", locales: { ${locales.join(", ")} }${syntax} });`;

const i18nextSetup = (use: string) => (locales: readonly Locale[]) =>
  `i18next${use}.init({ lng: "en", fallbackLng: "en", initAsync: false, interpolation: { escapeValue: false }, resources: { ${both(locales, (l) => `${l}: { translation: ${l} }`)} } });`;

const formatjsSetup = (locales: readonly Locale[]): string =>
  `const cache = createIntlCache();\nconst intls = { ${both(locales, (l) => `${l}: createIntl({ locale: "${l}", messages: ${l} }, cache)`)} };\nconst intl = intls.en;`;

/**
 * What the `typedintl()` plugin makes of a namespace app: each import of a namespace is a handle,
 * `defineNamespace(id, { locale: () => import(module) })`, and `t` comes from it
 * (`await intl.loadNamespace(handle, locale)`). One bundle here (no code splitting), so every
 * locale's words are in it, as the other entries import both catalogs. The 200 messages are 4
 * namespaces (`s0_k7` is `k7` of `s0`).
 */
function namespaceSetup(locales: readonly Locale[], set: CatalogSet): string {
  const names =
    set === "min" || set === "scenario"
      ? [SCENARIO_NAMESPACE]
      : [...new Set(scaleMessages(200).map((m) => scaleNamespaceOf(m.key)[0]))];
  const handles = names.map(
    (name) =>
      `${JSON.stringify(name)}: defineNamespace(${JSON.stringify(name)}, { ${both(locales, (l) => `${l}: () => import(${JSON.stringify(namespaceFile(set, name, l))})`)} })`,
  );
  return `const handles = { ${handles.join(", ")} };
const i18n = defineI18n({ locales: ${JSON.stringify(locales)}, syntax: icuSyntax, load: namespaces() });
const ts = {};
for (const [name, ns] of Object.entries(handles)) {
  ts[name] = await i18n.intl.loadNamespace(ns);
${locales.includes("de") ? `  await i18n.intl.loadNamespace(ns, "de");\n` : ""}}
const tr = (key, params) => {
  const at = key.indexOf("_");
  return at < 0 ? ts[${JSON.stringify(SCENARIO_NAMESPACE)}](key, params) : ts[key.slice(0, at)](key.slice(at + 1), params);
};`;
}

const SPECS: Record<AdapterId, Spec> = {
  "typedintl-namespaces": {
    imports: `import { defineI18n } from "@typedintl/core";\nimport { defineNamespace, namespaces } from "@typedintl/core/namespace";\nimport { icuSyntax } from "@typedintl/core/syntax/icu";`,
    setup: namespaceSetup,
    text: `tr(KEY)`,
    interp: `tr(KEY, P)`,
    plural: `tr(KEY, { count: 3 })`,
    catalogs: false,
  },
  "typedintl-simple": {
    imports: `import { createIntl } from "@typedintl/core";\nimport { selectPlural } from "@typedintl/core/intl";`,
    setup: (locales) =>
      `${typedintlSetup("")(locales)}\nconst pk = (n) => (n === 0 ? "zero" : selectPlural(intl.getLocale(), n));`,
    text: `intl.t(KEY)`,
    interp: `intl.t(KEY, P)`,
    plural: `intl.t.match(KEY, pk(3), { count: 3 })`,
  },
  "typedintl-icu": {
    imports: `import { createIntl } from "@typedintl/core";\nimport { icuSyntax } from "@typedintl/core/syntax/icu";`,
    setup: typedintlSetup(", syntax: icuSyntax"),
    text: `intl.t(KEY)`,
    interp: `intl.t(KEY, P)`,
    plural: `intl.t(KEY, { count: 3 })`,
  },
  "typedintl-icu-precompiled": {
    // What the build plugin produces: the precompiled module instead of `@typedintl/core/syntax/icu`,
    // and catalog modules that register their packed IR.
    imports: `import { createIntl } from "@typedintl/core";\nimport { icuSyntax } from "@typedintl/core/syntax/icu/precompiled";`,
    setup: typedintlSetup(", syntax: icuSyntax"),
    text: `intl.t(KEY)`,
    interp: `intl.t(KEY, P)`,
    plural: `intl.t(KEY, { count: 3 })`,
  },
  i18next: {
    imports: `import i18next from "i18next";`,
    setup: i18nextSetup(""),
    text: `i18next.t(KEY)`,
    interp: `i18next.t(KEY, P)`,
    plural: `i18next.t(KEY, { count: 3 })`,
  },
  "i18next-icu": {
    imports: `import i18next from "i18next";\nimport ICU from "i18next-icu";`,
    setup: i18nextSetup(".use(ICU)"),
    text: `i18next.t(KEY)`,
    interp: `i18next.t(KEY, P)`,
    plural: `i18next.t(KEY, { count: 3 })`,
  },
  formatjs: {
    imports: `import { createIntl, createIntlCache } from "@formatjs/intl";`,
    setup: formatjsSetup,
    text: `intl.formatMessage({ id: KEY })`,
    interp: `intl.formatMessage({ id: KEY }, P)`,
    plural: `intl.formatMessage({ id: KEY }, { count: 3 })`,
  },
  "formatjs-precompiled": {
    imports: `import { createIntl, createIntlCache } from "@formatjs/intl";`,
    setup: formatjsSetup,
    text: `intl.formatMessage({ id: KEY })`,
    interp: `intl.formatMessage({ id: KEY }, P)`,
    plural: `intl.formatMessage({ id: KEY }, { count: 3 })`,
    // Documented with pre-parsed messages: alias the parser to its `no-parser` build.
    alias: {
      "@formatjs/icu-messageformat-parser": createRequire(
        realpathSync(join(ROOT, "node_modules/intl-messageformat/package.json")),
      ).resolve("@formatjs/icu-messageformat-parser/no-parser.js"),
    },
  },
  "use-intl": {
    imports: `import { createTranslator } from "use-intl/core";`,
    setup: (locales) =>
      `const ts = { ${both(locales, (l) => `${l}: createTranslator({ locale: "${l}", messages: ${l} })`)} };\nconst t = ts.en;`,
    text: `t(KEY)`,
    interp: `t(KEY, P)`,
    plural: `t(KEY, { count: 3 })`,
  },
  lingui: {
    imports: `import { setupI18n } from "@lingui/core";`,
    setup: (locales) =>
      `const i18n = setupI18n({ locale: "en", messages: { ${locales.join(", ")} } });`,
    text: `i18n._(KEY)`,
    interp: `i18n._(KEY, P)`,
    plural: `i18n._(KEY, { count: 3 })`,
  },
  paraglide: {
    imports: `import { m } from "PARAGLIDE/messages.js";`,
    setup: () => ``,
    text: `m[KEY]()`,
    interp: `m[KEY](P)`,
    plural: `m[KEY]({ count: 3 })`,
    catalogs: false,
  },
  "typesafe-i18n": {
    imports: `import { i18nObject } from "typesafe-i18n";`,
    setup: (locales) =>
      `const LLs = { ${both(locales, (l) => `${l}: i18nObject("${l}", ${l})`)} };\nconst LL = LLs.en;`,
    text: `LL[KEY]()`,
    interp: `LL[KEY](P)`,
    plural: `LL[KEY]({ count: 3 })`,
  },
  rosetta: {
    imports: `import rosetta from "rosetta";`,
    setup: (locales) => `const i18n = rosetta({ ${locales.join(", ")} });\ni18n.locale("en");`,
    text: `i18n.t(KEY)`,
    interp: `i18n.t(KEY, P)`,
    plural: `i18n.t(KEY, { count: 3 })`,
  },
};

const at = (expression: string, key: string): string => expression.replaceAll("KEY", key);

function entrySource(id: AdapterId, variant: Variant): string {
  const spec = SPECS[id];
  const set: CatalogSet = variant === "runtime" ? "min" : "scale200";
  const locales: readonly Locale[] = variant === "runtime" ? ["en"] : ["en", "de"];
  const catalogs = spec.catalogs === false ? undefined : (spec.catalogs ?? id);
  const imports = [
    spec.imports.replace("PARAGLIDE", paraglideDir(set, "browser")),
    ...(catalogs === undefined
      ? []
      : locales.map((l) => `import ${l} from ${JSON.stringify(catalogFile(catalogs, set, l))};`)),
  ];
  const head = `${imports.join("\n")}\nconst P = { firstName: "Ada", lastName: "Lovelace" };\n${spec.setup(locales, set)}\n`;
  if (variant === "runtime") {
    return `${head}globalThis.__out = [${at(spec.text, `"simple"`)}, ${at(spec.plural, `"items"`)}, ${at(spec.interp, `"greeting"`)}];\n`;
  }
  const keys = scaleMessages(200).map((message) => [
    message.key,
    message.kind === "text" ? 0 : message.kind === "interp" ? 1 : 2,
  ]);
  return `${head}const KEYS = ${JSON.stringify(keys)};
const out = [];
for (const [k, kind] of KEYS) out.push(kind === 0 ? ${at(spec.text, "k")} : kind === 1 ? ${at(spec.interp, "k")} : ${at(spec.plural, "k")});
globalThis.__out = out;
`;
}

export interface SizeResult {
  minified: number;
  gzip: number;
  brotli: number;
}

const EXPECTED_RUNTIME = ["Welcome", "3 items", "Hello Ada Lovelace!"];

/** Execute the bundle once and check what it formatted. */
function verify(id: AdapterId, variant: Variant, file: string): void {
  const raw = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(`file://${file}`)}); process.stdout.write(JSON.stringify(globalThis.__out));`,
    ],
    { cwd: ROOT, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] },
  );
  const out = JSON.parse(raw) as string[];
  const keys = scaleMessages(200).map((message) => message.key);
  const ok =
    variant === "runtime"
      ? JSON.stringify(out) === JSON.stringify(EXPECTED_RUNTIME)
      : out.length === keys.length &&
        out.every((value, i) => typeof value === "string" && value !== "" && value !== keys[i]);
  if (!ok) throw new Error(`size entry ${id}/${variant} formatted ${raw.slice(0, 300)}`);
}

export async function measureSize(id: AdapterId, variant: Variant): Promise<SizeResult> {
  const entry = join(GEN, "size", id, `${variant}.mjs`);
  const outfile = join(GEN, "size", id, `${variant}.bundle.mjs`);
  writeFile(entry, entrySource(id, variant));
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    treeShaking: true,
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: SPECS[id].alias ?? {},
    nodePaths: [join(ROOT, "node_modules")],
    logLevel: "error",
  });
  verify(id, variant, outfile);
  const code = readFileSync(outfile);
  return {
    minified: code.length,
    gzip: gzipSync(code, { level: 9 }).length,
    brotli: brotliCompressSync(code, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
  };
}

export async function measureSizes(): Promise<Record<AdapterId, Record<Variant, SizeResult>>> {
  const out = {} as Record<AdapterId, Record<Variant, SizeResult>>;
  for (const id of ADAPTERS) {
    out[id] = { runtime: await measureSize(id, "runtime"), full: await measureSize(id, "full") };
  }
  return out;
}
