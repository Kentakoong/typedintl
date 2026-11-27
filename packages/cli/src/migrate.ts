import path from "node:path";
import { isArr, isObj } from "@typedintl/shared";
import type { SourceProvider } from "./types.js";

export type MigrateSource = "i18next" | "next-intl" | "json";
export type MigrateTarget = "icu" | "ts";

export interface MigrateOptions {
  readonly from: MigrateSource;
  readonly to?: MigrateTarget | undefined;
  readonly defaultLocale?: string | undefined;
  readonly inputPatterns?: readonly string[] | undefined;
  readonly outDir?: string | undefined;
  readonly dryRun?: boolean | undefined;
}

export interface MigratedFile {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly content: string;
}

export interface MigrateResult {
  readonly files: readonly MigratedFile[];
}

const PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/u;
const I18NEXT_INTERPOLATION_RE = /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*,[^}]+)?\s*\}\}/gu;
const ICU_VAR_RE = /\{([a-zA-Z0-9_]+)\}/u;
const NON_IDENT_RE = /[^a-zA-Z0-9_$]/gu;
const IDENT_START_RE = /^[a-zA-Z_$]/u;
const JSON_EXT_RE = /\.json$/iu;
const PLURAL_ORDER = ["zero", "one", "two", "few", "many", "other"] as const;

function convertI18nextMessage(value: string): string {
  return value.replaceAll(I18NEXT_INTERPOLATION_RE, (_, name: string) => `{${name}}`);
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

/** Migrate a parsed catalog object from `i18next`, `next-intl`, or `json` to `typedintl` ICU structure. */
export function migrateCatalogObject(
  catalog: Record<string, unknown>,
  from: MigrateSource,
): Record<string, unknown> {
  if (from === "json") {
    return cloneJsonRecord(catalog);
  }

  const result: Record<string, unknown> = {};
  const pluralGroups = new Map<string, Map<string, string>>();
  const orderedEntries: Array<{ key: string; value: unknown; pluralBase?: string }> = [];

  for (const [key, rawValue] of Object.entries(catalog)) {
    if (from === "i18next" && typeof rawValue === "string") {
      const m = PLURAL_SUFFIX_RE.exec(key);
      const base = m?.[1];
      const cat = m?.[2];
      if (base !== undefined && cat !== undefined) {
        let group = pluralGroups.get(base);
        if (!group) {
          group = new Map();
          pluralGroups.set(base, group);
          orderedEntries.push({ key: base, value: null, pluralBase: base });
        }
        group.set(cat, convertI18nextMessage(rawValue));
        continue;
      }
    }
    orderedEntries.push({ key, value: rawValue });
  }

  for (const entry of orderedEntries) {
    if (entry.pluralBase !== undefined) {
      const group = pluralGroups.get(entry.pluralBase);
      if (!group) continue;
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
        const fallback = group.get("one") ?? Array.from(group.values())[0] ?? "";
        group.set("other", fallback);
      }

      const parts: string[] = [];
      for (const cat of PLURAL_ORDER) {
        const branch = group.get(cat);
        if (branch === undefined) continue;
        const selector = cat === "zero" ? "=0" : cat;
        parts.push(`${selector} {${branch}}`);
      }
      result[entry.key] = `{${countVar}, plural, ${parts.join(" ")}}`;
      continue;
    }

    const v = entry.value;
    if (typeof v === "string") {
      result[entry.key] = from === "i18next" ? convertI18nextMessage(v) : v;
    } else if (Array.isArray(v)) {
      result[entry.key] = v.map((item: unknown) => {
        if (typeof item === "string") {
          return from === "i18next" ? convertI18nextMessage(item) : item;
        }
        if (isObj(item)) return migrateCatalogObject(item, from);
        return item;
      });
    } else if (isObj(v)) {
      result[entry.key] = migrateCatalogObject(v, from);
    } else {
      result[entry.key] = v;
    }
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

/** Migrate JSON catalogs via a `SourceProvider`, writing `.json` or `.ts` outputs. */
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

  for (const [i, filePath] of jsonFiles.entries()) {
    const rawContent = rawContents[i] ?? "{}";
    const parsed: unknown = JSON.parse(rawContent);
    if (!isObj(parsed)) continue;
    const migrated = migrateCatalogObject(parsed, options.from);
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
  return { files: outFiles };
}
