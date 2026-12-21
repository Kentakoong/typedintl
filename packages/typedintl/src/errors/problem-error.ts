import { isObj } from "@typedintl/shared";

/** A field-level error inside a problem, as raised on the server. */
export interface ServerFieldProblem<
  TCode extends string = string,
  TParams = Readonly<Record<string, unknown>>,
> {
  /** Client dot path, e.g. `items.0.quantity`. */
  readonly field: string;
  /** Registry code. */
  readonly code: TCode;
  /** Params of the code. */
  readonly params: TParams;
}

/** A problem raised on the server, before it becomes a wire document. */
export interface ServerProblem<
  TCode extends string = string,
  TParams = Readonly<Record<string, unknown>>,
> {
  /** Registry code. */
  readonly code: TCode;
  /** Params of the code. */
  readonly params: TParams;
  /** Field-level errors (`errors[]` on the wire). */
  readonly fields: readonly ServerFieldProblem[];
  /** Server text; only sent when the code has `safeDetails` and the status is below 500. */
  readonly detail?: string | undefined;
  /** Seconds before a retry may succeed (`retryAfter` plus a `Retry-After` header). */
  readonly retryAfter?: number | undefined;
}

/** One `errors[]` entry of a wire problem document. */
export interface WireFieldError {
  /** Client dot path. */
  readonly field: string;
  /** Registry code. */
  readonly code: string;
  /** Params of the code. */
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

/** The wire document (`application/problem+json`, profile `typedintl-problem/1`). */
export interface ProblemDocument {
  /** `typeBase + code`. */
  readonly type: string;
  /** Developer-facing English title, or a localized one when the server localizes. */
  readonly title: string;
  /** HTTP status. */
  readonly status: number;
  /**
   * `urn:typedintl:<contract>:request:<requestId>` (both parts percent-encoded) when a request id
   * is known; always set on 5xx.
   */
  readonly instance?: string | undefined;
  /** Registry code. */
  readonly code: string;
  /** Params of the code (omitted when empty, unless `createProblems`' `emptyMembers` is set). */
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  /** Field-level errors. */
  readonly errors?: readonly WireFieldError[] | undefined;
  /** Request correlation id. */
  readonly requestId?: string | undefined;
  /** Whether retrying may succeed. */
  readonly retryable: boolean;
  /** Seconds before retrying (`null` when unknown, with `createProblems`' `emptyMembers`). */
  readonly retryAfter?: number | null | undefined;
  /** Safe server text or a localized message. */
  readonly detail?: string | undefined;
}

function messageOf(problem: unknown): string {
  if (isObj(problem) && typeof problem["code"] === "string") return problem["code"];
  return "Problem";
}

/**
 * The throwable form of a problem. Servers throw the result of `problems.problem()`; clients get
 * one from `errorClient.throwIfProblem()` with the decoded problem in `problem`.
 *
 * @example
 * ```ts
 * throw problems.problem("auth.email_taken", { email });
 * ```
 */
export class ProblemError<TProblem = unknown> extends Error {
  /** The problem: a `ServerProblem` on the server, a decoded `Problem` on the client. */
  readonly problem: TProblem;

  /**
   * @param problem - The problem payload.
   * @param options - Optional `cause` (logged, never sent).
   */
  constructor(problem: TProblem, options?: { readonly cause?: unknown }) {
    super(messageOf(problem), options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ProblemError";
    this.problem = problem;
  }
}
