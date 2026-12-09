import type { FieldProblem, Problem } from "./client-types.js";
import type { ErrorRegistry } from "./registry/types.js";

/**
 * Problems and field problems an error client decoded, with the registry that decoded them. Only
 * these skip decoding: a body or a `ProblemError` payload shaped like a decoded problem is
 * untrusted data and is decoded again.
 */
const decoded = /* @__PURE__ */ new WeakMap<object, ErrorRegistry>();

/**
 * Renders the sanitized wire document of a server `ProblemError`. `quiet` skips the server's
 * side effects (`onInternal` for 5xx and undeclared params), for in-process decoding.
 */
export type WireRender = (quiet?: boolean) => unknown;

/** How a server `ProblemError` renders as a wire document. */
const wireForms = /* @__PURE__ */ new WeakMap<object, WireRender>();

/**
 * Mark a value as decoded by an error client.
 *
 * @param value - A problem or field problem the decoder built.
 * @param registry - The registry that decoded it.
 * @returns The same value.
 */
export function markDecoded<TValue extends Problem | FieldProblem>(
  value: TValue,
  registry: ErrorRegistry,
): TValue {
  decoded.set(value, registry);
  return value;
}

/**
 * `true` for problems and field problems an error client decoded.
 *
 * @param value - Anything.
 * @returns Whether `value` was decoded by an error client.
 */
export function isMarkedDecoded(value: unknown): value is Problem | FieldProblem {
  return typeof value === "object" && value !== null && decoded.has(value);
}

/**
 * The registry that decoded a problem.
 *
 * @param value - A decoded problem.
 * @returns The registry, or `undefined` when no error client decoded `value`.
 */
export function decodedRegistryOf(value: object): ErrorRegistry | undefined {
  return decoded.get(value);
}

/**
 * Register the wire document a server `ProblemError` serializes to.
 *
 * @param error - The error `problems.problem()` created.
 * @param render - Renders the document `toBody` would send.
 */
export function setWireForm(error: object, render: WireRender): void {
  wireForms.set(error, render);
}

/**
 * The registered renderer of a server `ProblemError`.
 *
 * @param error - Anything.
 * @returns The renderer, or `undefined` when the error was not created by a problem factory.
 */
export function wireFormOf(error: object): WireRender | undefined {
  return wireForms.get(error);
}
