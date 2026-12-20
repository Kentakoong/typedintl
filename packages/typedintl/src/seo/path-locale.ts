// Browser-safe path reading, shared by the server's routing (`@typedintl/core/server`) and the
// route helpers (`@typedintl/core/seo`): no `node:` import.

/**
 * An escape of an RFC 3986 unreserved character: `-`, `.`, a digit, a letter, `_` or `~`. Each
 * means the character itself (RFC 3986 §6.2.2.2: `/%65n` is `/en`).
 */
const UNRESERVED_ESCAPE_RE = /%(?:2[de]|3\d|[46][1-9a-f]|[57][\da]|5f|7e)/giu;

/**
 * `path` with the escapes of unreserved characters decoded. Every other escape stays as written,
 * so `%2F` never becomes a separator.
 */
export const decodeUnreserved = (path: string): string =>
  path.replaceAll(UNRESERVED_ESCAPE_RE, (escape) => decodeURIComponent(escape));
