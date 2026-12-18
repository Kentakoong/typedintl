import path from "node:path";
import { RESERVED_WORDS } from "../../reserved-words.js";

const WORD_SPLIT_RE = /[^\p{L}\p{N}_$]+/u;
const LEADING_DIGIT_RE = /^\p{N}/u;
const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/u;
const TS_EXT_RE = /\.[cm]?tsx?$/u;

/** `pages.home-page` → `["pages", "homePage"]`: each dotted segment as one camel-cased word. */
function words(namespace: string): string[] {
  return namespace
    .split(".")
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      const parts = segment.split(WORD_SPLIT_RE).filter((part) => part.length > 0);
      return parts
        .map((part, at) => (at === 0 ? part : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`))
        .join("");
    })
    .filter((word) => word.length > 0);
}

/** `words` joined in camel case, starting lower case. */
function camel(parts: readonly string[]): string {
  const joined = parts
    .map((part, at) => (at === 0 ? part : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`))
    .join("");
  const name = `${joined[0]?.toLowerCase() ?? ""}${joined.slice(1)}`;
  if (name.length === 0) return "messages";
  return LEADING_DIGIT_RE.test(name) ? `ns${name}` : name;
}

/**
 * A binding name for the import of a namespace: its last segment in camel case (`checkout`,
 * `phoneField`), with more segments in front while it clashes (`pagesHome`), then a number.
 *
 * @param namespace - The dotted namespace.
 * @param taken - Names already used in the file.
 * @returns A free identifier.
 */
export function bindingName(namespace: string, taken: ReadonlySet<string>): string {
  const parts = words(namespace);
  const free = (name: string): boolean => !taken.has(name) && !RESERVED_WORDS.has(name);
  for (let count = 1; count <= Math.max(parts.length, 1); count++) {
    const name = camel(parts.slice(-count));
    if (free(name)) return name;
  }
  const base = `${camel(parts)}Messages`;
  if (free(base)) return base;
  for (let suffix = 2; ; suffix++) {
    if (free(`${base}${suffix}`)) return `${base}${suffix}`;
  }
}

/** How a file writes the extension of a relative import: none, `.js` or `.ts`. */
export type ExtensionStyle = "none" | "js" | "ts";

/** The extension style of the relative specifiers in `specifiers`, `none` when they have none. */
export function extensionStyle(specifiers: readonly string[]): ExtensionStyle {
  const relative = specifiers.filter((specifier) => specifier.startsWith("."));
  if (relative.some((specifier) => TS_EXT_RE.test(specifier))) return "ts";
  if (relative.some((specifier) => specifier.endsWith(".js"))) return "js";
  return "none";
}

/**
 * The relative specifier from the file `from` to the module `to`, written in `style`.
 *
 * @param from - Importing file (absolute).
 * @param to - Imported module (absolute).
 * @param style - Extension style of the importer.
 * @returns `./x`, `../a/b.js`, …
 */
export function relativeSpecifier(from: string, to: string, style: ExtensionStyle): string {
  let relative = path.relative(path.dirname(from), to).replaceAll("\\", "/");
  if (!relative.startsWith(".")) relative = `./${relative}`;
  if (style === "ts") return relative;
  const bare = relative.replace(SOURCE_EXT_RE, "");
  return style === "js" ? `${bare}.js` : bare;
}
