import type { FieldProblem, Problem } from "./client-types.js";

/**
 * Problems and field problems an error client decoded. Only these skip decoding: a body or a
 * `ProblemError` payload shaped like a decoded problem is untrusted data and is decoded again.
 */
const decoded = /* @__PURE__ */ new WeakSet<object>();

/** How `problemSerializer` renders a server `ProblemError`: the sanitized wire document. */
const wireForms = /* @__PURE__ */ new WeakMap<object, () => unknown>();

/**
 * Mark a value as decoded by an error client.
 *
 * @param value - A problem or field problem the decoder built.
 * @returns The same value.
 */
export function markDecoded<TValue extends Problem | FieldProblem>(value: TValue): TValue {
  decoded.add(value);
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
 * Register the wire document a server `ProblemError` serializes to.
 *
 * @param error - The error `problems.problem()` created.
 * @param render - Renders the document `toBody` would send.
 */
export function setWireForm(error: object, render: () => unknown): void {
  wireForms.set(error, render);
}

/**
 * The registered renderer of a server `ProblemError`.
 *
 * @param error - Anything.
 * @returns The renderer, or `undefined` when the error was not created by a problem factory.
 */
export function wireFormOf(error: object): (() => unknown) | undefined {
  return wireForms.get(error);
}
