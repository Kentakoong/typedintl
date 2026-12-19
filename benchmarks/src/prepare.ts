/**
 * Generates every catalog each library needs, in the form its docs recommend for a client app:
 * plain catalog modules for runtime libraries, and the output of each library's own compiler
 * (Lingui compile API, Paraglide compiler, `formatjs compile --ast`, typedintl `packCompiled`
 * exactly as the build plugin appends it) for the precompiled ones.
 */
import { execFileSync } from "node:child_process";
import fs, { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { compileProject, writeOutput } from "@inlang/paraglide-js";
import messageFormatPlugin from "@inlang/plugin-message-format";
import { type InlangPlugin, loadProjectFromDirectory } from "@inlang/sdk";
import { createCompiledCatalog } from "@lingui/cli/api";
import { ICU_PACKED_VERSION, packCompiled, type PackEntry } from "@typedintl/core/syntax/icu/build";
import {
  flatten,
  i18next,
  icu,
  LOCALES,
  paraglide,
  scaleCatalog,
  scaleCatalogI18next,
  scaleCatalogRosettaSource,
  scaleMessages,
  simple,
  typesafe,
  type Locale,
} from "./messages.ts";
import {
  type CatalogSet,
  catalogFile,
  GEN,
  namespaceFile,
  SCENARIO_NAMESPACE,
  scaleNamespaceOf,
  type ParaglideTarget,
  paraglideDir,
  ROOT,
  writeFile,
} from "./paths.ts";

type Catalog = Record<string, unknown>;
type Sources = Record<
  "icu" | "simple" | "i18next" | "typesafe" | "paraglide",
  Record<Locale, Catalog>
> & { rosetta: Record<Locale, string> };

const moduleOf = (value: unknown): string => `export default ${JSON.stringify(value, null, 1)};\n`;

function scenarioSources(): Sources {
  return {
    icu: icu,
    simple: simple,
    i18next: i18next,
    typesafe: typesafe,
    paraglide: paraglide,
    rosetta: { en: rosettaScenario("en"), de: rosettaScenario("de") },
  } as unknown as Sources;
}

const MIN_KEYS = ["simple", "greeting", "items", "items_zero", "items_one", "items_other"];

const pick = (catalog: Catalog): Catalog =>
  Object.fromEntries(Object.entries(catalog).filter(([key]) => MIN_KEYS.includes(key)));

/** Bundle-size "runtime" entry: one simple, one interpolated and one plural message. */
function minSources(): Sources {
  const all = scenarioSources();
  const per = (family: Record<Locale, Catalog>): Record<Locale, Catalog> => ({
    en: pick(family.en),
    de: pick(family.de),
  });
  const rosetta = (locale: Locale): string =>
    `const rules = new Intl.PluralRules(${JSON.stringify(locale)});\nexport default {\n  simple: "Welcome",\n  greeting: "Hello {{firstName}} {{lastName}}!",\n  items: (p) => p.count === 0 ? "No items" : rules.select(p.count) === "one" ? \`\${p.count} item\` : \`\${p.count} items\`,\n};\n`;
  return {
    icu: per(all.icu),
    simple: per(all.simple),
    i18next: per(all.i18next),
    typesafe: per(all.typesafe),
    paraglide: per(all.paraglide),
    rosetta: { en: rosetta("en"), de: rosetta("de") },
  };
}

function rosettaScenario(locale: Locale): string {
  const en = locale === "en";
  const text = (value: string): string => JSON.stringify(value);
  return `const rules = new Intl.PluralRules(${text(locale)});
const money = new Intl.NumberFormat(${text(locale)}, { style: "currency", currency: "EUR" });
const longDate = new Intl.DateTimeFormat(${text(locale)}, { dateStyle: "long" });
export default {
  simple: ${text(en ? "Welcome" : "Willkommen")},
  nested: { deep: { title: ${text(en ? "Account settings" : "Kontoeinstellungen")} } },
  greeting: ${text(en ? "Hello {{firstName}} {{lastName}}!" : "Hallo {{firstName}} {{lastName}}!")},
  items: (p) => p.count === 0 ? ${text(en ? "No items" : "Keine Artikel")} : rules.select(p.count) === "one" ? \`\${p.count} ${en ? "item" : "Artikel"}\` : \`\${p.count} ${en ? "items" : "Artikel"}\`,
  invite: (p) => p.gender === "female" ? ${text(en ? "She invited you" : "Sie hat dich eingeladen")} : p.gender === "male" ? ${text(en ? "He invited you" : "Er hat dich eingeladen")} : ${text(en ? "They invited you" : "Sie haben dich eingeladen")},
  payment: (p) => \`${en ? "Paid" : "Bezahlt"} \${money.format(p.amount)} ${en ? "on" : "am"} \${longDate.format(p.date)}\`,${en ? `\n  onlyEn: ${text("This text is only in English")},` : ""}
};
`;
}

function scaleSources(count: number): Sources {
  const messages = scaleMessages(count);
  const per = <T>(fn: (locale: Locale) => T): Record<Locale, T> => ({ en: fn("en"), de: fn("de") });
  return {
    icu: per((l) => scaleCatalog("icu", messages, l)),
    simple: per((l) => scaleCatalog("simple", messages, l)),
    typesafe: per((l) => scaleCatalog("typesafe", messages, l)),
    paraglide: per((l) => scaleCatalog("paraglide", messages, l)),
    i18next: per((l) => scaleCatalogI18next(messages, l)),
    rosetta: per((l) => scaleCatalogRosettaSource(messages, l)),
  };
}

// --- typedintl precompiled: catalog module + the registration the build plugin appends -------

const NEEDS_PARSE_RE = /[<{}'\\]/u;
const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;

function templatesWithRefs(value: unknown, ref: string, out: PackEntry[]): void {
  if (typeof value === "string") {
    if (NEEDS_PARSE_RE.test(value)) out.push({ template: value, ref });
    return;
  }
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    const access = IDENTIFIER_RE.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
    templatesWithRefs(child, ref + access, out);
  }
}

/**
 * The build plugin appends `registerCompiled(packCompiled(...).source, version)` to each catalog
 * module, using refs to the catalog's own strings when that makes the gzipped module smaller.
 */
export function typedintlPrecompiledModule(catalog: unknown): string {
  const entries: PackEntry[] = [];
  templatesWithRefs(catalog, "catalog", entries);
  const head = `import { registerCompiled as __typedintl_registerCompiled } from "@typedintl/core/syntax/icu/runtime";\nconst catalog = ${JSON.stringify(catalog, null, 1)};\nexport default catalog;\n`;
  // The payload is also exported so the cold-start scenario can re-register it (which drops the
  // decoded IR, as on a fresh page load). Bundlers drop the unused export.
  const withPayload = (source: string): string =>
    `${head}export const __typedintl_payload = ${source};\nexport const __typedintl_version = ${ICU_PACKED_VERSION};\n__typedintl_registerCompiled(__typedintl_payload, __typedintl_version);\n`;
  const literal = withPayload(packCompiled(entries.map((e) => e.template)).source);
  const refs = withPayload(packCompiled(entries).source);
  return gzipSync(refs).length < gzipSync(literal).length ? refs : literal;
}

// --- typedintl namespace modules ----------------------------------------------------------------

/**
 * A namespace's modules as a namespace app writes them: the default locale's default-exports
 * `defineMessages({ ... })`, every other locale's a plain object.
 */
function writeNamespaceModules(set: CatalogSet, namespace: string, words: Record<Locale, Catalog>) {
  for (const locale of LOCALES) {
    writeFile(
      namespaceFile(set, namespace, locale),
      locale === "en"
        ? `import { defineMessages } from "@typedintl/core";\nexport default defineMessages(${JSON.stringify(words[locale], null, 1)});\n`
        : moduleOf(words[locale]),
    );
  }
}

function writeNamespaceCatalogs(set: CatalogSet, sources: Sources): void {
  if (set === "min" || set === "scenario") {
    writeNamespaceModules(set, SCENARIO_NAMESPACE, sources.icu);
    return;
  }
  const split: Record<string, Record<Locale, Catalog>> = {};
  for (const locale of LOCALES) {
    for (const [key, value] of Object.entries(sources.icu[locale])) {
      const [namespace, item] = scaleNamespaceOf(key);
      ((split[namespace] ??= { en: {}, de: {} })[locale] as Catalog)[item] = value;
    }
  }
  for (const [namespace, words] of Object.entries(split))
    writeNamespaceModules(set, namespace, words);
}

// --- per-library writers ------------------------------------------------------------------------

function writePlainCatalogs(set: CatalogSet, sources: Sources): void {
  for (const locale of LOCALES) {
    writeFile(catalogFile("typedintl-simple", set, locale), moduleOf(sources.simple[locale]));
    writeFile(catalogFile("typedintl-icu", set, locale), moduleOf(sources.icu[locale]));
    writeFile(
      catalogFile("typedintl-icu-precompiled", set, locale),
      typedintlPrecompiledModule(sources.icu[locale]),
    );
    writeFile(catalogFile("i18next", set, locale), moduleOf(sources.i18next[locale]));
    writeFile(catalogFile("i18next-icu", set, locale), moduleOf(sources.icu[locale]));
    writeFile(catalogFile("use-intl", set, locale), moduleOf(sources.icu[locale]));
    writeFile(catalogFile("formatjs", set, locale), moduleOf(flatten(sources.icu[locale])));
    writeFile(catalogFile("typesafe-i18n", set, locale), moduleOf(sources.typesafe[locale]));
    writeFile(catalogFile("rosetta", set, locale), sources.rosetta[locale]);
  }
}

/** `formatjs compile --ast`, the documented way to ship pre-parsed messages. */
function writeFormatjsAst(set: CatalogSet, sources: Sources): void {
  const tmp = join(GEN, "tmp", "formatjs", set);
  mkdirSync(tmp, { recursive: true });
  for (const locale of LOCALES) {
    const input = join(tmp, `${locale}.json`);
    const output = join(tmp, `${locale}.ast.json`);
    writeFile(input, JSON.stringify(flatten(sources.icu[locale])));
    execFileSync(
      join(ROOT, "node_modules/.bin/formatjs"),
      ["compile", input, "--ast", "--format", "simple", "--out-file", output],
      { stdio: "pipe", timeout: 120_000 },
    );
    const ast: unknown = JSON.parse(readFileSync(output, "utf8"));
    writeFile(catalogFile("formatjs-precompiled", set, locale), moduleOf(ast));
  }
}

/**
 * Lingui's compile API (what `lingui compile` runs). Like `lingui compile` with
 * `fallbackLocales: { default: "en" }`, a message missing in de is filled from en at compile time.
 */
function writeLingui(set: CatalogSet, sources: Sources): void {
  const en = flatten(sources.icu.en);
  for (const locale of LOCALES) {
    const merged = locale === "en" ? en : { ...en, ...flatten(sources.icu[locale]) };
    // Lingui has no ICU number skeletons: a named format, passed at the call site, replaces it.
    const messages = Object.fromEntries(
      Object.entries(merged).map(([id, text]) => [id, text.replaceAll("::currency/EUR", "eur")]),
    );
    const { source, errors } = createCompiledCatalog(locale, messages, {
      namespace: "es",
      strict: false,
    });
    if (errors.length > 0) {
      throw new Error(
        `Lingui compile failed: ${errors.map((e) => `${e.id}: ${String(e.error)}`).join("; ")}`,
      );
    }
    writeFile(catalogFile("lingui", set, locale), `${source}\nexport default messages;\n`);
  }
}

/**
 * Paraglide's compiler on an inlang project that uses the message-format plugin (installed
 * locally, so compiling needs no network). `node` uses the globalVariable strategy because the
 * default cookie strategy needs `document`; `browser` keeps the default strategy for the bundle.
 */
async function writeParaglide(
  set: CatalogSet,
  sources: Sources,
  target: ParaglideTarget,
): Promise<void> {
  // The size entry's "runtime" set is en only; every other set has both locales.
  const locales: readonly Locale[] = set === "min" ? ["en"] : LOCALES;
  const messages = Object.fromEntries(locales.map((l) => [l, sources.paraglide[l]]));
  await compileParaglide({
    work: join(GEN, "tmp", "paraglide", `${set}-${target}`),
    out: paraglideDir(set, target),
    messages,
    target,
  });
}

export async function compileParaglide(args: {
  work: string;
  out: string;
  messages: Partial<Record<Locale, unknown>>;
  target: ParaglideTarget;
}): Promise<void> {
  const { work, out, messages, target } = args;
  rmSync(work, { recursive: true, force: true });
  const locales = Object.keys(messages);
  for (const [locale, catalog] of Object.entries(messages)) {
    writeFile(join(work, "messages", `${locale}.json`), JSON.stringify(catalog));
  }
  writeFile(
    join(work, "project.inlang", "settings.json"),
    JSON.stringify({
      baseLocale: "en",
      locales,
      modules: [],
      "plugin.inlang.messageFormat": { pathPattern: join(work, "messages", "{locale}.json") },
    }),
  );
  const project = await loadProjectFromDirectory({
    path: join(work, "project.inlang"),
    fs,
    // The plugin's settings generic does not match the SDK's `InlangPlugin<unknown>` (upstream typing).
    providePlugins: [messageFormatPlugin as InlangPlugin],
  });
  try {
    const output = await compileProject({
      project,
      compilerOptions: {
        ...(target === "node" ? { strategy: ["globalVariable", "baseLocale"] } : {}),
        isServer: "false",
        isDevelopment: "false",
        emitGitIgnore: false,
        emitPrettierIgnore: false,
        emitReadme: false,
      },
    });
    await writeOutput({ directory: out, output, cleanDirectory: true, fs: fs.promises });
  } finally {
    await project.close();
  }
}

export async function prepareCatalogs(): Promise<void> {
  const sets: [CatalogSet, Sources][] = [
    ["min", minSources()],
    ["scenario", scenarioSources()],
    ["scale200", scaleSources(200)],
    ["scale5000", scaleSources(5000)],
  ];
  for (const [set, sources] of sets) {
    writePlainCatalogs(set, sources);
    writeNamespaceCatalogs(set, sources);
    writeFormatjsAst(set, sources);
    writeLingui(set, sources);
    await writeParaglide(set, sources, "node");
    await writeParaglide(set, sources, "browser");
  }
}
