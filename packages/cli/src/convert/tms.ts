import { isArr, isObj, primitiveStr } from "@typedintl/shared";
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
  /** Imported messages (nested unless `unflatten: false`); `__proto__` keys are dropped. */
  readonly messages: Record<string, unknown>;
  /** Entries left out of `messages` (dotted keys). */
  readonly skipped: {
    /** Empty PO `msgstr`, XLIFF units without a usable `<target>` (`new`, `needs-translation`, …). */
    readonly untranslated: readonly string[];
    /** PO `#, fuzzy` and XLIFF `needs-review-*` entries (kept with `includeFuzzy`). */
    readonly fuzzy: readonly string[];
    /**
     * XLIFF units whose `<target>` holds inline elements (`<g>`, `<x/>`, …), which a plain message
     * cannot keep: importing their text alone would drop part of the translation.
     */
    readonly inline: readonly string[];
    /**
     * PO plural entries (`msgid_plural` with `msgstr[n]`): a typedintl message carries its plural
     * forms inside one ICU string (`{n, plural, ...}`), so gettext forms are not guessed into one.
     */
    readonly plural: readonly string[];
  };
  /** Entries filled with their source text (`sourceFallback`). */
  readonly fromSource: readonly string[];
  /** Every key the file lists that `messages` lacks (untranslated, fuzzy, …), as its path. */
  readonly listed: readonly (readonly string[])[];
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
  readonly inline: string[];
  readonly plural: string[];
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
/** The header's `Language:` value; `[ \t]*`, never `\s*`, so it cannot run onto the next line. */
const PO_LANG_RE = /^Language:[ \t]*([^\n\\]+)/mu;
const PO_SOURCE_COMMENT = "#. source: ";
/** `#. source:` with its value (one space after the colon is part of the marker), to the line end. */
const PO_SOURCE_PREFIX = "#. source:";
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

/**
 * A key that would set an object's prototype when assigned. `constructor` and `prototype` are keys
 * like any other: assigned to a plain object, they make own properties.
 */
const PROTO_KEY = "__proto__";

/**
 * The words of an imported JSON value: strings, lists and objects of them. `null` is an untranslated
 * entry (some tools write it for one), left out and added to `untranslated`; a list that loses items
 * so becomes an object keyed by index, as a partial PO import does. `__proto__` keys are dropped.
 *
 * @throws When a value is a number or a boolean: no message, and written as one it fails the type
 *   check.
 */
function jsonWords(node: unknown, path: readonly string[], untranslated: string[][]): unknown {
  if (typeof node === "string") return node;
  const key = path.join(".");
  if (node === null) {
    untranslated.push([...path]);
    return undefined;
  }
  const join = (name: string): string => (key === "" ? name : `${key}.${name}`);
  if (isArr(node)) {
    const entries = node.flatMap((item, at) => {
      const words = jsonWords(item, [...path, String(at)], untranslated);
      return words === undefined ? [] : [[String(at), words] as const];
    });
    const whole = entries.every(([name], at) => name === String(at));
    return whole ? entries.map(([, words]) => words) : Object.fromEntries(entries);
  }
  if (isObj(node)) {
    const out: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(node)) {
      if (name === PROTO_KEY) continue;
      if (nestedToo(node, name)) {
        throw new Error(
          `"${join(name)}" is in the imported JSON twice, as a dotted key and nested, so one would be lost: keep one of them.`,
        );
      }
      const words = jsonWords(item, [...path, name], untranslated);
      if (words !== undefined) out[name] = words;
    }
    return out;
  }
  throw new Error(
    `"${key}" is a ${typeof node} (${JSON.stringify(node)}), not a message: write it as a string in the imported file.`,
  );
}

/** Whether the dotted key `name` of `node` (`"a.b"`) is also written nested there (`a: { b }`). */
function nestedToo(node: Record<string, unknown>, name: string): boolean {
  if (!name.includes(".")) return false;
  let at: unknown = node;
  for (const segment of name.split(".")) {
    if (!isObj(at) || !Object.hasOwn(at, segment)) return false;
    at = at[segment];
  }
  return true;
}

function sanitizeRecord(node: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) if (key !== PROTO_KEY) out[key] = value;
  return out;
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

const XML_ENTITY_RE = /&(?:#(\d{1,7})|#x([\dA-Fa-f]{1,6})|(amp|lt|gt|quot|apos));/gu;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const MAX_CODE_POINT = 0x10_ff_ff;

/** Decode the predefined entities and character references in one pass (`&amp;lt;` is `&lt;`). */
function unescapeXmlEntities(val: string): string {
  return val.replaceAll(XML_ENTITY_RE, (match, dec?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name] ?? match;
    // The pattern allows digits only: `Number` reads them exactly.
    const code = dec === undefined ? Number.parseInt(hex ?? "", 16) : Number(dec);
    return code > 0 && code <= MAX_CODE_POINT ? String.fromCodePoint(code) : match;
  });
}

// oxlint-disable-next-line typescript/no-deprecated -- fast-xml-parser@5 exports XMLBuilder cleanly until v6 package split
const xliffBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  format: true,
  indentBy: "  ",
  suppressEmptyNode: false,
});

/** Where the parser keeps CDATA text, which is literal: never entity-decoded. */
const CDATA = "__cdata";
const ARRAY_TAGS: ReadonlySet<string> = new Set(["trans-unit", "group", "file"]);

const xliffParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  cdataPropName: CDATA,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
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
      if (key === "") {
        throw new Error(
          'The empty key "" cannot be exported to PO: msgid "" is the header. Rename the key.',
        );
      }
      const src = flatSource?.[key];
      if (src !== undefined) lines.push(`${PO_SOURCE_COMMENT}${escapePoComment(src)}`);
      lines.push(`msgid "${escapePo(key)}"`, `msgstr "${escapePo(flat[key] ?? "")}"`, "");
    }
    return lines.join("\n");
  }

  // XLIFF 1.2 via fast-xml-parser XMLBuilder
  refuseXmlIllegal(keys, flat, flatSource);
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
  // An XML parser reads a raw carriage return as a line feed: a character reference keeps it.
  return typeof xml === "string" ? xml.replaceAll("\r", "&#13;") : "";
}

/**
 * Characters XML 1.0 cannot carry, not even as a character reference: C0 controls other than tab,
 * line feed and carriage return, lone surrogates, U+FFFE and U+FFFF. A parser rejects the file.
 */
function hasXmlIllegal(text: string): boolean {
  if (!text.isWellFormed()) return true;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0xfffe) {
      return true;
    }
    if (code === 0xffff) return true;
  }
  return false;
}

/** Throws for the first key or text XLIFF cannot hold. */
function refuseXmlIllegal(
  keys: readonly string[],
  flat: Readonly<Record<string, string>>,
  flatSource: Readonly<Record<string, string>> | undefined,
): void {
  for (const key of keys) {
    const texts = [key, flat[key] ?? "", flatSource?.[key] ?? ""];
    if (!texts.some((text) => hasXmlIllegal(text))) continue;
    throw new Error(
      `${JSON.stringify(key)} holds a character XML cannot carry (a control character other than tab or a line break, or a lone surrogate), so it cannot be exported to XLIFF. Remove it, or export to PO or JSON.`,
    );
  }
}

/** Unescaped `"..."` of a PO keyword line or continuation; throws when it is not quoted. */
function extractPoQuoted(raw: string, lineNumber: number): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return unescapePo(trimmed.slice(1, -1));
  }
  throw new Error(`PO line ${lineNumber}: expected a quoted string, found ${JSON.stringify(raw)}.`);
}

const emptyExchange = (): ParsedExchange => ({
  flat: {},
  untranslated: [],
  fuzzy: [],
  inline: [],
  plural: [],
  fromSource: [],
});

/** The PO entry being read. `msgstr[n]` forms are the `plural` field, by index. */
interface PoEntry {
  field: "msgctxt" | "msgid" | "msgid_plural" | "msgstr" | number | undefined;
  context: string | undefined;
  id: string;
  str: string;
  /** `msgid_plural`, when the entry is a plural one. */
  plural: string | undefined;
  forms: string[];
  source: string | undefined;
  fuzzy: boolean;
}

const newPoEntry = (): PoEntry => ({
  field: undefined,
  context: undefined,
  id: "",
  str: "",
  plural: undefined,
  forms: [],
  source: undefined,
  fuzzy: false,
});

const PO_FORM_RE = /^msgstr\[(\d{1,3})\] /u;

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
  } else if (line.startsWith(PO_SOURCE_PREFIX)) {
    // The line keeps its trailing whitespace (part of the source); an empty source is `""`.
    const value = line.slice(PO_SOURCE_PREFIX.length);
    entry.source = unescapePo(value.startsWith(" ") ? value.slice(1) : value);
  }
}

/** Appends a continuation line to the field it continues. */
function continuePoField(entry: PoEntry, part: string): void {
  const { field } = entry;
  if (typeof field === "number") entry.forms[field] = `${entry.forms[field] ?? ""}${part}`;
  else if (field === "msgctxt") entry.context = `${entry.context ?? ""}${part}`;
  else if (field === "msgid") entry.id += part;
  else if (field === "msgid_plural") entry.plural = `${entry.plural ?? ""}${part}`;
  else entry.str += part;
}

/**
 * `msgctxt`, `msgid`, `msgid_plural`, `msgstr`, `msgstr[n]` and continuation lines. Anything else
 * throws: a file that is not PO must not import as an empty catalog.
 */
function readPoField(entry: PoEntry, line: string, lineNumber: number): void {
  const form = PO_FORM_RE.exec(line);
  if (line.startsWith("msgctxt ")) {
    entry.field = "msgctxt";
    entry.context = extractPoQuoted(line.slice("msgctxt ".length), lineNumber);
  } else if (line.startsWith("msgid ")) {
    entry.field = "msgid";
    entry.id = extractPoQuoted(line.slice("msgid ".length), lineNumber);
  } else if (line.startsWith("msgid_plural ")) {
    entry.field = "msgid_plural";
    entry.plural = extractPoQuoted(line.slice("msgid_plural ".length), lineNumber);
  } else if (line.startsWith("msgstr ")) {
    entry.field = "msgstr";
    entry.str = extractPoQuoted(line.slice("msgstr ".length), lineNumber);
  } else if (form) {
    const index = Number(form[1]);
    entry.field = index;
    entry.forms[index] = extractPoQuoted(line.slice(form[0].length), lineNumber);
  } else if (line.startsWith('"') && entry.field !== undefined) {
    continuePoField(entry, extractPoQuoted(line, lineNumber));
  } else {
    throw new Error(
      `PO line ${lineNumber} is not a PO keyword, string or comment: ${JSON.stringify(line.slice(0, 80))}.`,
    );
  }
}

/** Whether `entry` has its translation field (`msgstr`, or a `msgstr[n]` form). */
const hasTranslationField = (entry: PoEntry): boolean =>
  entry.field === "msgstr" || typeof entry.field === "number";

const describeContext = (context: string | undefined): string =>
  context === undefined ? "no msgctxt" : `msgctxt "${context}"`;

function parsePo(content: string, options: ImportCatalogOptions): ParsedExchange {
  const out = emptyExchange();
  let locale: string | undefined;
  let entry = newPoEntry();
  // msgid -> msgctxt of its first entry: typedintl keys have no context, so a second entry with
  // the same msgid (another msgctxt) would silently replace the first.
  const contexts = new Map<string, string | undefined>();

  let entries = 0;
  const flush = (): void => {
    if (entry.field !== undefined) entries++;
    if (entry.field !== undefined && entry.id === "" && entry.context === undefined) {
      const language = PO_LANG_RE.exec(entry.str)?.[1]?.trim();
      if (language !== undefined && language.length > 0) locale = language;
    } else if (entry.field !== undefined) {
      if (contexts.has(entry.id)) {
        const first = describeContext(contexts.get(entry.id));
        throw new Error(
          `PO entry "${entry.id}" appears twice (${first}, then ${describeContext(entry.context)}); typedintl keys have no context: give each a key of its own.`,
        );
      }
      contexts.set(entry.id, entry.context);
      if (entry.plural === undefined) addEntry(out, { ...entry, target: entry.str }, options);
      else out.plural.push(entry.id);
    }
    entry = newPoEntry();
  };

  for (const [index, rawLine] of content
    .replace(/^\uFEFF/u, "")
    .split(LINE_SPLIT_RE)
    .entries()) {
    // Comments keep their trailing whitespace (a `#. source:` value may end in spaces).
    const start = rawLine.trimStart();
    const line = start.startsWith("#") ? start : start.trimEnd();
    // Comments, `msgctxt` and `msgid` start an entry: flush the previous one once it has its
    // `msgstr`.
    const startsEntry =
      line.startsWith("#") || line.startsWith("msgid ") || line.startsWith("msgctxt ");
    if (line.length === 0 || (startsEntry && hasTranslationField(entry))) flush();
    if (line.length === 0) continue;
    if (line.startsWith("#")) readPoComment(entry, line);
    else readPoField(entry, line, index + 1);
  }
  flush();
  if (entries === 0 && content.trim().length > 0) {
    throw new Error("The PO file has no entries (not even a header): nothing to import.");
  }

  return { ...out, locale };
}

/** An XML element's text: `undefined` when it holds inline elements, or text and CDATA mixed. */
type XmlText = { readonly text: string | undefined } | "inline";

function readXmlText(val: unknown): XmlText {
  if (typeof val === "string") return { text: unescapeXmlEntities(val) };
  const prim = primitiveStr(val);
  if (prim !== undefined) return { text: prim };
  if (!isObj(val)) return { text: undefined };
  const children = Object.keys(val).filter((key) => !key.startsWith("@_"));
  if (children.length === 0) return { text: undefined };
  if (children.length > 1) return "inline";
  const [child] = children;
  const value = child === undefined ? undefined : val[child];
  if (child === "#text" && typeof value === "string") return { text: unescapeXmlEntities(value) };
  // CDATA is literal text: `<![CDATA[a &lt; b]]>` means `a &lt; b`.
  if (child === CDATA && typeof value === "string") return { text: value };
  return "inline";
}

/** Every `<trans-unit>` of a `<body>` or `<group>`, nested groups included. */
function collectUnits(node: Record<string, unknown>, units: unknown[], depth = 0): void {
  if (isArr(node["trans-unit"])) units.push(...node["trans-unit"]);
  if (!isArr(node["group"]) || depth > MAX_GROUP_DEPTH) return;
  for (const group of node["group"]) if (isObj(group)) collectUnits(group, units, depth + 1);
}

const MAX_GROUP_DEPTH = 64;

function readXliffUnits(
  fileNode: Record<string, unknown>,
  out: ParsedExchange,
  options: ImportCatalogOptions,
): void {
  const units: unknown[] = [];
  if (isObj(fileNode["body"])) collectUnits(fileNode["body"], units);
  for (const unit of units) {
    if (!isObj(unit)) continue;
    const rawId = unit["@_id"];
    const id = typeof rawId === "string" ? unescapeXmlEntities(rawId) : "";
    if (id.length === 0) continue;
    const target = unit["target"];
    const state = isObj(target) && typeof target["@_state"] === "string" ? target["@_state"] : "";
    const text = readXmlText(target);
    if (text === "inline") {
      out.inline.push(id);
      continue;
    }
    const source = readXmlText(unit["source"]);
    addEntry(
      out,
      {
        id,
        target: text.text,
        source: source === "inline" ? undefined : source.text,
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
  const root = isObj(parsedDoc) ? parsedDoc["xliff"] : undefined;
  const version = isObj(root) ? root["@_version"] : undefined;
  if (!isObj(root) || version !== "1.2") {
    const found = isObj(root)
      ? `<xliff version=${JSON.stringify(typeof version === "string" ? version : "")}>`
      : "no <xliff> root element";
    throw new Error(
      `Unsupported XLIFF: expected <xliff version="1.2">, found ${found}. Export XLIFF 1.2 from your translation tool.`,
    );
  }
  const rawFiles = root["file"];
  const files = isArr(rawFiles) ? rawFiles.filter((file) => isObj(file)) : [];
  // Every <file> is read; they must translate into one language, the catalog's.
  const languages = new Set<string>();
  for (const file of files) {
    const rawLang = file["@_target-language"];
    if (typeof rawLang === "string" && rawLang.length > 0) {
      languages.add(unescapeXmlEntities(rawLang));
    }
  }
  if (languages.size > 1) {
    throw new Error(
      `The XLIFF files translate into several languages (${[...languages].join(", ")}); import one language at a time.`,
    );
  }
  for (const file of files) readXliffUnits(file, out, options);
  const [locale] = languages;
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
    const untranslated: string[][] = [];
    const words = jsonWords(parseJsonObject(content, "the imported JSON"), [], untranslated);
    return {
      messages: isObj(words) ? words : {},
      skipped: {
        untranslated: untranslated.map((path) => path.join(".")),
        fuzzy: [],
        inline: [],
        plural: [],
      },
      fromSource: [],
      listed: untranslated,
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
    skipped: {
      untranslated: dotted(parsed.untranslated),
      fuzzy: dotted(parsed.fuzzy),
      inline: dotted(parsed.inline),
      plural: dotted(parsed.plural),
    },
    fromSource: dotted(parsed.fromSource),
    listed: [...parsed.untranslated, ...parsed.fuzzy, ...parsed.inline, ...parsed.plural].map(
      (key) => splitExchangeKey(key),
    ),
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
 * @param raw - File contents (a leading byte order mark is ignored).
 * @param label - File name for the error message.
 * @returns The parsed object.
 * @throws When `raw` is not JSON or not an object.
 */
export function parseJsonObject(raw: string, label: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/u, ""));
  if (!isObj(parsed)) {
    throw new Error(`Expected JSON object in ${label}`);
  }
  return parsed;
}
