import path from "node:path";
import { isArr, isObj } from "@typedintl/shared";
import type { SourceProvider } from "../types.js";

/** Catalog format to migrate from. */
export type MigrateSource = "i18next" | "next-intl" | "json";
/** Output format: ICU JSON catalogs, or typed `.ts` catalog modules. */
export type MigrateTarget = "icu" | "ts";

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
  /** Directory for outputs; next to each input when omitted. */
  readonly outDir?: string | undefined;
  /** Compute outputs without writing them. */
  readonly dryRun?: boolean | undefined;
}

/** One migrated catalog. */
export interface MigratedFile {
  /** Input catalog path. */
  readonly sourcePath: string;
  /** Output path (written unless `dryRun`). */
  readonly targetPath: string;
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

const PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/u;
// `{{name}}`, `{{- name}}` (unescaped), `{{user.name}}`, `{{value, number}}`.
const I18NEXT_INTERPOLATION_RE = /\{\{\s*(?:-\s*)?([^\s,{}]+)\s*(?:,\s*([^{}]*?))?\s*\}\}/gu;
const NON_ICU_ARG_RE = /[^a-zA-Z0-9_]/gu;
/** i18next formats with an ICU equivalent; others (`currency(EUR)`, `relativetime`, …) are dropped. */
const I18NEXT_TO_ICU_FORMAT: Readonly<Record<string, string>> = {
  number: "number",
  date: "date",
  datetime: "date",
  time: "time",
};
const ICU_VAR_RE = /\{([a-zA-Z0-9_]+)\}/u;
const NON_IDENT_RE = /[^a-zA-Z0-9_$]/gu;
const IDENT_START_RE = /^[a-zA-Z_$]/u;
const JSON_EXT_RE = /\.json$/iu;
const PLURAL_ORDER = ["zero", "one", "two", "few", "many", "other"] as const;

/** Collects conversions worth reviewing; each distinct note is reported once. */
type MigrateNotes = Set<string>;

function convertI18nextMessage(value: string, notes?: MigrateNotes): string {
  return value.replaceAll(
    I18NEXT_INTERPOLATION_RE,
    (_, rawName: string, rawFormat: string | undefined) => {
      // ICU argument names cannot contain `.` or `-`: `{{user.name}}` becomes `{user_name}`.
      const name = rawName.replaceAll(NON_ICU_ARG_RE, "_");
      if (name !== rawName) {
        notes?.add(
          `placeholder "${rawName}" renamed to "${name}" (ICU argument names allow only letters, digits and "_"); pass { ${name}: … } at call sites.`,
        );
      }
      const format = rawFormat?.trim();
      if (format === undefined || format.length === 0) return `{${name}}`;
      const icuFormat = I18NEXT_TO_ICU_FORMAT[format];
      if (icuFormat !== undefined) return `{${name}, ${icuFormat}}`;
      notes?.add(
        `format "${format}" on "${rawName}" has no ICU equivalent and was dropped; use an ICU number/date skeleton instead.`,
      );
      return `{${name}}`;
    },
  );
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

interface OrderedEntry {
  readonly key: string;
  readonly value: unknown;
  readonly pluralBase?: string;
}

/** Record an i18next plural-suffixed key into its group; returns false when the key is not plural. */
function collectPlural(
  key: string,
  rawValue: string,
  groups: { plural: Map<string, Map<string, string>>; ordered: OrderedEntry[] },
  notes?: MigrateNotes,
): boolean {
  const { plural: pluralGroups, ordered: orderedEntries } = groups;
  const pluralMatch = PLURAL_SUFFIX_RE.exec(key);
  const base = pluralMatch?.[1];
  const category = pluralMatch?.[2];
  if (base === undefined || category === undefined) return false;
  let group = pluralGroups.get(base);
  if (!group) {
    group = new Map();
    pluralGroups.set(base, group);
    orderedEntries.push({ key: base, value: null, pluralBase: base });
  }
  group.set(category, convertI18nextMessage(rawValue, notes));
  return true;
}

/** Build the ICU plural message for a group of category branches (mutates `group` to add `other`). */
function buildPluralMessage(group: Map<string, string>): string {
  // Infer plural variable name (prefer first `{var}` if present or default to `count`)
  let countVar = "count";
  for (const branch of group.values()) {
    const varMatch = ICU_VAR_RE.exec(branch);
    if (varMatch?.[1] !== undefined && varMatch[1].length > 0) {
      countVar = varMatch[1];
      break;
    }
  }
  if (!group.has("other")) {
    group.set("other", group.get("one") ?? Array.from(group.values())[0] ?? "");
  }
  const parts: string[] = [];
  for (const category of PLURAL_ORDER) {
    const branch = group.get(category);
    if (branch === undefined) continue;
    const selector = category === "zero" ? "=0" : category;
    parts.push(`${selector} {${branch}}`);
  }
  return `{${countVar}, plural, ${parts.join(" ")}}`;
}

function migrateValue(value: unknown, from: MigrateSource, notes?: MigrateNotes): unknown {
  if (typeof value === "string") {
    return from === "i18next" ? convertI18nextMessage(value, notes) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) =>
      Array.isArray(item) ? item : migrateValue(item, from, notes),
    );
  }
  if (isObj(value)) return migrateCatalogObject(value, from, notes);
  return value;
}

/**
 * Migrate a parsed catalog object from `i18next`, `next-intl`, or `json` to `typedintl` ICU
 * structure.
 *
 * @param catalog - Parsed source catalog.
 * @param from - Source format.
 * @param notes - Receives conversions to review (renamed placeholders, dropped formats).
 * @returns The migrated catalog.
 */
export function migrateCatalogObject(
  catalog: Record<string, unknown>,
  from: MigrateSource,
  notes?: Set<string>,
): Record<string, unknown> {
  if (from === "json") {
    return cloneJsonRecord(catalog);
  }

  const result: Record<string, unknown> = {};
  const pluralGroups = new Map<string, Map<string, string>>();
  const orderedEntries: OrderedEntry[] = [];

  for (const [key, rawValue] of Object.entries(catalog)) {
    if (
      from === "i18next" &&
      typeof rawValue === "string" &&
      collectPlural(key, rawValue, { plural: pluralGroups, ordered: orderedEntries }, notes)
    ) {
      continue;
    }
    orderedEntries.push({ key, value: rawValue });
  }

  for (const entry of orderedEntries) {
    if (entry.pluralBase === undefined) {
      result[entry.key] = migrateValue(entry.value, from, notes);
      continue;
    }
    const group = pluralGroups.get(entry.pluralBase);
    if (group) result[entry.key] = buildPluralMessage(group);
  }
  return result;
}

function toSafeIdentifier(locale: string): string {
  const cleaned = locale.replaceAll(NON_IDENT_RE, "_");
  return IDENT_START_RE.test(cleaned) ? cleaned : `_${cleaned}`;
}

/** Serialize a catalog object as a zero-codegen `.ts` module using `as const` / `LocaleShape`. */
export function formatTsCatalog(
  locale: string,
  data: Record<string, unknown>,
  defaultLocale = "en",
  defaultLocaleImportPath = `./${toSafeIdentifier(defaultLocale)}.js`,
): string {
  const ident = toSafeIdentifier(locale);
  const defaultIdent = toSafeIdentifier(defaultLocale);
  const body = JSON.stringify(data, null, 2);

  if (locale === defaultLocale) {
    return `export const ${ident} = ${body} as const;\n\nexport default ${ident};\n`;
  }

  return [
    `import type { LocaleShape } from "typedintl";`,
    `import type ${defaultIdent} from ${JSON.stringify(defaultLocaleImportPath)};`,
    "",
    `export const ${ident} = ${body} as const satisfies LocaleShape<typeof ${defaultIdent}>;`,
    "",
    `export default ${ident};`,
    "",
  ].join("\n");
}

function inferLocaleFromPath(filePath: string): string {
  const base = path.posix.basename(filePath, path.posix.extname(filePath));
  return base === "index" ? path.posix.basename(path.posix.dirname(filePath)) || "en" : base;
}

/**
 * Migrate i18next, next-intl or plain JSON catalogs to typedintl ICU JSON or typed `.ts` modules.
 *
 * @param options - Source/target formats, input globs, output directory and `dryRun`.
 * @param sources - Provider catalogs are read from and written to.
 * @returns The migrated files (also written unless `dryRun`).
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
  const inputFiles = await sources.listFiles(patterns, ["**/node_modules/**", "**/dist/**"]);

  const jsonFiles = inputFiles.filter((filePath) => filePath.endsWith(".json"));
  const rawContents = await Promise.all(jsonFiles.map((filePath) => sources.readFile(filePath)));

  const outFiles: MigratedFile[] = [];
  const writes: Promise<void>[] = [];
  const warnings: string[] = [];

  for (const [i, filePath] of jsonFiles.entries()) {
    const rawContent = rawContents[i] ?? "{}";
    const parsed: unknown = JSON.parse(rawContent);
    if (!isObj(parsed)) continue;
    const notes: MigrateNotes = new Set();
    const migrated = migrateCatalogObject(parsed, options.from, notes);
    for (const note of notes) warnings.push(`${filePath}: ${note}`);
    const locale = inferLocaleFromPath(filePath);

    const ext = targetFormat === "ts" ? ".ts" : ".json";
    const baseTarget = filePath.replace(JSON_EXT_RE, ext);
    const targetPath =
      options.outDir !== undefined && options.outDir.length > 0
        ? path.posix.join(options.outDir.replaceAll("\\", "/"), path.posix.basename(baseTarget))
        : baseTarget;

    const content =
      targetFormat === "ts"
        ? formatTsCatalog(locale, migrated, defaultLocale)
        : `${JSON.stringify(migrated, null, 2)}\n`;

    if (options.dryRun !== true) {
      writes.push(sources.writeFile(targetPath, content));
    }
    outFiles.push({ sourcePath: filePath, targetPath, content });
  }

  await Promise.all(writes);
  return { files: outFiles, warnings };
}
