import type { ErrorClientIssue } from "./client-types.js";
import { guarded } from "./utils.js";

/** The `onIssue` report of a server whose contract differs from the client registry's. */
export type ContractSkewIssue = Extract<ErrorClientIssue, { readonly kind: "contract-skew" }>;

/** What {@link createContractCheck} reads the client's contract from: an error client, or `{ registry }`. */
export interface ContractSource {
  /** The registry; one without a version (a loader's, before it arrives) is not compared. */
  readonly registry: { readonly name: string; readonly version: string };
}

/** Differing contracts a check remembers and reports; a server names one or two. */
const MAX_REPORTED = 16;
/** A header longer than this is not kept: all such values count as one contract. */
const MAX_KEPT_LENGTH = 256;

/**
 * The contract check `client.parse(response)` runs, for code that reads responses itself (axios, a
 * generated API client) and has only the value of the `Typedintl-Contract` header. The returned
 * function compares it with the registry's `name@version` and reports a differing one as
 * `contract-skew`: once for each contract a server names, however many responses carry it, and at
 * most 16 contracts (a header that differs on every response is not a contract). A missing or
 * empty header reports nothing, and neither does a registry loader that has not loaded.
 *
 * Create it once, next to the client: it remembers what it reported.
 *
 * @param source - The error client (or its binding), or `{ registry }` without one.
 * @param onIssue - Called with the skew, usually the client's own `onIssue`. A throw is ignored.
 * @returns The check: call it with each response's header value.
 * @example
 * ```ts
 * const checkContract = createContractCheck(errors, onIssue);
 * axios.interceptors.response.use((response) => {
 *   checkContract(response.headers["typedintl-contract"]);
 *   return response;
 * });
 * ```
 */
export function createContractCheck(
  source: ContractSource,
  onIssue: ((issue: ContractSkewIssue) => void) | undefined,
): (header: string | null | undefined) => void {
  const report = guarded(onIssue);
  const reported = new Set<string>();
  return (header) => {
    // Untyped callers may pass anything (a header list, a number): only text is compared.
    const server = typeof header === "string" ? header.trim() : "";
    const { name, version } = source.registry;
    const client = `${name}@${version}`;
    const key = server.length > MAX_KEPT_LENGTH ? "" : server;
    const { size } = reported;
    if (server === "" || version === "" || server === client || size >= MAX_REPORTED) return;
    if (reported.add(key).size > size) report({ kind: "contract-skew", server, client });
  };
}
