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
  StandardSchemaV1,
  TypedResolverOptions,
} from "./types.js";

function readNested(
  root: Record<string, unknown>,
  path: readonly (string | number)[],
): Record<string, unknown> | undefined {
  let cur: unknown = root;
  for (const seg of path) {
    const key = String(seg);
    if (!isSafeKey(key)) return undefined;
    if (Array.isArray(cur) && typeof seg === "number") cur = cur[seg];
    else if (isObj(cur)) cur = own(cur, key);
    else return undefined;
  }
  return isObj(cur) ? cur : undefined;
}

function setNested(
  root: Record<string, unknown>,
  path: readonly (string | number)[],
  err: { type: string; message: string },
  all: boolean,
): void {
  if (path.length === 0) {
    root["root"] ??= { type: err.type, message: err.message };
    return;
  }
  for (const seg of path) {
    if (!isSafeKey(String(seg))) return;
  }
  const existing = readNested(root, path);
  if (!existing) {
    const entry = all && isSafeKey(err.type) ? { ...err, types: { [err.type]: err.message } } : err;
    safeSet(root, path, entry);
  } else if (all && isObj(existing["types"]) && isSafeKey(err.type)) {
    const typesMap = existing["types"];
    const prev = own(typesMap, err.type);
    if (typeof prev === "string") {
      typesMap[err.type] = [prev, err.message];
    } else if (isArr(prev)) {
      typesMap[err.type] = [...prev, err.message];
    } else {
      typesMap[err.type] = err.message;
    }
  }
}

function invokeSetError(
  setError: RHFSetErrorFn,
  name: string,
  error: { type: string; message: string },
): void {
  const fn: unknown = setError;
  if (isFn(fn)) fn(name, error);
}

function invokeTranslator(t: FormTranslator, key: string): string {
  const fn: unknown = t;
  if (!isFn(fn)) return "";
  const out = fn(key);
  return typeof out === "string" ? out : "";
}

/** Standard Schema resolver for React Hook Form with zero `@hookform/resolvers` dependency. */
export function typedResolver<TInput = unknown, TOutput = TInput>(
  schema: StandardSchemaV1<TInput, TOutput>,
  opts?: TypedResolverOptions,
) {
  return async (
    values: TInput,
    _context?: unknown,
    options?: { readonly criteriaMode?: "firstError" | "all" | undefined },
  ): Promise<{ values: TOutput | Record<string, never>; errors: Record<string, unknown> }> => {
    const res = await schema["~standard"].validate(values);
    if (!("issues" in res) || !res.issues) {
      return { values: res.value, errors: {} };
    }
    if (res.issues.length === 0) {
      return { values: {}, errors: {} };
    }
    const errors: Record<string, unknown> = {};
    const all = options?.criteriaMode === "all";
    for (const issue of res.issues) {
      const ti = mapStandardIssue(issue, opts);
      const message = opts?.t ? formatError(ti, opts.t, opts) : encodeError(ti);
      setNested(errors, parseFieldPath(issue.path), { type: ti.code, message }, all);
    }
    return { values: {}, errors };
  };
}

/** Apply a single typed or encoded error to a React Hook Form `setError` function. */
export function applyRHFError(
  setError: RHFSetErrorFn,
  path: string | readonly (string | number)[],
  error: unknown,
  opts?: ApplyRHFErrorsOptions,
): void {
  const remapped = remapPath(path, "dot", opts?.fieldMap);
  const name = remapped.length > 0 ? remapped : (opts?.rootName ?? "root");
  let type = "server";
  let message = "";
  if (typeof error === "string") {
    type = decodeError(error)?.code ?? "server";
    message = opts?.t ? formatError(error, opts.t, opts) : error;
  } else if (isObj(error) && error["translated"] === true && typeof error["message"] === "string") {
    message = error["message"];
  } else {
    const ti = mapStandardIssue(error, opts);
    type = ti.code;
    message = opts?.t ? formatError(ti, opts.t, opts) : encodeError(ti);
  }
  invokeSetError(setError, name, { type, message });
}

/** Apply an API error payload to React Hook Form via `setError`. */
export function applyApiErrorsRHF(
  setError: RHFSetErrorFn,
  payload: ApiErrorPayload,
  opts?: ApplyRHFErrorsOptions,
): void {
  const { form, fields } = extractPayload(payload, "dot", opts);
  for (const [k, v] of Object.entries(fields)) applyRHFError(setError, k, v, opts);
  if (form !== undefined) applyRHFError(setError, opts?.rootName ?? "root", form, opts);
}

/** Format a React Hook Form `FieldError` (or encoded message) using the active translator. */
export function formatFieldError(
  fieldError: RHFFieldError | string | undefined,
  t: FormTranslator,
  opts?: TypedResolverOptions,
): string {
  if (fieldError == null || fieldError === "") return "";
  if (typeof fieldError === "string") return formatError(fieldError, t, opts);
  const msg = str(fieldError.message);
  if (msg !== undefined && msg.length > 0) {
    return formatError(msg, t, opts);
  }
  if (
    fieldError.message !== undefined &&
    fieldError.message !== null &&
    fieldError.message !== ""
  ) {
    return formatError(fieldError.message, t, opts);
  }
  return fieldError.type !== undefined && fieldError.type.length > 0
    ? invokeTranslator(t, fieldError.type)
    : "";
}
