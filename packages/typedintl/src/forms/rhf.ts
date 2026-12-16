import {
  isArr,
  isFn,
  isObj,
  isSafeKey,
  own,
  parseFieldPath,
  remapPath,
  safeSet,
  str,
} from "@typedintl/shared";
import { decodeError, encodeError } from "./codec.js";
import { formatError } from "./format.js";
import { mapStandardIssue } from "./mappers.js";
import { extractPayload } from "./tanstack.js";
import type {
  ApiErrorPayload,
  ApplyRHFErrorsOptions,
  FormTranslator,
  RHFFieldError,
  RHFSetErrorFn,
  StandardSchemaIssue,
  StandardSchemaV1,
  TypedResolverOptions,
  TypedResolverResult,
} from "./types.js";

/** Stands in for the issues of a failed validation that reported none. */
const EMPTY_FAILURE: StandardSchemaIssue = { message: "" };

/** RHF convention for server/form-level errors. */
const ROOT_SERVER_ERROR = "root.serverError";

/** Reads the object at `path` inside an RHF errors tree without following prototype keys. */
function readNested(
  root: Record<string, unknown>,
  path: readonly (string | number)[],
): Record<string, unknown> | undefined {
  let current: unknown = root;
  for (const segment of path) {
    const key = String(segment);
    if (!isSafeKey(key)) return undefined;
    if (Array.isArray(current) && typeof segment === "number") current = current[segment];
    else if (isObj(current)) current = own(current, key);
    else return undefined;
  }
  return isObj(current) ? current : undefined;
}

/** Records another message under `types[error.type]`, promoting a single value to a list. */
function appendType(
  typesMap: Record<string, unknown>,
  error: { type: string; message: string },
): void {
  const previous = own(typesMap, error.type);
  if (typeof previous === "string") {
    typesMap[error.type] = [previous, error.message];
  } else if (isArr(previous)) {
    typesMap[error.type] = [...previous, error.message];
  } else {
    typesMap[error.type] = error.message;
  }
}

/** The error, plus a `types` map seeded with its message when collecting all types. */
function withTypes(
  error: { type: string; message: string },
  collectAllTypes: boolean,
): Record<string, unknown> {
  if (!collectAllTypes || !isSafeKey(error.type)) return error;
  return { ...error, types: { [error.type]: error.message } };
}

/** Writes an error at `path`, merging with parents/children and collecting `types` for `criteriaMode: "all"`. */
function setNested(
  root: Record<string, unknown>,
  path: readonly (string | number)[],
  error: { type: string; message: string },
  collectAllTypes: boolean,
): void {
  if (path.length === 0) {
    root["root"] ??= { type: error.type, message: error.message };
    return;
  }
  for (const segment of path) {
    if (!isSafeKey(String(segment))) return;
  }
  const existing = readNested(root, path);
  if (existing && existing["message"] === undefined && existing["type"] === undefined) {
    // A child error was set first: attach the parent error alongside the children.
    existing["type"] = error.type;
    existing["message"] = error.message;
    if (collectAllTypes && isSafeKey(error.type)) {
      existing["types"] = { [error.type]: error.message };
    }
  } else if (!existing) {
    safeSet(root, path, withTypes(error, collectAllTypes));
  } else if (collectAllTypes && isObj(existing["types"]) && isSafeKey(error.type)) {
    appendType(existing["types"], error);
  }
}

function invokeSetError(
  setError: RHFSetErrorFn,
  name: string,
  error: { type: string; message: string },
): void {
  const callback: unknown = setError;
  if (isFn(callback)) callback(name, error);
}

function invokeTranslator(t: FormTranslator, key: string): string {
  const translate: unknown = t;
  if (!isFn(translate)) return "";
  const result = translate(key);
  return typeof result === "string" ? result : "";
}

/**
 * Standard Schema resolver for React Hook Form with zero `@hookform/resolvers` dependency.
 *
 * @param schema - Any Standard Schema v1 schema (Zod, Valibot, ArkType, ...).
 * @param options - Issue mapping options and an optional translator `t`.
 * @returns An RHF `resolver` function (its result matches RHF's `ResolverResult`, so `useForm`
 *   infers the form values from the schema input and `handleSubmit` values from its output).
 * @example
 * ```ts
 * const form = useForm({ resolver: typedResolver(schema, { t: intl.t }) });
 * ```
 */
export function typedResolver<TInput = unknown, TOutput = TInput>(
  schema: StandardSchemaV1<TInput, TOutput>,
  options?: TypedResolverOptions,
) {
  return async (
    values: TInput,
    _context?: unknown,
    resolverOptions?: { readonly criteriaMode?: "firstError" | "all" | undefined },
  ): Promise<TypedResolverResult<TOutput>> => {
    const result = await schema["~standard"].validate(values);
    if (!("issues" in result) || !result.issues) {
      return { values: result.value, errors: {} };
    }
    // A failure without issues still fails: it becomes a form-level `<prefix>.invalid` error.
    const issues = result.issues.length > 0 ? result.issues : [EMPTY_FAILURE];
    const errors: Record<string, object | undefined> = {};
    const collectAllTypes = resolverOptions?.criteriaMode === "all";
    for (const issue of issues) {
      const mapped = mapStandardIssue(issue, options);
      const message = options?.t ? formatError(mapped, options.t, options) : encodeError(mapped);
      setNested(
        errors,
        parseFieldPath(issue.path),
        { type: mapped.code, message },
        collectAllTypes,
      );
    }
    return { values: {}, errors };
  };
}

/**
 * Apply a single typed or encoded error to a React Hook Form `setError` function.
 *
 * @param setError - RHF `setError`.
 * @param path - Field path as a string or segment array; empty targets the root error.
 * @param error - Typed error, encoded string, translated error or raw schema issue.
 * @param options - `fieldMap`, `rootName`, `prefix` and translator `t`.
 */
export function applyRHFError(
  setError: RHFSetErrorFn,
  path: string | readonly (string | number)[],
  error: unknown,
  options?: ApplyRHFErrorsOptions,
): void {
  const remapped = remapPath(path, "dot", options?.fieldMap);
  const name = remapped.length > 0 ? remapped : (options?.rootName ?? ROOT_SERVER_ERROR);
  let type = "server";
  let message = "";
  if (typeof error === "string") {
    type = decodeError(error)?.code ?? "server";
    message = options?.t ? formatError(error, options.t, options) : error;
  } else if (isObj(error) && error["translated"] === true && typeof error["message"] === "string") {
    message = error["message"];
  } else {
    const mapped = mapStandardIssue(error, options);
    type = mapped.code;
    message = options?.t ? formatError(mapped, options.t, options) : encodeError(mapped);
  }
  invokeSetError(setError, name, { type, message });
}

/**
 * Apply an API error payload to React Hook Form via `setError`.
 *
 * @param setError - RHF `setError`.
 * @param payload - API error payload with field and/or form-level errors.
 * @param options - `fieldMap`, `rootName`, `prefix` and translator `t`.
 * @example
 * ```ts
 * const response = await fetch("/api/signup", { method: "POST", body });
 * if (!response.ok) applyApiErrorsRHF(form.setError, await response.json(), { t: intl.t });
 * ```
 */
export function applyApiErrorsRHF(
  setError: RHFSetErrorFn,
  payload: ApiErrorPayload,
  options?: ApplyRHFErrorsOptions,
): void {
  const { form, fields } = extractPayload(payload, "dot", options);
  for (const [path, error] of Object.entries(fields)) applyRHFError(setError, path, error, options);
  if (form !== undefined) {
    applyRHFError(setError, options?.rootName ?? ROOT_SERVER_ERROR, form, options);
  }
}

/**
 * Alias of {@link applyApiErrorsRHF}, matching the `apply<Library>ApiErrors` naming.
 *
 * @see applyApiErrorsRHF
 */
export const applyRHFApiErrors: typeof applyApiErrorsRHF = applyApiErrorsRHF;

/**
 * Format a React Hook Form `FieldError` (or encoded message) using the active translator.
 *
 * @param fieldError - RHF field error, an encoded string, or nothing.
 * @param t - Translator used for codes.
 * @param options - Issue mapping options (`prefix`).
 * @returns The display message, or `""` when there is no error.
 */
export function formatFieldError(
  fieldError: RHFFieldError | string | undefined,
  t: FormTranslator,
  options?: TypedResolverOptions,
): string {
  if (fieldError == null || fieldError === "") return "";
  if (typeof fieldError === "string") return formatError(fieldError, t, options);
  const message = str(fieldError.message);
  if (message !== undefined && message.length > 0) {
    return formatError(message, t, options);
  }
  if (
    fieldError.message !== undefined &&
    fieldError.message !== null &&
    fieldError.message !== ""
  ) {
    return formatError(fieldError.message, t, options);
  }
  const type = fieldError.type === undefined ? "" : String(fieldError.type);
  return type.length > 0 ? invokeTranslator(t, type) : "";
}
