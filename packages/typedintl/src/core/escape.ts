import type { SyntaxAdapter } from "./types.js";

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const HTML_SPECIAL_RE = /[&<>"']/gu;

/**
 * A copy of `params` with `&`, `<`, `>`, `"` and `'` escaped in every string value. Numbers,
 * dates and tag renderers are kept as they are.
 *
 * @internal
 */
export function escapeParams(params: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(params)) {
    // A `__proto__` argument would set the copy's prototype: no message names one.
    if (name === "__proto__") continue;
    const value = params[name];
    out[name] =
      typeof value === "string"
        ? value.replaceAll(HTML_SPECIAL_RE, (char: string) => HTML_ESCAPES[char] ?? char)
        : value;
  }
  return out;
}

/**
 * `syntax`, escaping every string argument for HTML (`&`, `<`, `>`, `"`, `'`) before it formats:
 * for an instance whose messages become HTML strings (emails, PDFs, `innerHTML`). The message
 * text itself is trusted and left as it is. Don't use it where the output is text or React nodes,
 * which escape on their own (the text would show `&amp;`). A `select` value is escaped too, so
 * its cases must not depend on those characters.
 *
 * @param syntax - The syntax to wrap (`simpleSyntax`, `icuSyntax`, ...).
 * @returns The same syntax (same id and param types), escaping arguments.
 * @example
 * ```ts
 * import { createIntl, escapingSyntax, simpleSyntax } from "@typedintl/core";
 *
 * const emails = createIntl({ defaultLocale: "en", locales: { en }, syntax: escapingSyntax(simpleSyntax) });
 * emails.t("welcome", { name: "<script>" }); // "Welcome, &lt;script&gt;"
 * ```
 */
export function escapingSyntax<TId extends string>(syntax: SyntaxAdapter<TId>): SyntaxAdapter<TId> {
  const escaping: SyntaxAdapter<TId> = {
    ...syntax,
    format: (template, params, locale, context) =>
      syntax.format(template, params && escapeParams(params), locale, context),
  };
  if (syntax.formatToParts !== undefined) {
    escaping.formatToParts = (template, params, locale, context) =>
      syntax.formatToParts?.(template, params && escapeParams(params), locale, context) ?? [];
  }
  return escaping;
}
