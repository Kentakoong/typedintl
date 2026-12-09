import { isObj } from "@typedintl/shared";
import type { Problem } from "./client-types.js";
import { ProblemError } from "./problem-error.js";
import { INTERNAL_UNEXPECTED, TRANSPORT_CODES } from "./registry/transport.js";
import { decodedRegistryOf, isMarkedDecoded, wireFormOf } from "./trust.js";

/** Serialized form of a `ProblemError`: a wire problem document. */
export interface SerializedProblemError {
  /** The problem as a wire document; untrusted until an error client decodes it. */
  readonly problem: unknown;
}

const SERVER_ERROR = 500;
const DEFAULT_TYPE_BASE = "urn:typedintl:";

/** What a `ProblemError` nobody can vouch for serializes to. */
const UNEXPECTED = {
  type: DEFAULT_TYPE_BASE + INTERNAL_UNEXPECTED,
  title: TRANSPORT_CODES[INTERNAL_UNEXPECTED].title,
  status: SERVER_ERROR,
  code: INTERNAL_UNEXPECTED,
  retryable: false,
} as const;

/**
 * A decoded problem back as a wire document (its params were decoded by the registry): `type`
 * and `title` from the registry that decoded it. A problem without a code (`unknown`) becomes
 * `type: "about:blank"` without `code`, so it decodes as `unknown` again.
 */
function decodedToWire(problem: Problem): Record<string, unknown> {
  const { code } = problem;
  const registry = decodedRegistryOf(problem);
  const def =
    code !== undefined && registry && Object.hasOwn(registry.codes, code)
      ? registry.codes[code]
      : undefined;
  return {
    type: code === undefined ? "about:blank" : (registry?.typeBase ?? DEFAULT_TYPE_BASE) + code,
    title: def?.title ?? code ?? "Unknown problem",
    ...(problem.status === undefined ? {} : { status: problem.status }),
    ...(code === undefined ? {} : { code }),
    params: problem.params,
    errors: problem.fields.map((field) => ({
      field: field.field,
      code: field.code,
      params: field.params,
    })),
    requestId: problem.requestId,
    supportId: problem.supportId,
    retryable: problem.retryable,
    retryAfter: problem.retryAfterSeconds,
    detail: problem.detail,
  };
}

/** The wire document a `ProblemError` serializes to; never raw server data. */
function serialize(error: ProblemError): SerializedProblemError {
  const render = wireFormOf(error);
  if (render) return { problem: render() };
  const { problem } = error;
  return {
    problem:
      isMarkedDecoded(problem) && "retryable" in problem ? decodedToWire(problem) : UNEXPECTED,
  };
}

function restore(value: unknown): ProblemError {
  return new ProblemError(isObj(value) ? value["problem"] : value);
}

/**
 * Serializer for `ProblemError` across SSR boundaries. Plugs into TanStack Start's
 * `createSerializationAdapter` (`toSerializable` / `fromSerializable`) and any `toJSON` /
 * `fromJSON` based transport (Next server actions, custom loaders).
 *
 * A problem from `problems.problem()` serializes to the same sanitized document `toBody` sends
 * (declared params only, no `detail` unless allowed, `internal.unexpected` when it cannot be
 * encoded); a problem an error client decoded serializes to its decoded fields, with the `type`
 * and `title` of its registry (an `unknown` problem without a code as `type: "about:blank"`, so
 * `known`, `degraded` and `unknown` problems keep their kind); any other `ProblemError`
 * serializes to `internal.unexpected`. Restored errors hold the document as untrusted data:
 * `errors.from(error)` decodes it through the registry again.
 *
 * @example
 * ```ts
 * const adapter = createSerializationAdapter(problemSerializer);
 * ```
 */
export const problemSerializer = {
  key: "typedintl/problem",
  test: (value: unknown): value is ProblemError => value instanceof ProblemError,
  toJSON: serialize,
  fromJSON: restore,
  toSerializable: serialize,
  fromSerializable: restore,
} as const;
