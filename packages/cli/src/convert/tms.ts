import { isArr, isObj, isSafeKey, primitiveStr } from "@typedintl/shared";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import { unflattenMessages } from "../catalog/flatten.js";

/** Translation-management exchange format. */
export type TmsFormat = "json" | "po" | "xliff";

/** Options for {@link exportCatalog}. */
export interface ExportCatalogOptions {
  /** Target locale being exported. */
  readonly locale: string;
  /** XLIFF `source-language`. @default "en" */
  readonly defaultLocale?: string | undefined;
  /** Target-locale catalog (nested or flat). */
  readonly messages: Record<string, unknown>;
  /**
   * Source-locale catalog: PO `#. source:` comments and XLIFF `<source>` (else the target text).
   * Its keys missing from `messages` are exported untranslated (PO `msgstr ""`, XLIFF
   * `<target state="needs-translation"/>`) so translators see them.
   */
  readonly sourceMessages?: Record<string, unknown> | undefined;
  /** Output format. */
  readonly format: TmsFormat;
}

/** Result of {@link importCatalog}. */
export interface ImportCatalogResult {
  /** Locale read from the PO `Language` header or XLIFF `target-language`, when present. */
  readonly locale?: string | undefined;
  /** Imported messages (nested unless `unflatten: false`); unsafe keys are dropped. */
  readonly messages: Record<string, unknown>;
  /** Entries left out of `messages` (dotted keys). */
  readonly skipped: {
    /** Empty PO `msgstr`, XLIFF units without a usable `<target>` (`new`, `needs-translation`, …). */
    readonly untranslated: readonly string[];
    /** PO `#, fuzzy` and XLIFF `needs-review-*` entries (kept with `includeFuzzy`). */
    readonly fuzzy: readonly string[];
  };
  /** Entries filled with their source text (`sourceFallback`). */
  readonly fromSource: readonly string[];
}

/** Options for {@link importCatalog}. */
export interface ImportCatalogOptions {
  /** `false` returns flat dotted keys instead of the original nesting. @default true */
  readonly unflatten?: boolean | undefined;
  /** Import PO `#, fuzzy` and XLIFF `needs-review-*` entries as translated. @default false */
  readonly includeFuzzy?: boolean | undefined;
  /**
   * Fill untranslated (and skipped fuzzy) entries with their source text: XLIFF `<source>`, PO
   * `#. source:` comment. Off by default: a source-language string would hide the missing
   * translation from `typedintl check` and the runtime's missing-key fallback. @default false
   */
  readonly sourceFallback?: boolean | undefined;
}

/** Imported exchange entries before unflattening. */
interface ParsedExchange {
  readonly locale?: string | undefined;
  readonly flat: Record<string, string>;
  readonly untranslated: string[];
  readonly fuzzy: string[];
  readonly fromSource: string[];
}

/** One exchange entry as read from a file. */
interface ExchangeEntry {
  readonly id: string;
  /** Translation; `undefined` or `""` when untranslated. */
  readonly target: string | undefined;
  readonly source: string | undefined;
  readonly fuzzy: boolean;
  /** Marked untranslated by its state (XLIFF `new`, `needs-translation`, …). */
  readonly untranslated?: boolean | undefined;
}

/** Sort one entry into translated, fuzzy, untranslated or source-filled. */
function addEntry(out: ParsedExchange, entry: ExchangeEntry, options: ImportCatalogOptions): void {
  const missing = entry.untranslated === true || entry.target === undefined || entry.target === "";
  const skippedFuzzy = entry.fuzzy && options.includeFuzzy !== true;
  if (!missing && !skippedFuzzy && entry.target !== undefined) {
    out.flat[entry.id] = entry.target;
    return;
  }
  if (options.sourceFallback === true && entry.source !== undefined && entry.source !== "") {
    out.flat[entry.id] = entry.source;
    out.fromSource.push(entry.id);
    return;
  }
  (missing ? out.untranslated : out.fuzzy).push(entry.id);
}

const LINE_SPLIT_RE = /\r?\n/u;
const PO_LANG_RE = /^Language:\s*([^\n\\]+)/mu;
const PO_SOURCE_COMMENT = "#. source: ";
/** XLIFF 1.2 target states without a usable translation. */
const XLIFF_UNTRANSLATED_STATES = new Set([
  "new",
  "needs-translation",
  "needs-adaptation",
  "needs-l10n",
]);
const KEY_ESCAPE_RE = /[\\.]/gu;

/**
 * Exchange keys join path segments with `.`; a literal `.` or `\\` inside a segment is escaped with
 * `\\`, so a flat key `"a.b"` (`a\\.b`) and a nested `{ a: { b } }` (`a.b`) stay distinct and
 * import restores the original shape.
 */
function escapeKeySegment(segment: string): string {
  return segment.replaceAll(KEY_ESCAPE_RE, (ch) => `\\${ch}`);
}

/** Split an exchange key on unescaped dots, unescaping each segment. */
function splitExchangeKey(key: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < key.length; i++) {
    const ch = key[i] ?? "";
    if (ch === "\\" && i + 1 < key.length) {
      current += key[++i] ?? "";
    } else if (ch === ".") {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** Flatten a catalog to exchange keys (escaped segments); arrays use numeric segments. */
function flattenForExchange(
  input: Record<string, unknown> | readonly unknown[],
  prefix = "",
  out: Record<string, string> = {},
): Record<string, string> {
  const entries = isArr(input)
    ? input.map((v, i) => [String(i), v] as const)
    : Object.entries(input);
  for (const [k, v] of entries) {
    const key = prefix.length > 0 ? `${prefix}.${escapeKeySegment(k)}` : escapeKeySegment(k);
    if (typeof v === "string") out[key] = v;
    else if (isArr(v) || isObj(v)) flattenForExchange(v, key, out);
  }
  return out;
}

function sanitizeCatalog(node: unknown): unknown {
  if (isArr(node)) return node.map((item) => sanitizeCatalog(item));
  if (!isObj(node)) return node;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(node)) {
    if (isSafeKey(k)) {
      out[k] = sanitizeCatalog(node[k]);
    }
  }
  return out;
}

function sanitizeRecord(node: unknown): Record<string, unknown> {
  const clean = sanitizeCatalog(node);
  return isObj(clean) ? clean : {};
}

function escapePo(val: string): string {
  return val
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\t", "\\t")
    .replaceAll("\r", "\\r")
    .replaceAll("\n", "\\n");
}

function unescapePo(val: string): string {
  let out = "";
  for (let i = 0; i < val.length; i++) {
    const ch = val[i] ?? "";
    if (ch === "\\" && i + 1 < val.length) {
      const next = val[++i] ?? "";
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === '"') out += '"';
      else if (next === "\\") out += "\\";
      else out += `\\${next}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/** A `#.` comment stays on one line: backslashes, tabs and line breaks are escaped as in PO strings. */
function escapePoComment(val: string): string {
  return val
    .replaceAll("\\", "\\\\")
    .replaceAll("\t", "\\t")
    .replaceAll("\r", "\\r")
    .replaceAll("\n", "\\n");
}

function unescapeXmlEntities(val: string): string {
  return val
    .replaceAll("&apos;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

// oxlint-disable-next-line typescript/no-deprecated -- fast-xml-parser@5 exports XMLBuilder cleanly until v6 package split
const xliffBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  format: true,
  indentBy: "  ",
  suppressEmptyNode: false,
});

const xliffParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tagName) => tagName === "trans-unit",
});

/**
 * Export a locale catalog to JSON, Gettext PO, or XLIFF 1.2 for a translation-management system.
 *
 * @param options - Locale, catalogs and output format.
 * @returns The serialized file contents.
 * @example
 * ```ts
 * const po = exportCatalog({ format: "po", locale: "fr", messages: fr, sourceMessages: en });
 * ```
 */
export function exportCatalog(options: ExportCatalogOptions): string {
  const { locale, defaultLocale = "en", messages, sourceMessages, format } = options;

  if (format === "json") {
    return `${JSON.stringify(messages, null, 2)}\n`;
  }

  const flat = flattenForExchange(messages);
  const flatSource = sourceMessages ? flattenForExchange(sourceMessages) : undefined;
  // Every source key (untranslated ones too), then target-only keys.
  const keys = [...new Set([...Object.keys(flatSource ?? {}), ...Object.keys(flat)])];

  if (format === "po") {
    const lines: string[] = [
      'msgid ""',
      'msgstr ""',
      '"Content-Type: text/plain; charset=UTF-8\\n"',
      `"Language: ${escapePo(locale)}\\n"`,
      "",
    ];
    for (const key of keys) {
      const src = flatSource?.[key];
      if (src !== undefined) lines.push(`${PO_SOURCE_COMMENT}${escapePoComment(src)}`);
      lines.push(`msgid "${escapePo(key)}"`, `msgstr "${escapePo(flat[key] ?? "")}"`, "");
    }
    return lines.join("\n");
  }

  // XLIFF 1.2 via fast-xml-parser XMLBuilder
  const units = keys.map((key) => {
    const value = flat[key];
    return {
      "@_id": key,
      source: flatSource?.[key] ?? value ?? "",
      target: value ?? { "@_state": "needs-translation" },
    };
  });

  const xml: unknown = xliffBuilder.build({
    "?xml": { "@_version": "1.0", "@_encoding": "UTF-8" },
    xliff: {
      "@_version": "1.2",
      "@_xmlns": "urn:oasis:names:tc:xliff:document:1.2",
      file: {
        "@_original": "messages",
        "@_source-language": defaultLocale,
        "@_target-language": locale,
        "@_datatype": "plaintext",
        body: units.length > 0 ? { "trans-unit": units } : "",
      },
    },
  });
  return typeof xml === "string" ? xml : "";
}

function extractPoQuoted(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return unescapePo(trimmed.slice(1, -1));
  }
  return "";
}

const emptyExchange = (): ParsedExchange => ({
  flat: {},
  untranslated: [],
  fuzzy: [],
  fromSource: [],
});

/** The PO entry being read. */
interface PoEntry {
  field: "msgid" | "msgstr" | undefined;
  id: string;
  str: string;
  source: string | undefined;
  fuzzy: boolean;
}

const newPoEntry = (): PoEntry => ({
  field: undefined,
  id: "",
  str: "",
  source: undefined,
  fuzzy: false,
});

/** `#, fuzzy` flags and `#. source:` comments; other comments are ignored. */
function readPoComment(entry: PoEntry, line: string): void {
  if (
    line.startsWith("#,") &&
    line
      .slice(2)
      .split(",")
      .some((flag) => flag.trim() === "fuzzy")
  ) {
    entry.fuzzy = true;
  } else if (line.startsWith(PO_SOURCE_COMMENT)) {
    entry.source = unescapePo(line.slice(PO_SOURCE_COMMENT.length));
  }
}

/** `msgid`, `msgstr` and continuation lines. */
function readPoField(entry: PoEntry, line: string): void {
  if (line.startsWith("msgid ")) {
    entry.field = "msgid";
    entry.id = extractPoQuoted(line.slice("msgid ".length));
  } else if (line.startsWith("msgstr ")) {
    entry.field = "msgstr";
    entry.str = extractPoQuoted(line.slice("msgstr ".length));
  } else if (line.startsWith('"') && entry.field !== undefined) {
    const part = extractPoQuoted(line);
    if (entry.field === "msgid") entry.id += part;
    else entry.str += part;
  }
}

function parsePo(content: string, options: ImportCatalogOptions): ParsedExchange {
  const out = emptyExchange();
  let locale: string | undefined;
  let entry = newPoEntry();

  const flush = (): void => {
    if (entry.field !== undefined && entry.id === "") {
      const langMatch = PO_LANG_RE.exec(entry.str);
      if (langMatch?.[1] !== undefined && langMatch[1].length > 0) locale = langMatch[1].trim();
    } else if (entry.field !== undefined) {
      addEntry(out, { ...entry, target: entry.str }, options);
    }
    entry = newPoEntry();
  };

  for (const rawLine of content.split(LINE_SPLIT_RE)) {
    const line = rawLine.trim();
    // Comments and `msgid` start an entry: flush the previous one when it has its `msgstr`.
    const startsEntry = line.startsWith("#") || line.startsWith("msgid ");
    if (line.length === 0 || (startsEntry && entry.field === "msgstr")) flush();
    if (line.startsWith("#")) readPoComment(entry, line);
    else readPoField(entry, line);
  }
  flush();

  return { ...out, locale };
}

function readXmlText(val: unknown): string | undefined {
  if (typeof val === "string") return unescapeXmlEntities(val);
  const prim = primitiveStr(val);
  if (prim !== undefined) return prim;
  if (isObj(val) && typeof val["#text"] === "string") {
    return unescapeXmlEntities(val["#text"]);
  }
  return undefined;
}

function readXliffUnits(
  fileNode: Record<string, unknown>,
  out: ParsedExchange,
  options: ImportCatalogOptions,
): void {
  const body = isObj(fileNode["body"]) ? fileNode["body"] : undefined;
  const units = isArr(body?.["trans-unit"]) ? body["trans-unit"] : [];
  for (const unit of units) {
    if (!isObj(unit)) continue;
    const rawId = unit["@_id"];
    const id = typeof rawId === "string" ? unescapeXmlEntities(rawId) : "";
    if (id.length === 0) continue;
    const target = unit["target"];
    const state = isObj(target) && typeof target["@_state"] === "string" ? target["@_state"] : "";
    addEntry(
      out,
      {
        id,
        target: readXmlText(target),
        source: readXmlText(unit["source"]),
        fuzzy: state.startsWith("needs-review"),
        untranslated: XLIFF_UNTRANSLATED_STATES.has(state),
      },
      options,
    );
  }
}

function parseXliff(content: string, options: ImportCatalogOptions): ParsedExchange {
  const out = emptyExchange();
  const parsedDoc: unknown = xliffParser.parse(content);
  if (!isObj(parsedDoc) || !isObj(parsedDoc["xliff"])) return out;
  const rawFile = parsedDoc["xliff"]["file"];
  const fileNode = isArr(rawFile) ? rawFile[0] : rawFile;
  if (!isObj(fileNode)) return out;

  const rawLang = fileNode["@_target-language"];
  const locale =
    typeof rawLang === "string" && rawLang.length > 0 ? unescapeXmlEntities(rawLang) : undefined;
  readXliffUnits(fileNode, out, options);
  return { ...out, locale };
}

/**
 * Import a JSON, Gettext PO, or XLIFF 1.2 file back into a catalog object.
 *
 * Untranslated entries (PO `msgstr ""`; XLIFF units with no or an empty `<target>`, or state `new`,
 * `needs-translation`, `needs-adaptation`, `needs-l10n`) and fuzzy ones (PO `#, fuzzy`, XLIFF
 * `needs-review-*`) are left out and listed in `skipped`: an empty or source-language string would
 * count as translated at runtime and in `typedintl check`. Opt in with `includeFuzzy` /
 * `sourceFallback`.
 *
 * @param content - File contents.
 * @param format - Format of `content`.
 * @param options - `unflatten: false` returns flat dotted keys; `includeFuzzy`, `sourceFallback`.
 * @returns The locale (when the file declares one), the messages and the skipped entries.
 * @example
 * ```ts
 * const { locale, messages, skipped } = importCatalog(await readFile("fr.po", "utf8"), "po");
 * ```
 */
export function importCatalog(
  content: string,
  format: TmsFormat,
  options: ImportCatalogOptions = {},
): ImportCatalogResult {
  const unflatten = options.unflatten ?? true;

  if (format === "json") {
    const rawJson: unknown = JSON.parse(content);
    return {
      messages: sanitizeRecord(rawJson),
      skipped: { untranslated: [], fuzzy: [] },
      fromSource: [],
    };
  }

  const parsed = format === "po" ? parsePo(content, options) : parseXliff(content, options);
  const dotted = (keys: readonly string[]): string[] =>
    keys.map((key) => splitExchangeKey(key).join("."));
  return {
    ...(parsed.locale === undefined ? {} : { locale: parsed.locale }),
    messages: unflatten
      ? unflattenMessages(parsed.flat, splitExchangeKey)
      : sanitizeRecord(flatDottedKeys(parsed.flat)),
    skipped: { untranslated: dotted(parsed.untranslated), fuzzy: dotted(parsed.fuzzy) },
    fromSource: dotted(parsed.fromSource),
  };
}

/** Exchange keys to plain dotted keys (`a\\.b` → `a.b`), for `unflatten: false`. */
function flatDottedKeys(flat: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(flat)) out[splitExchangeKey(key).join(".")] = value;
  return out;
}

/**
 * Parse `raw` as JSON and require an object (a catalog).
 *
 * @param raw - File contents.
 * @param label - File name for the error message.
 * @returns The parsed object.
 * @throws When `raw` is not JSON or not an object.
 */
export function parseJsonObject(raw: string, label: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!isObj(parsed)) {
    throw new Error(`Expected JSON object in ${label}`);
  }
  return parsed;
}
