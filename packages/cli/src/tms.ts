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
    out[k] = finalizeUnflatten(obj[k]);
  }
  return out;
}

/** Reconstruct a nested catalog object (and numeric arrays) from dotted keys. */
export function unflattenMessages(flat: Record<string, string>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [fullKey, value] of Object.entries(flat)) {
    const parts = fullKey.split(".");
    let curr: Record<string, unknown> = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      const existing = curr[part];
      if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
        curr[part] = {};
      }
      curr = curr[part] as Record<string, unknown>;
    }
    const leaf = parts[parts.length - 1]!;
    curr[leaf] = value;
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

function escapeXml(val: string): string {
  return val
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function unescapeXml(val: string): string {
  return val
    .replaceAll("&apos;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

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

  // XLIFF 1.2
  const units: string[] = [];
  for (const [key, value] of Object.entries(flat)) {
    const src = flatSource?.[key] ?? value;
    units.push(
      [
        `      <trans-unit id="${escapeXml(key)}">`,
        `        <source>${escapeXml(src)}</source>`,
        `        <target>${escapeXml(value)}</target>`,
        `      </trans-unit>`,
      ].join("\n"),
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">',
    `  <file original="messages" source-language="${escapeXml(defaultLocale)}" target-language="${escapeXml(locale)}" datatype="plaintext">`,
    "    <body>",
    ...units,
    "    </body>",
    "  </file>",
    "</xliff>",
    "",
  ].join("\n");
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

function parseXliff(content: string): {
  locale?: string | undefined;
  flat: Record<string, string>;
} {
  const flat: Record<string, string> = {};
  const targetLangMatch = /<file\b[^>]*\btarget-language="([^"]*)"/.exec(content);
  const locale = targetLangMatch?.[1] ? unescapeXml(targetLangMatch[1]) : undefined;

  const unitRe = /<trans-unit\b[^>]*\bid="([^"]*)"[^>]*>([\s\S]*?)<\/trans-unit>/g;
  for (const match of content.matchAll(unitRe)) {
    const id = unescapeXml(match[1] ?? "");
    const body = match[2] ?? "";
    const targetMatch = /<target(?:\s[^>]*)?>([\s\S]*?)<\/target>/.exec(body);
    const sourceMatch = /<source(?:\s[^>]*)?>([\s\S]*?)<\/source>/.exec(body);
    const rawVal = targetMatch?.[1] ?? sourceMatch?.[1] ?? "";
    if (id) flat[id] = unescapeXml(rawVal);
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
    const parsed = JSON.parse(content) as Record<string, unknown>;
    return { messages: parsed };
  }

  const parsed = format === "po" ? parsePo(content) : parseXliff(content);
  return {
    ...(parsed.locale !== undefined ? { locale: parsed.locale } : {}),
    messages: unflatten ? unflattenMessages(parsed.flat) : parsed.flat,
  };
}
