import path from "node:path";
import { parseICU } from "@typedintl/core/syntax/icu";
import { isArr, isObj } from "@typedintl/shared";
import { compareCodeUnits } from "../compare.js";
import { normalizePosixPath } from "../project/source-provider.js";
import { RESERVED_WORDS } from "../reserved-words.js";
import type { SourceProvider } from "../types.js";
import { type CompiledCatalogPattern, namespaceLanguageFile } from "./namespace-catalogs.js";

export { namespaceCatalogs } from "./namespace-catalogs.js";

/** Catalog format to migrate from. */
export type MigrateSource = "i18next" | "next-intl" | "json";
/** Output format: ICU JSON catalogs, or typed `.ts` catalog modules. */
export type MigrateTarget = "icu" | "ts";

/**
 * Catalog layout below the input root. `locale-first`: `{locale}/{ns}.json` or `{locale}.json`.
 * `namespace-first`: `{ns path}/{locale}.json`, the namespace being the folder path
 * (`pages/auth/en.json` → `pages.auth`). `auto` picks namespace-first per file when the file
 * name is a locale and the first folder is not: a configured locale (`locales`), else a language
 * CLDR knows, so a short namespace folder (`ui/en.json`, `faq/en.json`) is not taken for one.
 */
export type MigrateLayout = "auto" | "locale-first" | "namespace-first";

/** Options for {@link migrateCatalogs}. */
export interface MigrateOptions {
  /** Source catalog format. */
  readonly from: MigrateSource;
  /** Output format; defaults to `"ts"` for `json` sources and `"icu"` otherwise. */
  readonly to?: MigrateTarget | undefined;
  /** Locale whose catalog types the others in `.ts` output. @default "en" */
  readonly defaultLocale?: string | undefined;
  /** Globs of JSON catalogs to migrate. @default ["locales/**\/*.json"] */
  readonly inputPatterns?: readonly string[] | undefined;
  /**
   * Directory for outputs, keeping each input's path relative to its input root (the static part of
   * its glob: `locales/en/common.json` → `<outDir>/en/common.json`). When omitted, outputs are
   * written next to each input; `--to icu` then rewrites the input files in place.
   */
  readonly outDir?: string | undefined;
  /** Compute outputs without writing them. */
  readonly dryRun?: boolean | undefined;
  /** Catalog layout below the input root. @default "auto" */
  readonly layout?: MigrateLayout | undefined;
  /**
   * The project's locales, which `layout: "auto"` uses to tell a locale folder or file name from a
   * namespace. Without them, a name counts as a locale when CLDR knows its language.
   */
  readonly locales?: readonly string[] | undefined;
  /**
   * The project's `catalogs` patterns, when its namespaces are modules (see
   * {@link namespaceCatalogs}): `.ts` output then takes the form of its siblings, each catalog a
   * language file of the namespace its path names, and no barrel is written (nothing would import
   * it).
   */
  readonly namespaces?: readonly CompiledCatalogPattern[] | undefined;
}

/** One migrated catalog. */
export interface MigratedFile {
  /** Input catalog path. */
  readonly sourcePath: string;
  /** Output path (written unless `dryRun`). */
  readonly targetPath: string;
  /** Locale inferred from the path (`locales/en.json`, `locales/en/common.json` → `en`). */
  readonly locale: string;
  /** Output file contents. */
  readonly content: string;
}

/** Result of {@link migrateCatalogs}. */
export interface MigrateResult {
  /** Every migrated catalog, in input order. */
  readonly files: readonly MigratedFile[];
  /** Conversions to review, e.g. renamed placeholders (`{{user.name}}` → `{user_name}`). */
  readonly warnings: readonly string[];
}

const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"] as const;
const ORDINAL_SUFFIX_RE = /^(.+)_ordinal_(zero|one|two|few|many|other)$/u;
const PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/u;
/** i18next context values converted to `{context, select, …}` when the base key exists. */
const CONTEXT_SUFFIX_RE = /^(.+)_(male|female)$/u;
// `{{name}}`, `{{- name}}` (unescaped), `{{user.name}}`, `{{value, number}}`.
// No two quantifiers can match the same characters (a linear scan): the format is trimmed in code.
const I18NEXT_INTERPOLATION_RE = /\{\{\s*(?:-\s*)?([^\s,{}]+)\s*(?:,([^{}]*))?\}\}/gu;
/** `$t(key)`; the argument stops at the next `$`, so `$t($t($t(…` is scanned in linear time. */
const I18NEXT_NESTING_RE = /\$t\(([^)$]*)\)/u;
const NON_ICU_ARG_RE = /[^a-zA-Z0-9_]/gu;
/**
 * Runs of ICU syntax characters and apostrophes in literal text; `#` only matters inside plural
 * branches.
 */
const ICU_SYNTAX_RUN_RE = /[{}']+/gu;
const ICU_PLURAL_SYNTAX_RUN_RE = /[{}#']+/gu;
const APOSTROPHES_RE = /^'+$/u;
/** i18next formats with an ICU equivalent; others (`currency(EUR)`, `relativetime`, …) are dropped. */
const I18NEXT_TO_ICU_FORMAT: Readonly<Record<string, string>> = {
  number: "number",
  date: "date",
  datetime: "date",
  time: "time",
};
const NON_IDENT_RE = /[^a-zA-Z0-9_$]/gu;
const IDENT_START_RE = /^[a-zA-Z_$]/u;
const JSON_EXT_RE = /\.json$/iu;
const TS_EXT_RE = /\.ts$/u;
const GLOB_META_RE = /[*?[{]/u;
/** BCP 47-ish language tag (`en`, `pt-BR`, `zh_Hant`), to tell `locales/en.json` from `en/common.json`. */
const LOCALE_TAG_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/iu;

/** Collects conversions worth reviewing; each distinct note is reported once. */
type MigrateNotes = Set<string>;

/**
 * Escape literal text for ICU in one pass over maximal runs: apostrophes alone double; a run with
 * `{`/`}` (or `#` in plural branches) is quoted whole, its apostrophes doubled inside the quotes
 * (`{'}` gives `'{''}'`).
 */
function escapeIcuText(text: string, inPlural: boolean): string {
  return text.replaceAll(inPlural ? ICU_PLURAL_SYNTAX_RUN_RE : ICU_SYNTAX_RUN_RE, (run) => {
    const doubled = run.replaceAll("'", "''");
    return APOSTROPHES_RE.test(run) ? doubled : `'${doubled}'`;
  });
}

function convertPlaceholder(
  rawName: string,
  rawFormat: string | undefined,
  notes: MigrateNotes | undefined,
): string {
  // ICU argument names cannot contain `.` or `-`: `{{user.name}}` becomes `{user_name}`.
  const name = rawName.replaceAll(NON_ICU_ARG_RE, "_");
  if (name !== rawName) {
    notes?.add(
      `placeholder "${rawName}" renamed to "${name}" (ICU argument names allow only letters, digits and "_"); pass { ${name}: … } at call sites.`,
    );
  }
  const format = rawFormat?.trim();
  if (format === undefined || format.length === 0) return `{${name}}`;
  // Own keys only: `{{v, constructor}}` must not read `Object.prototype.constructor`.
  const icuFormat = Object.hasOwn(I18NEXT_TO_ICU_FORMAT, format)
    ? I18NEXT_TO_ICU_FORMAT[format]
    : undefined;
  if (icuFormat !== undefined) return `{${name}, ${icuFormat}}`;
  notes?.add(
    `format "${format}" on "${rawName}" has no ICU equivalent and was dropped; use an ICU number/date skeleton instead.`,
  );
  return `{${name}}`;
}

interface ConvertContext {
  readonly notes?: MigrateNotes | undefined;
  /** Key path, for notes. */
  readonly key: string;
  /** Locale of the catalog, when known (plural categories). */
  readonly locale?: string | undefined;
  /** Inside a plural branch, where `#` is syntax. */
  readonly inPlural?: boolean | undefined;
}

/** Convert one i18next string: `{{var}}` → `{var}`, literal ICU syntax escaped. */
function convertI18nextMessage(value: string, ctx: ConvertContext): string {
  const nesting = I18NEXT_NESTING_RE.exec(value);
  if (nesting !== null) {
    ctx.notes?.add(
      `"${ctx.key}": i18next nesting "${nesting[0]}" is not supported and was kept as literal text; inline the referenced message or pass it as an argument.`,
    );
  }
  let out = "";
  let last = 0;
  for (const match of value.matchAll(I18NEXT_INTERPOLATION_RE)) {
    out += escapeIcuText(value.slice(last, match.index), ctx.inPlural === true);
    out += convertPlaceholder(match[1] ?? "", match[2]?.trim(), ctx.notes);
    last = match.index + match[0].length;
  }
  return out + escapeIcuText(value.slice(last), ctx.inPlural === true);
}

function cloneJsonRecord(catalog: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(catalog)) {
    if (isArr(v)) {
      copy[k] = v.map((item) => (isObj(item) ? cloneJsonRecord(item) : item));
    } else if (isObj(v)) {
      copy[k] = cloneJsonRecord(v);
    } else {
      copy[k] = v;
    }
  }
  return copy;
}

/** A group of i18next keys that becomes one ICU message. */
interface Group {
  readonly kind: "plural" | "selectordinal" | "context";
  readonly base: string;
  /** Plural category or context value → converted branch. */
  readonly branches: Map<string, string>;
  /** Plural category or context value → the i18next key and value it came from. */
  readonly sources: Map<string, { readonly key: string; readonly value: string }>;
}

type Slot = { readonly key: string; readonly value: unknown } | { readonly group: Group };

const joinKey = (prefix: string, key: string): string =>
  prefix.length > 0 ? `${prefix}.${key}` : key;

/** Base keys that take i18next `_male`/`_female` context variants (the base becomes `other`). */
function contextBases(catalog: Record<string, unknown>): Set<string> {
  const bases = new Set<string>();
  for (const [key, value] of Object.entries(catalog)) {
    const base = CONTEXT_SUFFIX_RE.exec(key)?.[1];
    if (typeof value === "string" && base !== undefined && typeof catalog[base] === "string") {
      bases.add(base);
    }
  }
  return bases;
}

interface GroupMatch {
  readonly id: string;
  readonly kind: Group["kind"];
  readonly base: string;
  readonly branch: string;
}

function matchGroup(key: string, bases: ReadonlySet<string>): GroupMatch | undefined {
  const ordinal = ORDINAL_SUFFIX_RE.exec(key);
  if (ordinal?.[1] !== undefined && ordinal[2] !== undefined) {
    return { id: `o:${ordinal[1]}`, kind: "selectordinal", base: ordinal[1], branch: ordinal[2] };
  }
  const plural = PLURAL_SUFFIX_RE.exec(key);
  if (plural?.[1] !== undefined && plural[2] !== undefined) {
    return { id: `p:${plural[1]}`, kind: "plural", base: plural[1], branch: plural[2] };
  }
  const context = CONTEXT_SUFFIX_RE.exec(key);
  if (context?.[1] !== undefined && context[2] !== undefined && bases.has(context[1])) {
    return { id: `c:${context[1]}`, kind: "context", base: context[1], branch: context[2] };
  }
  if (bases.has(key)) return { id: `c:${key}`, kind: "context", base: key, branch: "other" };
  return undefined;
}

/** Group i18next plural, ordinal and context keys; everything else stays a plain slot. */
function collectSlots(
  catalog: Record<string, unknown>,
  prefix: string,
  notes: MigrateNotes | undefined,
): Slot[] {
  const bases = contextBases(catalog);
  const groups = new Map<string, Group>();
  const slots: Slot[] = [];
  for (const [key, value] of Object.entries(catalog)) {
    const match = typeof value === "string" ? matchGroup(key, bases) : undefined;
    if (match === undefined || typeof value !== "string") {
      if (CONTEXT_SUFFIX_RE.test(key) && typeof value === "string") {
        notes?.add(
          `"${joinKey(prefix, key)}" looks like an i18next context variant, but "${CONTEXT_SUFFIX_RE.exec(key)?.[1] ?? ""}" does not exist; it was kept as a separate key. Add the base message to convert it to {context, select, …}.`,
        );
      }
      slots.push({ key, value });
      continue;
    }
    let group = groups.get(match.id);
    if (group === undefined) {
      group = { kind: match.kind, base: match.base, branches: new Map(), sources: new Map() };
      groups.set(match.id, group);
      slots.push({ group });
      if (match.kind !== "context" && CONTEXT_SUFFIX_RE.test(match.base)) {
        notes?.add(
          `"${joinKey(prefix, match.base)}" combines an i18next context and plural forms; it was converted as a separate plural message. Merge it into {context, select, …} by hand.`,
        );
      }
    }
    const inPlural = match.kind !== "context";
    group.sources.set(match.branch, { key, value });
    group.branches.set(
      match.branch,
      convertI18nextMessage(value, { notes, key: joinKey(prefix, key), inPlural }),
    );
  }
  return slots.flatMap((slot) => keepNonPlural(slot, prefix, notes));
}

/**
 * Plural suffixes are evidence of a plural only as a set: i18next always writes `_other` next to
 * the other forms. A lone form (`label_other`), or forms without `_other` (`step_one`,
 * `step_two`: ordinary keys that happen to end in a category), stay keys of their own instead of
 * vanishing into `{count, plural, …}` under the base.
 */
function keepNonPlural(slot: Slot, prefix: string, notes: MigrateNotes | undefined): Slot[] {
  if (!("group" in slot) || slot.group.kind === "context") return [slot];
  const { sources } = slot.group;
  if (sources.size > 1 && sources.has("other")) return [slot];
  const keys = [...sources.values()].map((source) => `"${joinKey(prefix, source.key)}"`);
  notes?.add(
    sources.has("other")
      ? `${keys.join(", ")} is the only plural form of "${joinKey(prefix, slot.group.base)}"; it was kept as a separate key. Add the other forms to convert it to {count, plural, …}.`
      : `${keys.join(", ")} end in plural categories but "${joinKey(prefix, slot.group.base)}" has no "_other" form, so they were kept as separate keys. Add the "_other" form to convert them to {count, plural, …}.`,
  );
  return [...sources.values()].map((source) => ({ key: source.key, value: source.value }));
}

/** Whether CLDR gives `locale` a real `zero` category (`lv`, `ar`, `cy`), for `kind`. */
function hasZeroCategory(locale: string | undefined, kind: "plural" | "selectordinal"): boolean {
  if (locale === undefined) return false;
  try {
    const type = kind === "plural" ? "cardinal" : "ordinal";
    return new Intl.PluralRules(locale, { type })
      .resolvedOptions()
      .pluralCategories.includes("zero");
  } catch {
    return false;
  }
}

/** A group as one ICU message; a plural group always has its `other` form (see `keepNonPlural`). */
function buildGroupMessage(group: Group, locale: string | undefined): string {
  const { branches } = group;
  if (group.kind === "context") {
    const parts = [...branches.keys()]
      .filter((value) => value !== "other")
      .toSorted()
      .map((value) => `${value} {${branches.get(value) ?? ""}}`);
    return `{context, select, ${parts.join(" ")} other {${branches.get("other") ?? ""}}}`;
  }
  // i18next's `_zero` is the count 0, except where CLDR has a `zero` category of its own (`lv`:
  // 0, 10-20, 30, …): there it is that category.
  const zero = hasZeroCategory(locale, group.kind) ? "zero" : "=0";
  const parts: string[] = [];
  for (const category of PLURAL_CATEGORIES) {
    const branch = branches.get(category);
    if (branch === undefined) continue;
    parts.push(`${category === "zero" ? zero : category} {${branch}}`);
  }
  // i18next always selects plural forms by the `count` option.
  return `{count, ${group.kind}, ${parts.join(" ")}}`;
}

function migrateValue(value: unknown, from: MigrateSource, ctx: ConvertContext): unknown {
  if (typeof value === "string") {
    return from === "i18next" ? convertI18nextMessage(value, ctx) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown, index) =>
      Array.isArray(item)
        ? item
        : migrateValue(item, from, { ...ctx, key: joinKey(ctx.key, String(index)) }),
    );
  }
  if (isObj(value)) return migrateObject(value, from, ctx);
  return value;
}

/**
 * The output key of a group: its base, unless that is taken (then `<base>_plural`,
 * `<base>_ordinal` or `<base>_context`, numbered `_2`, `_3`, … while those are taken too), so a
 * group never replaces an existing key.
 */
function groupKey(group: Group, taken: ReadonlySet<string>): string {
  if (!taken.has(group.base)) return group.base;
  const named = `${group.base}_${group.kind === "selectordinal" ? "ordinal" : group.kind}`;
  let key = named;
  for (let index = 2; taken.has(key); index++) key = `${named}_${index}`;
  return key;
}

function migrateObject(
  catalog: Record<string, unknown>,
  from: MigrateSource,
  ctx: ConvertContext,
): Record<string, unknown> {
  const { notes, key: prefix, locale } = ctx;
  const result: Record<string, unknown> = {};
  const slots =
    from === "i18next"
      ? collectSlots(catalog, prefix, notes)
      : Object.entries(catalog).map(([key, value]) => ({ key, value }));
  // Plain keys first, so a group never silently replaces a plain message with the same key.
  const taken = new Set(slots.flatMap((slot) => ("key" in slot ? [slot.key] : [])));
  for (const slot of slots) {
    if ("key" in slot) {
      result[slot.key] = migrateValue(slot.value, from, {
        notes,
        key: joinKey(prefix, slot.key),
        locale,
      });
      continue;
    }
    const key = groupKey(slot.group, taken);
    if (key !== slot.group.base) {
      notes?.add(
        `"${joinKey(prefix, slot.group.base)}" already exists; the ${slot.group.kind} forms were written to "${joinKey(prefix, key)}".`,
      );
    }
    taken.add(key);
    result[key] = buildGroupMessage(slot.group, locale);
  }
  return result;
}

/** Report every string in `node` the ICU parser rejects. */
function validateIcu(node: unknown, key: string, notes: MigrateNotes): void {
  if (typeof node === "string") {
    try {
      parseICU(node);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      notes.add(`"${key}" is not valid ICU after conversion (${reason}); fix it by hand.`);
    }
  } else if (isArr(node)) {
    for (const [index, item] of node.entries())
      validateIcu(item, joinKey(key, String(index)), notes);
  } else if (isObj(node)) {
    for (const [k, v] of Object.entries(node)) validateIcu(v, joinKey(key, k), notes);
  }
}

/**
 * Migrate a parsed catalog object from `i18next`, `next-intl`, or `json` to `typedintl` ICU
 * structure.
 *
 * i18next: `{{var}}` → `{var}`; `key_one`/`key_other` → `{count, plural, …}` under `key` (i18next
 * always selects by `count`); `key_ordinal_one`/… → `{count, selectordinal, …}`; `key_male`/
 * `key_female` next to `key` → `{context, select, male {…} female {…} other {…}}`; literal `'`,
 * `{`, `}` (and `#` in plural branches) are escaped. `i18next` and `next-intl` results are
 * validated with the ICU parser; failures, `$t(…)` nesting and other lossy conversions are noted.
 *
 * @param catalog - Parsed source catalog.
 * @param from - Source format.
 * @param notes - Receives conversions to review (renamed placeholders, dropped formats, ICU errors).
 * @param locale - The catalog's locale, when known: i18next `_zero` becomes the CLDR `zero`
 *   category where the locale has one, and `=0` elsewhere.
 * @returns The migrated catalog.
 */
export function migrateCatalogObject(
  catalog: Record<string, unknown>,
  from: MigrateSource,
  notes?: Set<string>,
  locale?: string,
): Record<string, unknown> {
  if (from === "json") return cloneJsonRecord(catalog);
  const migrated = migrateObject(catalog, from, { notes, key: "", locale });
  if (notes !== undefined) validateIcu(migrated, "", notes);
  return migrated;
}

function toSafeIdentifier(locale: string): string {
  const cleaned = locale.replaceAll(NON_IDENT_RE, "_");
  return IDENT_START_RE.test(cleaned) ? cleaned : `_${cleaned}`;
}

/** {@link toSafeIdentifier}, then `_` after a reserved word (`default` gives `default_`). */
function toBindingName(name: string): string {
  const ident = toSafeIdentifier(name);
  return RESERVED_WORDS.has(ident) ? `${ident}_` : ident;
}

/** Serialize a catalog object as a zero-codegen `.ts` module using `as const` / `LocaleShape`. */
export function formatTsCatalog(
  locale: string,
  data: Record<string, unknown>,
  defaultLocale = "en",
  defaultLocaleImportPath = `./${toSafeIdentifier(defaultLocale)}.js`,
): string {
  const ident = toBindingName(locale);
  const defaultIdent = toBindingName(defaultLocale);
  const body = JSON.stringify(data, null, 2);

  if (locale === defaultLocale) {
    return `export const ${ident} = ${body} as const;\n\nexport default ${ident};\n`;
  }

  return [
    `import type { LocaleShape } from "@typedintl/core";`,
    `import type ${defaultIdent} from ${JSON.stringify(defaultLocaleImportPath)};`,
    "",
    `export const ${ident} = ${body} as const satisfies LocaleShape<typeof ${defaultIdent}>;`,
    "",
    `export default ${ident};`,
    "",
  ].join("\n");
}

/** The static directory of a glob (`locales/**\/*.json` → `locales/`), `""` for the root. */
function globRoot(pattern: string): string {
  const norm = normalizePosixPath(pattern);
  const meta = norm.search(GLOB_META_RE);
  const literal = meta === -1 ? norm : norm.slice(0, meta);
  return literal.slice(0, literal.lastIndexOf("/") + 1);
}

/** A catalog path split at its input root: `locales/` + `en/common.json`. */
interface CatalogPath {
  readonly root: string;
  readonly rel: string;
  /** `{ns path}/{locale}.json`: the locale is the file name, the folders the namespace. */
  readonly namespaceFirst?: boolean | undefined;
}

const fileStem = (rel: string): string => path.posix.basename(rel, path.posix.extname(rel));

const normalizeTag = (tag: string): string => tag.replaceAll("_", "-").toLowerCase();

/**
 * Whether `name` is a locale: one of `locales` when given, else a tag whose language CLDR knows by
 * that very code (`ui`, `faq` or `nav`, Navajo's alias, are not).
 */
function isLocaleName(name: string, locales: readonly string[] | undefined): boolean {
  if (locales !== undefined && locales.length > 0) {
    return locales.some((locale) => normalizeTag(locale) === normalizeTag(name));
  }
  if (!LOCALE_TAG_RE.test(name)) return false;
  try {
    const [canonical] = Intl.getCanonicalLocales(name.replaceAll("_", "-"));
    const language = name.split(/[-_]/u)[0]?.toLowerCase();
    if (canonical === undefined || canonical.split("-")[0] !== language) return false;
    return (
      new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(canonical) !==
      undefined
    );
  } catch {
    return false;
  }
}

function isNamespaceFirst(
  rel: string,
  layout: MigrateLayout,
  locales: readonly string[] | undefined,
): boolean {
  if (layout !== "auto") return layout === "namespace-first" && rel.includes("/");
  const [first] = rel.split("/");
  return (
    rel.includes("/") && isLocaleName(fileStem(rel), locales) && !isLocaleName(first ?? "", locales)
  );
}

function splitAtRoot(
  filePath: string,
  roots: readonly string[],
  layout: MigrateLayout,
  locales: readonly string[] | undefined,
): CatalogPath {
  const norm = normalizePosixPath(filePath);
  const root = roots
    .filter((candidate) => norm.startsWith(candidate))
    .reduce((longest, candidate) => (candidate.length > longest.length ? candidate : longest), "");
  const rel = norm.slice(root.length);
  return { root, rel, namespaceFirst: isNamespaceFirst(rel, layout, locales) };
}

/**
 * The locale of a catalog: the first directory under the input root (`en/common.json`, i18next's
 * `{lng}/{ns}.json`), else the file name (`en.json`); a single file whose name is not a locale tag
 * (`en/common.json` passed as `--in`) takes its directory's name.
 */
function inferLocale({ root, rel, namespaceFirst }: CatalogPath): string {
  if (namespaceFirst === true) return fileStem(rel);
  const segments = rel.split("/");
  if (segments.length > 1 && segments[0] !== undefined) return segments[0];
  const name = path.posix.basename(rel, path.posix.extname(rel));
  const dirName = path.posix.basename(root);
  if ((name === "index" || !LOCALE_TAG_RE.test(name)) && LOCALE_TAG_RE.test(dirName))
    return dirName;
  return name;
}

/** `rel` with the locale segment (or file name) replaced by `locale`. */
function counterpartRel({ rel, namespaceFirst }: CatalogPath, locale: string): string {
  if (namespaceFirst === true) {
    return path.posix.join(path.posix.dirname(rel), `${locale}${path.posix.extname(rel)}`);
  }
  const segments = rel.split("/");
  if (segments.length > 1) return [locale, ...segments.slice(1)].join("/");
  return `${locale}${path.posix.extname(rel)}`;
}

function outputPath(file: CatalogPath, outDir: string | undefined, ext: string): string {
  const rel = file.rel.replace(JSON_EXT_RE, ext);
  return outDir !== undefined && outDir.length > 0
    ? path.posix.join(normalizePosixPath(outDir), rel)
    : `${file.root}${rel}`;
}

function relativeImport(fromFile: string, toFile: string): string {
  const rel = path.posix.relative(path.posix.dirname(fromFile), toFile).replace(TS_EXT_RE, ".js");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

function assertNoCollisions(files: readonly MigratedFile[]): void {
  const byTarget = new Map<string, string[]>();
  for (const file of files) {
    byTarget.set(file.targetPath, [...(byTarget.get(file.targetPath) ?? []), file.sourcePath]);
  }
  const collisions = [...byTarget].filter(([, sourcesOf]) => sourcesOf.length > 1);
  if (collisions.length > 0) {
    const lines = collisions.map(([target, sourcesOf]) => `  ${target} <- ${sourcesOf.join(", ")}`);
    throw new Error(
      `Several catalogs would be written to the same file; nothing was written:\n${lines.join("\n")}`,
    );
  }
}

interface PlannedFile {
  readonly file: CatalogPath;
  readonly sourcePath: string;
  readonly migrated: Record<string, unknown>;
}

function renderTs(
  planned: PlannedFile,
  ctx: {
    readonly defaultLocale: string;
    readonly inputs: ReadonlySet<string>;
    readonly outDir: string | undefined;
    readonly warnings: string[];
  },
): MigratedFile {
  const locale = inferLocale(planned.file);
  const targetPath = outputPath(planned.file, ctx.outDir, ".ts");
  const nested = planned.file.rel.includes("/");
  let importPath: string | undefined;
  if (locale !== ctx.defaultLocale && (nested || LOCALE_TAG_RE.test(locale))) {
    const counterpart = {
      root: planned.file.root,
      rel: counterpartRel(planned.file, ctx.defaultLocale),
    };
    if (!ctx.inputs.has(`${counterpart.root}${counterpart.rel}`)) {
      ctx.warnings.push(
        `${planned.sourcePath}: ${counterpart.root}${counterpart.rel} (${ctx.defaultLocale}) is not migrated with it; its LocaleShape import resolves only once that catalog is migrated too.`,
      );
    }
    importPath = relativeImport(targetPath, outputPath(counterpart, ctx.outDir, ".ts"));
  }
  return {
    sourcePath: planned.sourcePath,
    targetPath,
    locale,
    content: formatTsCatalog(locale, planned.migrated, ctx.defaultLocale, importPath),
  };
}

/** A JS identifier for a namespace path, unique within `taken`. */
function namespaceIdent(namespace: readonly string[], taken: Set<string>): string {
  const base = toBindingName(
    namespace
      .map((segment) => segment.replaceAll(NON_IDENT_RE, ""))
      .filter((segment) => segment.length > 0)
      .map((segment, index) =>
        index === 0 ? segment : `${segment.charAt(0).toUpperCase()}${segment.slice(1)}`,
      )
      .join("") || "catalog",
  );
  let ident = base;
  for (let suffix = 2; taken.has(ident); suffix++) ident = `${base}${suffix}`;
  taken.add(ident);
  return ident;
}

interface BarrelNode {
  ident?: string;
  /** The module's catalog, to find which of its objects a child namespace extends. */
  data?: Record<string, unknown>;
  readonly children: Map<string, BarrelNode>;
}

/** An object some module already holds at a node's path, spread before the node's own keys. */
interface BarrelSource {
  readonly expression: string;
  readonly data: Record<string, unknown>;
}

const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const memberAccess = (expression: string, key: string): string =>
  IDENTIFIER_RE.test(key) ? `${expression}.${key}` : `${expression}[${JSON.stringify(key)}]`;

/**
 * One barrel object. A module whose catalog has a key that a child namespace also nests under
 * (`pages/item/en.json` with `components.Card`, beside `pages/item/components/Price/en.json`)
 * keeps its own keys there: the child's object spreads the module's object at that key first.
 */
function renderBarrelNode(
  node: BarrelNode,
  indent: string,
  inherited: readonly BarrelSource[] = [],
): string {
  const inner = `${indent}  `;
  const sources =
    node.ident === undefined || node.data === undefined
      ? inherited
      : [...inherited, { expression: node.ident, data: node.data }];
  const parts = [
    ...sources.map((source) => `${inner}...${source.expression},`),
    ...[...node.children].map(([key, child]) => {
      const childSources = sources.flatMap((source) => {
        const value = source.data[key];
        return isPlainRecord(value)
          ? [{ expression: memberAccess(source.expression, key), data: value }]
          : [];
      });
      return `${inner}${JSON.stringify(key)}: ${renderBarrelNode(child, inner, childSources)},`;
    }),
  ];
  return `{\n${parts.join("\n")}\n${indent}}`;
}

/**
 * For namespace-first `.ts` output, one barrel per input root (`<root>/index.ts`) that nests the
 * default locale's modules by namespace path: the typed catalog to pass as `messages`. The
 * runtime glob and the CLI skip `index` barrels.
 */
/** `JSON.parse`, with the file named in the error. */
function parseJsonFile(text: string, file: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`${file} is not valid JSON: ${reason}`, { cause: error });
  }
}

function renderBarrels(
  planned: readonly PlannedFile[],
  defaultLocale: string,
  outDir: string | undefined,
): MigratedFile[] {
  const byRoot = new Map<string, PlannedFile[]>();
  for (const entry of planned) {
    if (entry.file.namespaceFirst !== true || inferLocale(entry.file) !== defaultLocale) continue;
    byRoot.set(entry.file.root, [...(byRoot.get(entry.file.root) ?? []), entry]);
  }
  return [...byRoot].map(([root, entries]) => {
    const targetPath = outputPath({ root, rel: "index.json" }, outDir, ".ts");
    const taken = new Set<string>();
    const tree: BarrelNode = { children: new Map() };
    const imports: string[] = [];
    for (const entry of entries.toSorted((left, right) =>
      compareCodeUnits(left.file.rel, right.file.rel),
    )) {
      const namespace = path.posix.dirname(entry.file.rel).split("/");
      const ident = namespaceIdent(namespace, taken);
      const from = relativeImport(targetPath, outputPath(entry.file, outDir, ".ts"));
      imports.push(`import ${ident} from ${JSON.stringify(from)};`);
      let node = tree;
      for (const segment of namespace) {
        let child = node.children.get(segment);
        if (child === undefined) {
          child = { children: new Map() };
          node.children.set(segment, child);
        }
        node = child;
      }
      node.ident = ident;
      node.data = entry.migrated;
    }
    const content = [
      ...imports,
      "",
      `export const messages = ${renderBarrelNode(tree, "")} as const;`,
      "",
      "export default messages;",
      "",
    ].join("\n");
    return { sourcePath: `${root}*`, targetPath, locale: defaultLocale, content };
  });
}

/**
 * The language file of a namespace a catalog becomes in a project of namespace modules (see
 * {@link namespaceLanguageFile}); `undefined` when the config's patterns name no namespace at its
 * path.
 */
function renderLanguageFile(
  planned: PlannedFile,
  ctx: {
    readonly defaultLocale: string;
    readonly outDir: string | undefined;
    readonly patterns: readonly CompiledCatalogPattern[];
    readonly locales: readonly string[] | undefined;
  },
): MigratedFile | undefined {
  const targetPath = outputPath(planned.file, ctx.outDir, ".ts");
  const file = namespaceLanguageFile(targetPath, planned.migrated, ctx);
  return file === undefined ? undefined : { sourcePath: planned.sourcePath, targetPath, ...file };
}

/**
 * Migrate i18next, next-intl or plain JSON catalogs to typedintl ICU JSON or typed `.ts` modules.
 *
 * Output paths keep each input's path below its input root, so i18next's `{lng}/{ns}.json` layout
 * survives `outDir`; the locale of `.ts` output comes from that `{lng}` directory (or the file name
 * for `{lng}.json`). Two inputs mapping to one output throw before anything is written.
 *
 * @param options - Source/target formats, input globs, output directory and `dryRun`.
 * @param sources - Provider catalogs are read from and written to.
 * @returns The migrated files (also written unless `dryRun`).
 * @throws When two catalogs would be written to the same output file, or an input is not valid JSON
 *   (the message names the file).
 * @example
 * ```ts
 * const { files } = await migrateCatalogs(
 *   { from: "i18next", to: "icu", outDir: "locales-icu", dryRun: true },
 *   createDiskSourceProvider(),
 * );
 * ```
 */
export async function migrateCatalogs(
  options: MigrateOptions,
  sources: SourceProvider,
): Promise<MigrateResult> {
  const defaultLocale = options.defaultLocale ?? "en";
  const targetFormat: MigrateTarget = options.to ?? (options.from === "json" ? "ts" : "icu");
  const patterns = options.inputPatterns ?? ["locales/**/*.json"];
  const layout = options.layout ?? "auto";
  const roots = patterns.map((pattern) => globRoot(pattern));
  const inputFiles = await sources.listFiles(patterns, ["**/node_modules/**", "**/dist/**"]);
  const jsonFiles = inputFiles.filter((filePath) => JSON_EXT_RE.test(filePath));
  const rawContents = await Promise.all(jsonFiles.map((filePath) => sources.readFile(filePath)));

  const warnings: string[] = [];
  const planned: PlannedFile[] = [];
  for (const [i, sourcePath] of jsonFiles.entries()) {
    const parsed = parseJsonFile(rawContents[i] ?? "{}", sourcePath);
    if (!isObj(parsed)) continue;
    const notes: MigrateNotes = new Set();
    const file = splitAtRoot(sourcePath, roots, layout, options.locales);
    const migrated = migrateCatalogObject(parsed, options.from, notes, inferLocale(file));
    for (const note of notes) warnings.push(`${sourcePath}: ${note}`);
    planned.push({ file, sourcePath, migrated });
  }

  const inputs = new Set(planned.map((entry) => `${entry.file.root}${entry.file.rel}`));
  const namespaces = targetFormat === "ts" ? options.namespaces : undefined;
  const files: MigratedFile[] = planned.map((entry): MigratedFile => {
    if (targetFormat !== "ts") {
      return {
        sourcePath: entry.sourcePath,
        targetPath: outputPath(entry.file, options.outDir, ".json"),
        locale: inferLocale(entry.file),
        content: `${JSON.stringify(entry.migrated, null, 2)}\n`,
      };
    }
    if (namespaces !== undefined) {
      const ctx = {
        defaultLocale,
        outDir: options.outDir,
        patterns: namespaces,
        locales: options.locales,
      };
      const file = renderLanguageFile(entry, ctx);
      if (file !== undefined) return file;
      warnings.push(
        `${entry.sourcePath}: the config's catalogs pattern names no namespace at ${outputPath(entry.file, options.outDir, ".ts")}: written as plain words, not as a language file of a namespace.`,
      );
    }
    return renderTs(entry, { defaultLocale, inputs, outDir: options.outDir, warnings });
  });
  // A project of namespace modules passes no `messages`: a barrel would be imported by nothing.
  if (targetFormat === "ts" && namespaces === undefined) {
    files.push(...renderBarrels(planned, defaultLocale, options.outDir));
  }
  assertNoCollisions(files);
  if (options.dryRun !== true) {
    await Promise.all(files.map((file) => sources.writeFile(file.targetPath, file.content)));
  }
  return { files, warnings };
}
