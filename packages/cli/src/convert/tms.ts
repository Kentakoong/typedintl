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
  /** Source-locale catalog: PO `#. source:` comments and XLIFF `<source>` (else the target text). */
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
}

const LINE_BREAK_RE = /[\r\n]/gu;
const LINE_SPLIT_RE = /\r?\n/u;
const PO_LANG_RE = /^Language:\s*([^\n\\]+)/mu;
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

  if (format === "po") {
    const lines: string[] = [
      'msgid ""',
      'msgstr ""',
      '"Content-Type: text/plain; charset=UTF-8\\n"',
      `"Language: ${escapePo(locale)}\\n"`,
      "",
    ];
    for (const [key, value] of Object.entries(flat)) {
      const src = flatSource?.[key];
      if (src !== undefined) {
        lines.push(`#. source: ${src.replaceAll(LINE_BREAK_RE, " ")}`);
      }
      lines.push(`msgid "${escapePo(key)}"`, `msgstr "${escapePo(value)}"`, "");
    }
    return lines.join("\n");
  }

  // XLIFF 1.2 via fast-xml-parser XMLBuilder
  const units = Object.entries(flat).map(([key, value]) => ({
    "@_id": key,
    source: flatSource?.[key] ?? value,
    target: value,
  }));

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

function parsePo(content: string): { locale?: string | undefined; flat: Record<string, string> } {
  const flat: Record<string, string> = {};
  let locale: string | undefined;
  let currentField: "msgid" | "msgstr" | undefined;
  let currentId = "";
  let currentStr = "";
  let hasEntry = false;

  const flush = (): void => {
    if (!hasEntry) return;
    if (currentId === "") {
      const langMatch = PO_LANG_RE.exec(currentStr);
      if (langMatch?.[1] !== undefined && langMatch[1].length > 0) locale = langMatch[1].trim();
    } else {
      flat[currentId] = currentStr;
    }
    currentId = "";
    currentStr = "";
    currentField = undefined;
    hasEntry = false;
  };

  for (const rawLine of content.split(LINE_SPLIT_RE)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      if (line.length === 0) flush();
      continue;
    }
    if (line.startsWith("msgid ")) {
      flush();
      hasEntry = true;
      currentField = "msgid";
      currentId = extractPoQuoted(line.slice(6));
    } else if (line.startsWith("msgstr ")) {
      hasEntry = true;
      currentField = "msgstr";
      currentStr = extractPoQuoted(line.slice(7));
    } else if (line.startsWith('"') && currentField !== undefined) {
      const part = extractPoQuoted(line);
      if (currentField === "msgid") currentId += part;
      else currentStr += part;
    }
  }
  flush();

  return { locale, flat };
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

function readXliffUnits(fileNode: Record<string, unknown>): Record<string, string> {
  const flat: Record<string, string> = {};
  const body = isObj(fileNode["body"]) ? fileNode["body"] : undefined;
  const units = isArr(body?.["trans-unit"]) ? body["trans-unit"] : [];
  for (const unit of units) {
    if (!isObj(unit)) continue;
    const rawId = unit["@_id"];
    const id = typeof rawId === "string" ? unescapeXmlEntities(rawId) : "";
    if (id.length === 0) continue;
    flat[id] = readXmlText(unit["target"]) ?? readXmlText(unit["source"]) ?? "";
  }
  return flat;
}

function parseXliff(content: string): {
  locale?: string | undefined;
  flat: Record<string, string>;
} {
  const parsedDoc: unknown = xliffParser.parse(content);
  if (!isObj(parsedDoc) || !isObj(parsedDoc["xliff"])) return { flat: {} };
  const rawFile = parsedDoc["xliff"]["file"];
  const fileNode = isArr(rawFile) ? rawFile[0] : rawFile;
  if (!isObj(fileNode)) return { flat: {} };

  const rawLang = fileNode["@_target-language"];
  const locale =
    typeof rawLang === "string" && rawLang.length > 0 ? unescapeXmlEntities(rawLang) : undefined;
  const flat = readXliffUnits(fileNode);

  return { locale, flat };
}

/**
 * Import a JSON, Gettext PO, or XLIFF 1.2 file back into a catalog object.
 *
 * @param content - File contents.
 * @param format - Format of `content`.
 * @param options - `unflatten: false` returns flat dotted keys instead of the original nesting.
 * @returns The locale (when the file declares one) and the messages.
 * @example
 * ```ts
 * const { locale, messages } = importCatalog(await readFile("fr.po", "utf8"), "po");
 * ```
 */
export function importCatalog(
  content: string,
  format: TmsFormat,
  options: { readonly unflatten?: boolean | undefined } = {},
): ImportCatalogResult {
  const unflatten = options.unflatten ?? true;

  if (format === "json") {
    const rawJson: unknown = JSON.parse(content);
    return { messages: sanitizeRecord(rawJson) };
  }

  const parsed = format === "po" ? parsePo(content) : parseXliff(content);
  return {
    ...(parsed.locale === undefined ? {} : { locale: parsed.locale }),
    messages: unflatten
      ? unflattenMessages(parsed.flat, splitExchangeKey)
      : sanitizeRecord(flatDottedKeys(parsed.flat)),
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
