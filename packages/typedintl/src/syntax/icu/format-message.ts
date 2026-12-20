import { primitiveStr } from "@typedintl/shared";
import { escapeParams } from "../../core/escape.js";
import type { ParamsArgs, SyntaxAdapter } from "../../core/types.js";
import type { ParseICUParams } from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** Options of `formatMessage`. */
export interface FormatMessageOptions {
  /** IANA time zone of dates in the message (`{d, date}`); the host's zone when unset. */
  readonly timeZone?: string | undefined;
  /**
   * Escapes `&`, `<`, `>`, `"` and `'` in every string value, for a message that becomes an HTML
   * string (an email, a PDF). The message text itself is left as it is.
   *
   * @default false
   */
  readonly escape?: boolean | undefined;
}

/**
 * The arguments after the message: its values (`undefined` for a message without arguments,
 * required when it has some), the locale, and options.
 */
type FormatMessageArgs<TParams> = [
  values: ParamsArgs<TParams> extends []
    ? undefined
    : ParamsArgs<TParams> extends [params: infer TRequired]
      ? TRequired
      : TParams | undefined,
  locale: string,
  options?: FormatMessageOptions,
];

/**
 * Formats one ICU message in one locale, outside any instance: a catalog's text from
 * `bundledWords()` or `defaultWords()`, on an error page, in a Worker, a PDF or an email.
 * Plurals, selects, numbers, dates and `'` quoting work as in `t()`, and the values are typed
 * from the message. Tag renderers must return strings: the result is one string.
 */
export type FormatMessage = <const TMessage extends string>(
  message: TMessage,
  ...args: FormatMessageArgs<ParseICUParams<TMessage>>
) => string;

/**
 * `formatMessage` over `syntax`. Never throws: a message the syntax cannot format is returned as
 * it is (with a warning in development).
 *
 * @internal
 */
export function formatMessageWith(syntax: SyntaxAdapter): FormatMessage {
  const format = (
    message: string,
    values: Readonly<Record<string, unknown>> | undefined,
    locale: string,
    options?: FormatMessageOptions,
  ): string => {
    try {
      const params = options?.escape === true && values ? escapeParams(values) : values;
      const timeZone = options?.timeZone;
      const out = syntax.format(
        message,
        params,
        locale,
        timeZone === undefined ? undefined : { timeZone },
      );
      // A renderer that returned something other than a string: its text, joined.
      return typeof out === "string" ? out : out.map((part) => primitiveStr(part) ?? "").join("");
    } catch (error) {
      // The guard of the development param check (`createFormats`, core/intl.ts): a Vite dev
      // browser warns too, Deno never reads its environment, and production builds drop it.
      if (
        ((typeof process === "object" && typeof Deno !== "object") ||
          typeof __TYPEDINTL_DEV__ === "boolean") &&
        process.env.NODE_ENV !== "production"
      ) {
        console.warn(
          error instanceof Error && error.name === "ICUNotCompiledError"
            ? `[typedintl] formatMessage: "${message}" is not a compiled catalog message (under the build plugins, pass a catalog's text)`
            : `[typedintl] formatMessage could not format "${message}":`,
          error,
        );
      }
      return message;
    }
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The values a message needs are typed by `FormatMessage`
  return format as FormatMessage;
}
