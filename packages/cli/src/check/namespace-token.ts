/**
 * A key prefix that stands for an imported namespace until `check` resolves the import. The
 * scanner sees one file at a time and cannot tell which catalog module `import checkout from
 * "./en"` is, so a translator bound to `useTranslations(checkout)` gets this prefix; `check` maps
 * it to the namespace's prefix in the merged catalog. It holds the importing file, so a prefix an
 * encoder carries into another file still resolves against the right directory, and no `.`, so
 * keys join onto it as onto any prefix.
 */
const MARK = "\u0000";
const SEPARATOR = "\u0001";
const DOT = "\u0002";

/**
 * The prefix of the namespace `source` names, imported by `file`.
 *
 * @param file - The importing file, relative to the project root.
 * @param source - The import's module specifier.
 * @returns The prefix.
 */
export function namespaceToken(file: string, source: string): string {
  return `${MARK}${file.replaceAll(".", DOT)}${SEPARATOR}${source.replaceAll(".", DOT)}${MARK}`;
}

/** Whether `key` starts with a {@link namespaceToken}. */
export const hasNamespaceToken = (key: string): boolean => key.startsWith(MARK);

/** The import a key's {@link namespaceToken} names, and the rest of the key after it. */
export interface NamespaceTokenKey {
  /** The importing file. */
  readonly file: string;
  /** The module specifier. */
  readonly source: string;
  /** The token itself. */
  readonly token: string;
  /** What follows the token: `""`, or `.` and a key. */
  readonly rest: string;
}

/**
 * Split a key that starts with a {@link namespaceToken}.
 *
 * @param key - A key, maybe with a token.
 * @returns The token's parts, or `undefined` when `key` has none.
 */
export function parseNamespaceToken(key: string): NamespaceTokenKey | undefined {
  if (!key.startsWith(MARK)) return undefined;
  const end = key.indexOf(MARK, 1);
  const separator = key.indexOf(SEPARATOR, 1);
  if (end === -1 || separator === -1 || separator > end) return undefined;
  return {
    file: key.slice(1, separator).replaceAll(DOT, "."),
    source: key.slice(separator + 1, end).replaceAll(DOT, "."),
    token: key.slice(0, end + 1),
    rest: key.slice(end + 1),
  };
}

/**
 * `rest` (as {@link NamespaceTokenKey.rest}) joined onto the namespace's real prefix.
 *
 * @param prefix - The namespace's prefix in the merged catalog (`""` for a whole-locale file).
 * @param rest - The rest of the key.
 * @returns The key.
 */
export const joinNamespaceKey = (prefix: string, rest: string): string =>
  prefix.length === 0 ? rest.slice(1) : `${prefix}${rest}`;
