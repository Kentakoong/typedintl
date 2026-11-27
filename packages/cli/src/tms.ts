import { isObj, isSafeKey, safeSet } from "@typedintl/shared";
import { XMLBuilder, XMLParser } from "fast-xml-parser";

export type TmsFormat = "json" | "po" | "xliff";

export interface ExportCatalogOptions {
  readonly locale: string;
  readonly defaultLocale?: string | undefined;
  readonly messages: Record<string, unknown>;
  readonly sourceMessages?: Record<string, unknown> | undefined;
  readonly format: TmsFormat;
}

export interface ImportCatalogResult {
  readonly locale?: string | undefined;
  readonly messages: Record<string, unknown>;
}

/** Flatten a nested catalog object or array into dotted key-value string entries. */
export function flattenMessages(
  input: Record<string, unknown>,
  prefix = "",
  out: Record<string, string> = {},
): Record<string, string> {
  for (const [k, v] of Object.entries(input)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out[key] = v;
    } else if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const el = v[i];
        const arrKey = `${key}.${i}`;
        if (typeof el === "string") {
          out[arrKey] = el;
        } else if (el && typeof el === "object") {
          flattenMessages(el as Record<string, unknown>, arrKey, out);
        }
      }
    } else if (v && typeof v === "object") {
      flattenMessages(v as Record<string, unknown>, key, out);
    }
  }
  return out;
}

function sanitizeCatalog(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitizeCatalog);
  if (!isObj(node)) return node;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(node)) {
    if (isSafeKey(k)) {
      out[k] = sanitizeCatalog(node[k]);
    }
  }
  return out;
}

function finalizeUnflatten(node: unknown): unknown {
  if (typeof node !== "object" || node === null || Array.isArray(node)) return node;
  const obj = node as Record<string, unknown>;
  const keys = Object.keys(obj);
  const allIndices = keys.length > 0 && keys.every((k, i) => k === String(i));
  if (allIndices) {
    return keys.map((k) => finalizeUnflatten(obj[k]));
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (isSafeKey(k)) {
      out[k] = finalizeUnflatten(obj[k]);
    }
  }
  return out;
}

/** Reconstruct a nested catalog object (and numeric arrays) from dotted keys safely. */
export function unflattenMessages(flat: Record<string, string>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [fullKey, value] of Object.entries(flat)) {
    const parts = fullKey.split(".");
    if (parts.some((p) => !isSafeKey(p))) continue;
    safeSet(root, parts, value);
  }
  return finalizeUnflatten(root) as Record<string, unknown>;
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
    const ch = val[i]!;
    if (ch === "\\" && i + 1 < val.length) {
      const next = val[++i]!;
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

/** Stateless export of a locale catalog to JSON, Gettext PO, or XLIFF 1.2. */
export function exportCatalog(options: ExportCatalogOptions): string {
  const { locale, defaultLocale = "en", messages, sourceMessages, format } = options;

  if (format === "json") {
    return `${JSON.stringify(messages, null, 2)}\n`;
  }

  const flat = flattenMessages(messages);
  const flatSource = sourceMessages ? flattenMessages(sourceMessages) : undefined;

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
        lines.push(`#. source: ${src.replaceAll("\n", " ")}`);
      }
      lines.push(`msgid "${escapePo(key)}"`);
      lines.push(`msgstr "${escapePo(value)}"`);
      lines.push("");
    }
    return lines.join("\n");
  }

  // XLIFF 1.2 via fast-xml-parser XMLBuilder
  const units = Object.entries(flat).map(([key, value]) => ({
    "@_id": key,
    source: flatSource?.[key] ?? value,
    target: value,
  }));

  return xliffBuilder.build({
    "?xml": { "@_version": "1.0", "@_encoding": "UTF-8" },
    xliff: {
      "@_version": "1.2",
      "@_xmlns": "urn:oasis:names:tc:xliff:document:1.2",
      file: {
        "@_original": "messages",
        "@_source-language": defaultLocale,
        "@_target-language": locale,
        "@_datatype": "plaintext",
        body: units.length ? { "trans-unit": units } : "",
      },
    },
  });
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

  const flush = () => {
    if (!hasEntry) return;
    if (currentId === "") {
      const langMatch = /^Language:\s*([^\n\\]+)/m.exec(currentStr);
      if (langMatch?.[1]) locale = langMatch[1].trim();
    } else {
      flat[currentId] = currentStr;
    }
    currentId = "";
    currentStr = "";
    currentField = undefined;
    hasEntry = false;
  };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      if (!line) flush();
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
    } else if (line.startsWith('"') && currentField) {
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
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (isObj(val) && "#text" in val && typeof val["#text"] === "string") {
    return unescapeXmlEntities(val["#text"]);
  }
  return undefined;
}

function parseXliff(content: string): {
  locale?: string | undefined;
  flat: Record<string, string>;
} {
  const flat: Record<string, string> = {};
  const doc = xliffParser.parse(content) as Record<string, unknown>;
  const xliff = isObj(doc["xliff"]) ? doc["xliff"] : undefined;
  const rawFile = xliff?.["file"];
  const fileNode = Array.isArray(rawFile) ? rawFile[0] : rawFile;
  if (!isObj(fileNode)) return { flat };

  const rawLang = fileNode["@_target-language"];
  const locale = typeof rawLang === "string" && rawLang ? unescapeXmlEntities(rawLang) : undefined;
  const body = isObj(fileNode["body"]) ? fileNode["body"] : undefined;
  const units = Array.isArray(body?.["trans-unit"]) ? body["trans-unit"] : [];

  for (const unit of units) {
    if (!isObj(unit)) continue;
    const rawId = unit["@_id"];
    const id = typeof rawId === "string" ? unescapeXmlEntities(rawId) : "";
    if (!id) continue;
    const val = readXmlText(unit["target"]) ?? readXmlText(unit["source"]) ?? "";
    flat[id] = val;
  }

  return { locale, flat };
}

/** Stateless import of a JSON, Gettext PO, or XLIFF 1.2 catalog back into JS objects. */
export function importCatalog(
  content: string,
  format: TmsFormat,
  options: { readonly unflatten?: boolean | undefined } = {},
): ImportCatalogResult {
  const unflatten = options.unflatten ?? true;

  if (format === "json") {
    const parsed = sanitizeCatalog(JSON.parse(content)) as Record<string, unknown>;
    return { messages: parsed };
  }

  const parsed = format === "po" ? parsePo(content) : parseXliff(content);
  return {
    ...(parsed.locale !== undefined ? { locale: parsed.locale } : {}),
    messages: unflatten
      ? unflattenMessages(parsed.flat)
      : (sanitizeCatalog(parsed.flat) as Record<string, unknown>),
  };
}
