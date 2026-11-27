import { isObj } from "@typedintl/shared";
import type { Problem } from "./client-types.js";
import { ProblemError } from "./problem-error.js";
import { INTERNAL_UNEXPECTED, TRANSPORT_CODES } from "./registry/transport.js";
import { isMarkedDecoded, wireFormOf } from "./trust.js";

/** Serialized form of a `ProblemError`: a wire problem document. */
export interface SerializedProblemError {
  /** The problem as a wire document; untrusted until an error client decodes it. */
  readonly problem: unknown;
}

const SERVER_ERROR = 500;

/** What a `ProblemError` nobody can vouch for serializes to. */
const UNEXPECTED = {
  type: `urn:typedintl:${INTERNAL_UNEXPECTED}`,
  title: TRANSPORT_CODES[INTERNAL_UNEXPECTED].title,
  status: SERVER_ERROR,
  code: INTERNAL_UNEXPECTED,
  retryable: false,
} as const;

/** A decoded problem back as a wire document (its params were decoded by the registry). */
function decodedToWire(problem: Problem): Record<string, unknown> {
  const code = problem.code ?? INTERNAL_UNEXPECTED;
  return {
    type: `urn:typedintl:${code}`,
    title: code,
    ...(problem.status === undefined ? {} : { status: problem.status }),
    ...(problem.code === undefined ? {} : { code: problem.code }),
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
 * encoded); a problem an error client decoded serializes to its decoded fields; any other
 * `ProblemError` serializes to `internal.unexpected`. Restored errors hold the document as
 * untrusted data: `errors.from(error)` decodes it through the registry again.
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
