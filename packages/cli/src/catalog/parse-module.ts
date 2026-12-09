import { parseSync, rawTransferSupported, type ParseResult, type ParserOptions } from "oxc-parser";

type RawTransferOptions = ParserOptions & { readonly experimentalRawTransfer: boolean };

/**
 * Raw transfer hands the AST over as one buffer instead of a JSON string: the same ESTree, about
 * ten times cheaper to deserialize. It reserves about 6 GiB of virtual memory per thread, which
 * hosts with strict overcommit refuse, so `TYPEDINTL_NO_RAW_TRANSFER=1` turns it off and the first
 * failure turns it off for the rest of the process.
 */
const RAW_TRANSFER: RawTransferOptions = { experimentalRawTransfer: true };

let rawTransfer: boolean | undefined;

const rawTransferEnabled = (): boolean =>
  (rawTransfer ??= process.env["TYPEDINTL_NO_RAW_TRANSFER"] !== "1" && rawTransferSupported());

const JS_EXT_RE = /\.[cm]?js$/iu;
const CJS_EXT_RE = /\.cjs$/iu;
const JSX_MODULE: ParserOptions = { lang: "jsx" };
const JSX_COMMONJS: ParserOptions = { lang: "jsx", sourceType: "commonjs" };

/**
 * Parser dialect for `file`. oxc picks it from the extension and parses `.js` / `.mjs` / `.cjs` as
 * plain JavaScript, where JSX is a syntax error that leaves an empty AST. React templates (Next.js,
 * CRA, Vite) put JSX in `.js` files, so those parse as JSX; `.cjs` also allows CommonJS top-level
 * `return`. Other extensions (`.ts`, `.tsx`, `.jsx`, ...) keep oxc's choice (`undefined`).
 */
export function dialectOptions(file: string): ParserOptions | undefined {
  if (!JS_EXT_RE.test(file)) return undefined;
  return CJS_EXT_RE.test(file) ? JSX_COMMONJS : JSX_MODULE;
}

/**
 * Parse a module with oxc, using raw transfer where it works and the JSON transfer otherwise. A
 * raw-transfer parse that throws is retried without it.
 *
 * @param file - Path that picks the dialect (`.ts`, `.tsx`, `.js`, ...); see {@link dialectOptions}.
 * @param source - Module source.
 * @returns oxc's parse result (syntax errors are in `errors`, not thrown).
 */
export function parseModule(file: string, source: string): ParseResult {
  const dialect = dialectOptions(file);
  if (rawTransferEnabled()) {
    try {
      return parseSync(file, source, dialect ? { ...dialect, ...RAW_TRANSFER } : RAW_TRANSFER);
    } catch {
      rawTransfer = false;
    }
  }
  return parseSync(file, source, dialect);
}
