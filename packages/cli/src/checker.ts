import { ICUSyntaxError, parseICU, type IRPart } from "typedintl/syntax/icu";
import { loadCatalogs, type CatalogLeaf, type LocaleCatalog } from "./catalog.js";
import { getRuleSeverity, parseCliConfig, type CliConfig, type CliConfigInput } from "./config.js";
import { scanSourceFiles, type ExtractedKeyRef } from "./scanner.js";
import { compileGlobs, matchesAnyGlob } from "./source-provider.js";
import type { CheckResult, CheckRuleId, Diagnostic, SourceProvider } from "./types.js";

const SIMPLE_PLACEHOLDER_RE = /\{\s*([a-zA-Z0-9_]+)\s*\}/gu;
const I18NEXT_PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/gu;
const TAG_RE = /<\/?([A-Za-z_][\w-]*)\s*\/?>/gu;
const I18NEXT_PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/u;
const TAG_TRIM_RE = /^missing '|unexpected '|'$/gu;

interface ParsedMessageMeta {
  readonly params: ReadonlySet<string>;
  readonly tags: ReadonlySet<string>;
  readonly pluralCases: ReadonlyArray<{
    readonly name: string;
    readonly kind: "plural" | "selectordinal";
    readonly cases: ReadonlySet<string>;
  }>;
}

function collectPluralNodes(
  parts: readonly IRPart[],
  out: Array<{ name: string; kind: "plural" | "selectordinal"; cases: ReadonlySet<string> }>,
): void {
  for (const part of parts) {
    if (part.type === "match") {
      if (part.kind === "plural" || part.kind === "selectordinal") {
        out.push({
          name: part.name,
          kind: part.kind,
          cases: new Set(Object.keys(part.cases)),
        });
      }
      for (const branch of Object.values(part.cases)) {
        collectPluralNodes(branch, out);
      }
    } else if (part.type === "tag") {
      collectPluralNodes(part.children, out);
    }
  }
}

function extractSimpleOrI18nextMeta(
  value: string,
  syntax: "simple" | "i18next",
): ParsedMessageMeta {
  const params = new Set<string>();
  const tags = new Set<string>();
  const re = syntax === "i18next" ? I18NEXT_PLACEHOLDER_RE : SIMPLE_PLACEHOLDER_RE;
  for (const m of value.matchAll(re)) {
    if (m[1] !== undefined && m[1].length > 0) params.add(m[1]);
  }
  if (syntax === "simple") {
    for (const m of value.matchAll(TAG_RE)) {
      if (m[1] !== undefined && m[1].length > 0) tags.add(m[1]);
    }
  }
  return { params, tags, pluralCases: [] };
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function formatDiff(expected: ReadonlySet<string>, actual: ReadonlySet<string>): string[] {
  const diffs: string[] = [];
  for (const item of expected) {
    if (!actual.has(item)) diffs.push(`missing '${item}'`);
  }
  for (const item of actual) {
    if (!expected.has(item)) diffs.push(`unexpected '${item}'`);
  }
  return diffs;
}

function resolveUndefinedKey(
  ref: ExtractedKeyRef,
  base: LocaleCatalog,
  syntax: CliConfig["syntax"],
): boolean {
  if (ref.kind === "key") {
    if (base.leaves.has(ref.key)) return true;
    if (syntax === "i18next") {
      for (const suffix of ["_zero", "_one", "_two", "_few", "_many", "_other"]) {
        if (base.leaves.has(`${ref.key}${suffix}`)) return true;
      }
    }
    return false;
  }
  if (ref.kind === "list") {
    return base.listPaths.has(ref.key) || base.arrayMapPaths.has(ref.key);
  }
  if (ref.kind === "map") {
    return (
      base.mapPaths.has(ref.key) ||
      base.arrayMapPaths.has(ref.key) ||
      base.listPaths.has(ref.key) ||
      base.containers.has(ref.key)
    );
  }
  if (ref.kind === "match") {
    if (!base.mapPaths.has(ref.key) && !base.containers.has(ref.key)) return false;
    if (ref.matchValue !== undefined) {
      return base.leaves.has(`${ref.key}.${ref.matchValue}`);
    }
    return true;
  }
  if (ref.kind === "scope") {
    return base.containers.has(ref.key);
  }
  return false;
}

function isKeyIgnoredAsUnused(
  key: string,
  ignorePatterns: readonly string[],
  ignoreGlobs: readonly RegExp[],
): boolean {
  if (ignorePatterns.includes(key)) return true;
  for (const pat of ignorePatterns) {
    if (pat.endsWith(".") && key.startsWith(pat)) return true;
    if (pat.endsWith("*") && key.startsWith(pat.slice(0, -1))) return true;
  }
  return matchesAnyGlob(key, ignoreGlobs);
}

/** Run the stateless 9-point `typedintl` project check via a `SourceProvider`. */
export async function checkProject(
  sources: SourceProvider,
  rawConfig?: CliConfigInput,
): Promise<CheckResult> {
  const config = parseCliConfig(rawConfig ?? {});
  const { catalogs, catalogFiles } = await loadCatalogs(sources, config);

  const diagnostics: Diagnostic[] = [];
  const emit = (
    rule: CheckRuleId,
    defaultSeverity: "error" | "warning" | "info",
    d: Omit<Diagnostic, "rule" | "severity">,
  ): void => {
    const severity = getRuleSeverity(config, rule, defaultSeverity);
    if (severity === "off") return;
    diagnostics.push({ rule, severity, ...d });
  };

  const baseCatalog = catalogs.get(config.defaultLocale);
  const locales = Array.from(catalogs.keys()).toSorted();

  // Discover and scan code files (excluding catalog files)
  const discoveredCodeFiles = await sources.listFiles(config.include, config.exclude);
  const codeFiles = discoveredCodeFiles.filter((f) => !catalogFiles.has(f));
  const codeContents = await Promise.all(
    codeFiles.map(async (file) => ({ file, content: await sources.readFile(file) })),
  );

  const workerOption = config.workers;
  const useWorkers = sources.kind === "disk" && workerOption !== false && workerOption !== 0;
  const maxWorkers = typeof workerOption === "number" ? workerOption : undefined;

  const scanResults = await scanSourceFiles(codeContents, {
    allowedStrings: config.allowedStrings,
    ignoreComponents: config.ignoreComponents,
    useWorkers,
    maxWorkers,
  });

  // Collect code references & dynamic prefixes
  const usedExactKeys = new Set<string>();
  const usedContainers = new Set<string>();
  const dynamicPrefixes = new Set<string>(
    config.dynamicPrefixes.map((p) => (p.endsWith(".") ? p : `${p}.`)),
  );
  const allRefs: ExtractedKeyRef[] = [];

  for (const scan of scanResults) {
    for (const prefix of scan.dynamicPrefixes) {
      dynamicPrefixes.add(prefix);
    }
    for (const ref of scan.references) {
      allRefs.push(ref);
      if (ref.kind === "key") {
        usedExactKeys.add(ref.key);
        if (config.syntax === "i18next") {
          for (const suffix of ["_zero", "_one", "_two", "_few", "_many", "_other"]) {
            usedExactKeys.add(`${ref.key}${suffix}`);
          }
        }
      } else if (
        ref.kind === "list" ||
        ref.kind === "map" ||
        ref.kind === "match" ||
        ref.kind === "scope"
      ) {
        usedContainers.add(ref.key);
      }
    }

    // Check 9: UI-sink hardcoded static wordings
    for (const finding of scan.hardcodedTexts) {
      emit("hardcoded-text", "warning", {
        file: finding.file,
        line: finding.line,
        column: finding.column,
        message: `Hardcoded UI text "${finding.text}" should be extracted to a translation catalog.`,
      });
    }
  }

  // Check 1 & 2: Missing & Extra keys across locales
  if (baseCatalog) {
    for (const locale of locales) {
      if (locale === config.defaultLocale) continue;
      const target = catalogs.get(locale);
      if (!target) continue;
      const targetFile = target.files[0];

      for (const [key, baseLeaf] of baseCatalog.leaves) {
        if (!target.leaves.has(key)) {
          emit("missing-key", "error", {
            locale,
            key,
            file: targetFile ?? baseLeaf.file,
            ...(targetFile === undefined ? { line: baseLeaf.line, column: baseLeaf.column } : {}),
            message: `Missing key "${key}" in locale "${locale}" (present in "${config.defaultLocale}").`,
          });
        }
      }

      for (const [key, targetLeaf] of target.leaves) {
        if (!baseCatalog.leaves.has(key)) {
          emit("extra-key", "warning", {
            locale,
            key,
            file: targetLeaf.file,
            line: targetLeaf.line,
            column: targetLeaf.column,
            message: `Orphaned key "${key}" in locale "${locale}" does not exist in "${config.defaultLocale}".`,
          });
        }
      }
    }

    // Check 3: Undefined keys referenced in code
    for (const ref of allRefs) {
      if (!resolveUndefinedKey(ref, baseCatalog, config.syntax)) {
        emit("undefined-key", "error", {
          file: ref.file,
          line: ref.line,
          column: ref.column,
          key: ref.key,
          message: `Undefined translation key "${ref.key}" not found in "${config.defaultLocale}" catalog.`,
        });
      }
    }

    // Check 4: Unused / dead keys in defaultLocale
    const ignoreGlobs = compileGlobs(config.ignoreUnused);
    for (const [key, leaf] of baseCatalog.leaves) {
      if (usedExactKeys.has(key)) continue;

      let coveredByContainer = false;
      for (const container of usedContainers) {
        if (key.startsWith(`${container}.`)) {
          coveredByContainer = true;
          break;
        }
      }
      if (coveredByContainer) continue;

      let coveredByDynamicPrefix = false;
      for (const prefix of dynamicPrefixes) {
        if (key.startsWith(prefix)) {
          coveredByDynamicPrefix = true;
          break;
        }
      }
      if (coveredByDynamicPrefix) continue;

      if (isKeyIgnoredAsUnused(key, config.ignoreUnused, ignoreGlobs)) continue;

      emit("unused-key", "warning", {
        locale: config.defaultLocale,
        key,
        file: leaf.file,
        line: leaf.line,
        column: leaf.column,
        message: `Unused translation key "${key}" in "${config.defaultLocale}" catalog.`,
      });
    }

    // Check 8: Duplicate source values in defaultLocale
    if (getRuleSeverity(config, "duplicate-value", "warning") !== "off") {
      const valueGroups = new Map<string, Array<{ key: string; leaf: CatalogLeaf }>>();
      for (const [key, leaf] of baseCatalog.leaves) {
        if (leaf.value.length < config.duplicateMinLength) continue;
        let arr = valueGroups.get(leaf.value);
        if (!arr) {
          arr = [];
          valueGroups.set(leaf.value, arr);
        }
        arr.push({ key, leaf });
      }

      for (const [value, entries] of valueGroups) {
        if (entries.length < 2) continue;
        const first = entries[0];
        if (!first) continue;
        const others = entries
          .slice(1)
          .map((e) => `"${e.key}"`)
          .join(", ");
        emit("duplicate-value", "warning", {
          locale: config.defaultLocale,
          key: first.key,
          file: first.leaf.file,
          line: first.leaf.line,
          column: first.leaf.column,
          message: `Duplicate source value "${value}" shared by "${first.key}" and ${others}.`,
        });
      }
    }
  } else {
    // No defaultLocale catalog found: any code reference is undefined
    for (const ref of allRefs) {
      emit("undefined-key", "error", {
        file: ref.file,
        line: ref.line,
        column: ref.column,
        key: ref.key,
        message: `Undefined translation key "${ref.key}" (default locale "${config.defaultLocale}" catalog not found).`,
      });
    }
  }

  // Checks 5, 6, 7: ICU syntax, cross-locale placeholder/tag parity, CLDR plural completeness
  const parsedByLocale = new Map<string, Map<string, ParsedMessageMeta>>();

  for (const locale of locales) {
    const catalog = catalogs.get(locale);
    if (!catalog) continue;
    const localeMeta = new Map<string, ParsedMessageMeta>();
    parsedByLocale.set(locale, localeMeta);

    const i18nextPluralGroups = new Map<
      string,
      { categories: Set<string>; firstLeaf: CatalogLeaf }
    >();

    for (const [key, leaf] of catalog.leaves) {
      if (config.syntax === "icu") {
        try {
          const parsed = parseICU(leaf.value);
          const pluralCases: Array<{
            name: string;
            kind: "plural" | "selectordinal";
            cases: ReadonlySet<string>;
          }> = [];
          collectPluralNodes(parsed.ir.parts, pluralCases);
          localeMeta.set(key, {
            params: new Set(parsed.params),
            tags: new Set(parsed.tags),
            pluralCases,
          });

          // Check 7: CLDR plural category completeness
          for (const plural of pluralCases) {
            const prType = plural.kind === "selectordinal" ? "ordinal" : "cardinal";
            let requiredCategories: readonly string[];
            try {
              requiredCategories = new Intl.PluralRules(locale, {
                type: prType,
              }).resolvedOptions().pluralCategories;
            } catch {
              requiredCategories = ["other"];
            }
            const missingCats = requiredCategories.filter((cat) => !plural.cases.has(cat));
            if (missingCats.length > 0) {
              emit("plural-completeness", "error", {
                locale,
                key,
                file: leaf.file,
                line: leaf.line,
                column: leaf.column,
                message: `Incomplete CLDR ${prType} plural categories for "${key}" (${plural.name}) in "${locale}": missing ${missingCats.map((c) => `'${c}'`).join(", ")}.`,
              });
            }
          }
        } catch (err) {
          const msg = err instanceof ICUSyntaxError ? err.message : String(err);
          emit("icu-syntax", "error", {
            locale,
            key,
            file: leaf.file,
            line: leaf.line,
            column: leaf.column,
            message: `Invalid ICU syntax in "${key}" (${locale}): ${msg}`,
          });
        }
      } else {
        localeMeta.set(key, extractSimpleOrI18nextMeta(leaf.value, config.syntax));
        if (config.syntax === "i18next") {
          const m = I18NEXT_PLURAL_SUFFIX_RE.exec(key);
          const baseKey = m?.[1];
          const cat = m?.[2];
          if (baseKey !== undefined && cat !== undefined) {
            let group = i18nextPluralGroups.get(baseKey);
            if (!group) {
              group = { categories: new Set(), firstLeaf: leaf };
              i18nextPluralGroups.set(baseKey, group);
            }
            group.categories.add(cat);
          }
        }
      }
    }

    if (config.syntax === "i18next") {
      let requiredCategories: readonly string[];
      try {
        requiredCategories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
      } catch {
        requiredCategories = ["other"];
      }
      for (const [baseKey, group] of i18nextPluralGroups) {
        const missingCats = requiredCategories.filter((cat) => !group.categories.has(cat));
        if (missingCats.length > 0) {
          emit("plural-completeness", "error", {
            locale,
            key: baseKey,
            file: group.firstLeaf.file,
            line: group.firstLeaf.line,
            column: group.firstLeaf.column,
            message: `Incomplete CLDR plural suffixes for "${baseKey}" in "${locale}": missing ${missingCats.map((c) => `'${c}'`).join(", ")}.`,
          });
        }
      }
    }
  }

  // Check 6: Cross-locale ICU / simple placeholder & rich-text tag parity
  const baseMeta = parsedByLocale.get(config.defaultLocale);
  if (baseCatalog && baseMeta) {
    for (const locale of locales) {
      if (locale === config.defaultLocale) continue;
      const targetCatalog = catalogs.get(locale);
      const targetMeta = parsedByLocale.get(locale);
      if (!targetCatalog || !targetMeta) continue;

      for (const [key, expected] of baseMeta) {
        const actual = targetMeta.get(key);
        const leaf = targetCatalog.leaves.get(key);
        if (!actual || !leaf) continue;

        const diffs: string[] = [];
        if (!setsEqual(expected.params, actual.params)) {
          for (const d of formatDiff(expected.params, actual.params)) {
            diffs.push(`placeholder ${d}`);
          }
        }
        if (!setsEqual(expected.tags, actual.tags)) {
          for (const d of formatDiff(expected.tags, actual.tags)) {
            diffs.push(
              `tag <${d.replaceAll(TAG_TRIM_RE, "")}> (${d.startsWith("missing") ? "missing" : "unexpected"})`,
            );
          }
        }
        if (diffs.length > 0) {
          emit("icu-parity", "error", {
            locale,
            key,
            file: leaf.file,
            line: leaf.line,
            column: leaf.column,
            message: `Placeholder/tag mismatch in "${key}" (${locale} vs ${config.defaultLocale}): ${diffs.join(", ")}.`,
          });
        }
      }
    }
  }

  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const d of diagnostics) {
    if (d.severity === "error") errors++;
    else if (d.severity === "warning") warnings++;
    else infos++;
  }

  const passed = errors === 0 && (!config.failOnWarnings || warnings === 0);

  return {
    diagnostics,
    errors,
    warnings,
    infos,
    passed,
    stats: {
      filesScanned: codeFiles.length,
      locales,
      totalKeys: baseCatalog ? baseCatalog.leaves.size : 0,
      usedKeys: usedExactKeys.size,
    },
  };
}
