import { parseSync, rawTransferSupported, type ParseResult, type ParserOptions } from "oxc-parser";

/**
 * Raw transfer hands the AST over as one buffer instead of a JSON string: the same ESTree, about
 * ten times cheaper to deserialize. It reserves about 6 GiB of virtual memory per thread, which
 * hosts with strict overcommit refuse, so `TYPEDINTL_NO_RAW_TRANSFER=1` turns it off and the first
 * failure turns it off for the rest of the process.
 */
const RAW_TRANSFER: ParserOptions & { readonly experimentalRawTransfer: boolean } = {
  experimentalRawTransfer: true,
};

let rawTransfer: boolean | undefined;

const rawTransferEnabled = (): boolean =>
  (rawTransfer ??= process.env["TYPEDINTL_NO_RAW_TRANSFER"] !== "1" && rawTransferSupported());

/**
 * Parse a module with oxc, using raw transfer where it works and the JSON transfer otherwise. A
 * raw-transfer parse that throws is retried without it.
 *
 * @param file - Path that picks the dialect (`.ts`, `.tsx`, `.js`, ...).
 * @param source - Module source.
 * @returns oxc's parse result (syntax errors are in `errors`, not thrown).
 */
export function parseModule(file: string, source: string): ParseResult {
  if (rawTransferEnabled()) {
    try {
      return parseSync(file, source, RAW_TRANSFER);
    } catch {
      rawTransfer = false;
    }
  }
  return parseSync(file, source);
}
