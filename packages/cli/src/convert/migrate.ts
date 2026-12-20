import path from "node:path";
import { parseICU } from "@typedintl/core/syntax/icu";
import { isArr, isObj } from "@typedintl/shared";
import { type CompiledCatalogPattern, matchCatalogEntry } from "../catalog/patterns.js";
import { localeSpecifier } from "../project/locale-imports.js";
import { writeAllFiles } from "../project/project-path.js";
import { isMissingFile, normalizePosixPath } from "../project/source-provider.js";
import type { SourceProvider } from "../types.js";
import { languageFile } from "./namespaces/catalogs.js";

/** Catalog format to migrate from. */
export type MigrateSource = "i18next" | "next-intl" | "json";
/** Output format: TypeScript namespace modules, or ICU JSON catalogs. */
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
  /** Output format. @default "ts" */
  readonly to?: MigrateTarget | undefined;
  /** The main language: its modules define the namespaces the others are checked against. @default "en" */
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
   * The config's `catalogs` patterns: a `.ts` output whose path one of them matches with a
   * `{namespace}` takes its locale and namespace from it. Other outputs take them from the layout.
   */
  readonly namespaces?: readonly CompiledCatalogPattern[] | undefined;
  /**
   * Overwrite `.ts` outputs that exist. Without it they are left as they are, with a warning: a
   * language file already there may hold edits. @default false
   */
  readonly force?: boolean | undefined;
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
  /**
   * The `catalogs` patterns the `.ts` outputs follow, when `namespaces` matched none of them: what
   * the config should name.
   */
  readonly patterns: readonly string[];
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
const JSON_EXT_RE = /\.json$/iu;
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

/**
 * `value` with every leaf a message: a number or a boolean becomes its text, `null` is left out of
 * an object and is `""` in a list (its place keeps the other items'), each with a note. Written as
 * they are, they would fail the type check of a language file.
 */
function wordsOf(
  value: Record<string, unknown>,
  key: string,
  notes: MigrateNotes | undefined,
): Record<string, unknown>;
function wordsOf(value: unknown, key: string, notes: MigrateNotes | undefined): unknown;
function wordsOf(value: unknown, key: string, notes: MigrateNotes | undefined): unknown {
  if (typeof value === "number" || typeof value === "boolean") {
    notes?.add(
      `"${key}" is a ${typeof value} (${String(value)}): it was written as the text "${String(value)}".`,
    );
    return String(value);
  }
  if (isArr(value)) {
    return value.map((item, at) => {
      const itemKey = joinKey(key, String(at));
      if (item !== null) return wordsOf(item, itemKey, notes);
      notes?.add(`"${itemKey}" is null: it was written as "".`);
      return "";
    });
  }
  if (!isObj(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value)) {
    const itemKey = joinKey(key, name);
    if (item === null) notes?.add(`"${itemKey}" is null: it was left out.`);
    else out[name] = wordsOf(item, itemKey, notes);
  }
  return out;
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

/** `<base>_<value>`: an i18next context variant when `<base>` is a message too. */
const OTHER_CONTEXT_RE = /^(.+)_([A-Za-z][A-Za-z0-9]*)$/u;
/** Suffixes that are no context value: plural categories and the forms converted on their own. */
const NO_CONTEXT: ReadonlySet<string> = new Set([
  ...PLURAL_CATEGORIES,
  "ordinal",
  "plural",
  "male",
  "female",
]);

/** The message `<base>` of a key `<base>_<value>` that may be a context variant, if any. */
function contextBase(key: string): string | undefined {
  const [, base, value] = OTHER_CONTEXT_RE.exec(key) ?? [];
  return base === undefined || value === undefined || NO_CONTEXT.has(value) ? undefined : base;
}

/**
 * Note a key that looks like an i18next context variant other than `_male`/`_female` (`greeting_formal`
 * and `greeting_casual` beside `greeting`): it is kept as a plain key, and only those two are
 * converted.
 */
function noteOtherContext(
  catalog: Record<string, unknown>,
  key: string,
  prefix: string,
  notes: MigrateNotes | undefined,
): void {
  const base = contextBase(key);
  if (base === undefined || typeof catalog[base] !== "string") return;
  // One suffixed sibling (`title_short` beside `title`) is most often its own message: only two or
  // more (`greeting_formal`, `greeting_casual`) read as context variants.
  const variants = Object.keys(catalog).filter((other) => contextBase(other) === base);
  if (variants.length < 2) return;
  notes?.add(
    `"${joinKey(prefix, key)}" may be an i18next context variant of "${joinKey(prefix, base)}"; only _male and _female are converted to {context, select, …}, so it was kept as a separate key. Merge it into a select by hand if it is one.`,
  );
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
      } else if (typeof value === "string") {
        noteOtherContext(catalog, key, prefix, notes);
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
  const words = wordsOf(catalog, "", notes);
  if (from === "json") return cloneJsonRecord(words);
  const migrated = migrateObject(words, from, { notes, key: "", locale });
  if (notes !== undefined) validateIcu(migrated, "", notes);
  return migrated;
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

function outputPath(file: CatalogPath, outDir: string | undefined, ext: string): string {
  const rel = file.rel.replace(JSON_EXT_RE, ext);
  return outDir !== undefined && outDir.length > 0
    ? path.posix.join(normalizePosixPath(outDir), rel)
    : `${file.root}${rel}`;
}

function assertNoCollisions(files: readonly MigratedFile[]): void {
  // Case-insensitive file systems (macOS, Windows) hold `HomePage.ts` and `homepage.ts` as one.
  const byTarget = new Map<string, { target: string; sources: string[] }>();
  for (const file of files) {
    const key = file.targetPath.toLowerCase();
    const entry = byTarget.get(key) ?? { target: file.targetPath, sources: [] };
    entry.sources.push(
      entry.target === file.targetPath
        ? file.sourcePath
        : `${file.sourcePath} (as ${file.targetPath})`,
    );
    byTarget.set(key, entry);
  }
  const collisions = [...byTarget.values()].filter((entry) => entry.sources.length > 1);
  if (collisions.length > 0) {
    const lines = collisions.map((entry) => `  ${entry.target} <- ${entry.sources.join(", ")}`);
    throw new Error(
      `Several catalogs would be written to the same file (file names that differ only in case are one file on macOS and Windows); nothing was written:\n${lines.join("\n")}`,
    );
  }
}

/** A namespace segment that is no file name on Windows, or no `#locales/…` specifier part. */
const BAD_SEGMENT_RE = /[\s\p{Cc}<>:"/\\|?*]|^$/u;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/iu;

/** Throws when `namespace` cannot name language files (`Home Page`, `a:b`, `con`). */
function assertNamespaceName(namespace: string, sourcePath: string): void {
  for (const segment of namespace.split(".")) {
    if (BAD_SEGMENT_RE.test(segment) || WINDOWS_RESERVED_RE.test(segment)) {
      throw new Error(
        `${sourcePath}: "${namespace}" cannot name a namespace: its files and its "#locales/…" import need a name without spaces or any of <>:"/\\|?*, that Windows allows (not con, prn, aux, nul, com1…, lpt1…). Rename it in the catalog, then migrate again.`,
      );
    }
  }
}

interface PlannedFile {
  readonly file: CatalogPath;
  readonly sourcePath: string;
  readonly migrated: Record<string, unknown>;
}

/** `JSON.parse`, with the file named in the error. */
function parseJsonFile(text: string, file: string): unknown {
  try {
    // A byte order mark some editors write is no part of the JSON.
    return JSON.parse(text.replace(/^\uFEFF/u, ""));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`${file} is not valid JSON: ${reason}`, { cause: error });
  }
}

/** A namespace's words in one language, and the file they are written to. */
interface LanguageTarget {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly locale: string;
  readonly namespace: string;
  readonly words: Record<string, unknown>;
  /** The `catalogs` pattern the file follows, when the config's patterns matched none. */
  readonly pattern?: string | undefined;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The namespace that holds a whole-locale file's top-level messages. */
const LOOSE_NAMESPACE = "common";
const NAMESPACE_KEY_RE = /^[^./\\]+$/u;

/**
 * A whole-locale file (`en.json`) as one namespace per top-level object (next-intl's
 * `useTranslations("HomePage")` names them so); top-level messages go to {@link LOOSE_NAMESPACE}.
 */
function splitWholeLocale(
  planned: PlannedFile,
  dir: string,
  locale: string,
  warnings: string[],
): LanguageTarget[] {
  const groups = new Map<string, Record<string, unknown>>();
  const loose: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(planned.migrated)) {
    if (!isPlainRecord(value)) loose[key] = value;
    else if (NAMESPACE_KEY_RE.test(key)) groups.set(key, value);
    else throw new Error(`${planned.sourcePath}: "${key}" cannot name a namespace file.`);
  }
  const looseKeys = Object.keys(loose);
  if (looseKeys.length > 0) {
    if (groups.has(LOOSE_NAMESPACE)) {
      throw new Error(
        `${planned.sourcePath}: ${looseKeys.join(", ")} are not below a namespace, and "${LOOSE_NAMESPACE}" is taken; move them below one.`,
      );
    }
    groups.set(LOOSE_NAMESPACE, loose);
    warnings.push(
      `${planned.sourcePath}: ${looseKeys.join(", ")} are not below a namespace: written to the namespace "${LOOSE_NAMESPACE}".`,
    );
  }
  return [...groups].map(([namespace, words]) => ({
    sourcePath: planned.sourcePath,
    targetPath: `${dir}${locale}/${namespace}.ts`,
    locale,
    namespace,
    words,
    pattern: `${dir}{locale}/{namespace}.ts`,
  }));
}

/**
 * The namespace language files a catalog becomes: where a config pattern names a namespace at
 * its output path, that one; else by the layout: the folders of a namespace-first file, the file
 * name below a locale folder, every top-level object of a whole-locale file.
 */
function languageTargets(
  planned: PlannedFile,
  ctx: {
    readonly outDir: string | undefined;
    readonly patterns: readonly CompiledCatalogPattern[] | undefined;
    readonly locales: readonly string[] | undefined;
    readonly warnings: string[];
  },
): LanguageTarget[] {
  const { file, sourcePath } = planned;
  const targetPath = outputPath(file, ctx.outDir, ".ts");
  const found =
    ctx.patterns === undefined
      ? undefined
      : matchCatalogEntry(targetPath, ctx.patterns, ctx.locales);
  if (found !== undefined && found.namespace.length > 0) {
    const { locale, namespace } = found;
    return [{ sourcePath, targetPath, locale, namespace, words: planned.migrated }];
  }
  const locale = inferLocale(file);
  if (!isLocaleName(locale, ctx.locales)) {
    throw new Error(
      `${sourcePath}: "${locale}" names no locale${ctx.locales === undefined ? "" : ` of the config (${ctx.locales.join(", ")})`}, so the file's language is unknown. Name the file or its folder after the locale (en.json, en/common.json), or pass it with --in from below a locale folder.`,
    );
  }
  const segments = file.rel.split("/");
  const words = planned.migrated;
  // The output's folder at the input root: `locales/` of `locales/en/common.ts`.
  const dir = targetPath.slice(0, targetPath.length - file.rel.replace(JSON_EXT_RE, ".ts").length);
  const at = (pattern: string, namespace: string): LanguageTarget => ({
    sourcePath,
    targetPath,
    locale,
    namespace,
    words,
    pattern: `${dir}${pattern}`,
  });
  if (file.namespaceFirst === true) {
    const namespace = segments.slice(0, -1).join(".");
    return [at("{namespace}/{locale}.ts", namespace)];
  }
  if (segments.length > 2) {
    throw new Error(
      `${sourcePath}: a locale-first catalogs pattern ({locale}/{namespace}) holds one namespace per locale folder, not ${segments.slice(1).join("/")}. Move it up, or pass --layout namespace-first for {namespace}/{locale}.json.`,
    );
  }
  if (segments.length === 2) return [at("{locale}/{namespace}.ts", fileStem(file.rel))];
  // `--in locales/en/common.json`: the locale is the folder, the file the namespace.
  if (fileStem(file.rel) !== locale) {
    return [
      {
        ...at("", fileStem(file.rel)),
        pattern: `${path.posix.dirname(dir)}/{locale}/{namespace}.ts`,
      },
    ];
  }
  return splitWholeLocale(planned, dir, locale, ctx.warnings);
}

/** The module of a language target: the main language defines the namespace. */
function renderLanguage(target: LanguageTarget, defaultLocale: string): MigratedFile {
  const { sourcePath, targetPath, locale, namespace, words } = target;
  const content = languageFile(words, {
    main: locale === defaultLocale,
    namespace,
    specifier: localeSpecifier(namespace),
  });
  return { sourcePath, targetPath, locale, content };
}

/** The `.ts` language files of the planned catalogs, and the catalogs patterns they follow. */
function languageFiles(
  planned: readonly PlannedFile[],
  options: MigrateOptions,
  warnings: string[],
): { files: MigratedFile[]; patterns: string[] } {
  const defaultLocale = options.defaultLocale ?? "en";
  const ctx = {
    outDir: options.outDir,
    patterns: options.namespaces,
    locales: options.locales,
    warnings,
  };
  const targets = planned.flatMap((entry) => languageTargets(entry, ctx));
  for (const target of targets) assertNamespaceName(target.namespace, target.sourcePath);
  missingMains(targets, defaultLocale, warnings);
  const patterns: string[] = [];
  for (const target of targets) {
    if (target.pattern !== undefined && !patterns.includes(target.pattern)) {
      patterns.push(target.pattern);
    }
  }
  return { files: targets.map((target) => renderLanguage(target, defaultLocale)), patterns };
}

/** `files` but those whose output exists, each left out with a warning. */
async function withoutExisting(
  files: readonly MigratedFile[],
  sources: SourceProvider,
  warnings: string[],
  inPlace: boolean,
): Promise<MigratedFile[]> {
  // Only a missing file is not there: one that cannot be read (no permission) is kept too. An ICU
  // JSON output that is its own input is rewritten only with --in-place: an `--out` directory that
  // is the input's own is an output that exists like any other.
  const exists = await Promise.all(
    files.map((file) =>
      inPlace && file.targetPath === file.sourcePath
        ? Promise.resolve(false)
        : sources.readFile(file.targetPath).then(
            () => true,
            (error: unknown) => !isMissingFile(error),
          ),
    ),
  );
  for (const [at, file] of files.entries()) {
    if (exists[at] !== true) continue;
    warnings.push(
      `${file.targetPath} exists: ${file.sourcePath}'s words for it were not written (pass --force to overwrite it).`,
    );
  }
  return files.filter((_, at) => exists[at] !== true);
}

/** Languages whose namespace has no main-language file among `targets`. */
function missingMains(
  targets: readonly LanguageTarget[],
  defaultLocale: string,
  warnings: string[],
): void {
  const defined = new Set(
    targets.filter((target) => target.locale === defaultLocale).map((target) => target.namespace),
  );
  for (const target of targets) {
    if (target.locale === defaultLocale || defined.has(target.namespace)) continue;
    warnings.push(
      `${target.targetPath}: no ${defaultLocale} file of the namespace "${target.namespace}" is migrated with it; its TranslationOf<typeof ${target.namespace}> needs one.`,
    );
  }
}

/**
 * Migrate i18next, next-intl or plain JSON catalogs to typedintl namespace modules (`.ts`) or ICU
 * JSON.
 *
 * Output paths keep each input's path below its input root, so i18next's `{lng}/{ns}.json` layout
 * survives `outDir`. Each `.ts` output is a language file of a namespace: the default locale's
 * `defineMessages({ ... })`, every other one's words `satisfies TranslationOf<typeof ns>`. The
 * namespace is the file name below a locale folder (`{lng}/{ns}.json`), the folders of a
 * namespace-first file (`pages/auth/en.json`), or each top-level object of a whole-locale file
 * (`en.json` becomes `en/<key>.ts`). Two inputs mapping to one output throw before anything is
 * written.
 *
 * @param options - Source/target formats, input globs, output directory and `dryRun`.
 * @param sources - Provider catalogs are read from and written to.
 * @returns The migrated files (also written unless `dryRun`).
 * @throws When no JSON catalog matches, two catalogs would be written to the same output file (in
 *   any case), an input is not valid JSON (the message names the file), or its path names no
 *   namespace, or a namespace that cannot name files, or an output cannot be written (a symlink,
 *   outside the root, a read-only directory); nothing is written then. An output that exists (or
 *   cannot be read) is skipped with a warning, unless `force`; an ICU JSON output that is its own
 *   input (in place) is rewritten.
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
  const targetFormat: MigrateTarget = options.to ?? "ts";
  const patterns = options.inputPatterns ?? ["locales/**/*.json"];
  const layout = options.layout ?? "auto";
  const roots = patterns.map((pattern) => globRoot(pattern));
  const inputFiles = await sources.listFiles(patterns, ["**/node_modules/**", "**/dist/**"]);
  const jsonFiles = inputFiles.filter((filePath) => JSON_EXT_RE.test(filePath));
  if (jsonFiles.length === 0) {
    throw new Error(
      `No JSON catalog matches ${patterns.join(", ")}: nothing to migrate. Point --in at the catalogs.`,
    );
  }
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

  let files: MigratedFile[];
  let outputs: string[] = [];
  if (targetFormat === "ts") {
    ({ files, patterns: outputs } = languageFiles(planned, options, warnings));
  } else {
    files = planned.map((entry) => ({
      sourcePath: entry.sourcePath,
      targetPath: outputPath(entry.file, options.outDir, ".json"),
      locale: inferLocale(entry.file),
      content: `${JSON.stringify(entry.migrated, null, 2)}\n`,
    }));
  }
  assertNoCollisions(files);
  if (options.force !== true)
    files = await withoutExisting(files, sources, warnings, options.outDir === undefined);
  if (options.dryRun !== true) {
    // One change: an output that would be refused, or cannot be written, writes nothing.
    await writeAllFiles(
      sources,
      files.map((file) => ({ path: file.targetPath, content: file.content })),
    );
  }
  return { files, warnings, patterns: outputs };
}
