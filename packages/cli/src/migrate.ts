import path from "node:path";
import { isObj } from "@typedintl/shared";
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

const PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/;
const I18NEXT_INTERPOLATION_RE = /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*,[^}]+)?\s*\}\}/g;
const PLURAL_ORDER = ["zero", "one", "two", "few", "many", "other"] as const;

function convertI18nextMessage(value: string): string {
  return value.replace(I18NEXT_INTERPOLATION_RE, (_, name: string) => `{${name}}`);
}

/** Migrate a parsed catalog object from `i18next`, `next-intl`, or `json` to `typedintl` ICU structure. */
export function migrateCatalogObject(
  catalog: Record<string, unknown>,
  from: MigrateSource,
): Record<string, unknown> {
  if (from === "json") {
    return structuredClone(catalog);
  }

  const result: Record<string, unknown> = {};
  const pluralGroups = new Map<string, Map<string, string>>();
  const orderedEntries: Array<{ key: string; value: unknown; pluralBase?: string }> = [];

  for (const [key, rawValue] of Object.entries(catalog)) {
    if (from === "i18next" && typeof rawValue === "string") {
      const m = PLURAL_SUFFIX_RE.exec(key);
      if (m) {
        const base = m[1]!;
        const cat = m[2]!;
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
      const group = pluralGroups.get(entry.pluralBase)!;
      // Infer plural variable name (prefer `count` if present or default to `count`)
      let countVar = "count";
      for (const branch of group.values()) {
        const varMatch = /\{([a-zA-Z0-9_]+)\}/.exec(branch);
        if (varMatch?.[1]) {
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
      result[entry.key] = v.map((item) => {
        if (typeof item === "string")
          return from === "i18next" ? convertI18nextMessage(item) : item;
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
  const cleaned = locale.replace(/[^a-zA-Z0-9_$]/g, "_");
  return /^[a-zA-Z_$]/.test(cleaned) ? cleaned : `_${cleaned}`;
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

  for (let i = 0; i < jsonFiles.length; i++) {
    const filePath = jsonFiles[i]!;
    const parsed = JSON.parse(rawContents[i]!) as Record<string, unknown>;
    const migrated = migrateCatalogObject(parsed, options.from);
    const locale = inferLocaleFromPath(filePath);

    const ext = targetFormat === "ts" ? ".ts" : ".json";
    const baseTarget = filePath.replace(/\.json$/i, ext);
    const targetPath = options.outDir
      ? path.posix.join(options.outDir.replaceAll("\\", "/"), path.posix.basename(baseTarget))
      : baseTarget;

    const content =
      targetFormat === "ts"
        ? formatTsCatalog(locale, migrated, defaultLocale)
        : `${JSON.stringify(migrated, null, 2)}\n`;

    if (!options.dryRun) {
      writes.push(sources.writeFile(targetPath, content));
    }
    outFiles.push({ sourcePath: filePath, targetPath, content });
  }

  await Promise.all(writes);
  return { files: outFiles };
}
