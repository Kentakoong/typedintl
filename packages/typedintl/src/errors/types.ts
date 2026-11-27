import type { IntlInstance, LookupPath, ParseSimpleParams } from "../core/types.js";

export type FieldPath = readonly (string | number)[];

export interface NormalizedFieldError {
  readonly path: FieldPath;
  readonly code?: string | undefined;
  readonly message?: string | undefined;
  readonly params?: Record<string, unknown> | undefined;
}

export interface NormalizedError {
  readonly code?: string | undefined;
  readonly domain?: string | undefined;
  readonly status?: number | undefined;
  readonly params?: Record<string, unknown> | undefined;
  readonly fields?: readonly NormalizedFieldError[] | undefined;
  readonly serverMessage?: string | undefined;
  readonly requestId?: string | undefined;
  readonly supportId?: string | undefined;
}

export interface ErrorWireAdapter<TInput = unknown> {
  readonly name?: string | undefined;
  parse(this: void, rawError: TInput): NormalizedError | undefined;
}

export type ParamFormatterFn = (
  value: unknown,
  locale: string,
  params: Record<string, unknown>,
) => unknown;

export type ParamFormatters = Readonly<Record<string, ParamFormatterFn>>;

export type ErrorResolverIssue =
  | {
      readonly kind: "missing-param";
      readonly key: string;
      readonly param: string;
      readonly code?: string | undefined;
    }
  | {
      readonly kind: "missing-translation";
      readonly code: string;
      readonly fallbackKey: string;
    }
  | {
      readonly kind: "unrecognized-error";
      readonly rawError: unknown;
    };

export interface ResolvedFieldError {
  readonly path: FieldPath;
  readonly dotPath: string;
  readonly bracketPath: string;
  readonly label?: string | undefined;
  readonly code?: string | undefined;
  readonly message: string;
  readonly key: string;
}

export interface ResolvedError {
  readonly message: string;
  readonly code: string;
  readonly key: string;
  readonly status?: number | undefined;
  readonly requestId?: string | undefined;
  readonly supportId?: string | undefined;
  readonly fields: readonly ResolvedFieldError[];
}

export interface ToastError {
  readonly message: string;
  readonly code: string;
  readonly key: string;
  readonly status?: number | undefined;
  readonly requestId?: string | undefined;
  readonly supportId?: string | undefined;
  readonly field?: ResolvedFieldError | undefined;
}

export interface CreateErrorResolverOptions<
  TCatalog = Record<string, unknown>,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
> {
  readonly intl: IntlInstance<TCatalog, TLocale, TSyntaxId>;
  readonly adapters: readonly ErrorWireAdapter<never>[];
  readonly namespace?: string | undefined;
  readonly allowServerMessage?: boolean | undefined;
  readonly onIssue?: ((issue: ErrorResolverIssue) => void) | undefined;
  readonly paramFormatters?: ParamFormatters | undefined;
  readonly contextParams?:
    | Readonly<Record<string, unknown>>
    | ((error: NormalizedError) => Readonly<Record<string, unknown>> | undefined)
    | undefined;
}

export interface ErrorResolver {
  resolve(rawError: unknown): ResolvedError;
  resolveFields(rawError: unknown): readonly ResolvedFieldError[];
  toToastError(rawError: unknown): ToastError;
}

type NormalizeSep<S extends string> = S extends `${infer A}:${infer B}`
  ? NormalizeSep<`${A}.${B}`>
  : S extends `${infer A}/${infer B}`
    ? NormalizeSep<`${A}.${B}`>
    : S;

type LookupErrorTemplate<TRoot, K extends string> =
  LookupPath<TRoot, NormalizeSep<K>> extends infer R
    ? R extends string
      ? R
      : LookupPath<TRoot, Lowercase<NormalizeSep<K>>> extends infer R2
        ? R2 extends string
          ? R2
          : never
        : never
    : never;

type ExpectedPlaceholderKeys<TTemplate extends string> = string extends TTemplate
  ? never
  : keyof ParseSimpleParams<TTemplate> & string;

type ContractKeys<TContract> = [TContract] extends [never]
  ? never
  : [TContract] extends [undefined]
    ? never
    : TContract extends string
      ? ExpectedPlaceholderKeys<TContract>
      : TContract extends Record<string, unknown>
        ? keyof TContract & string
        : never;

type CheckCodeEntry<TRoot, K extends string, TContract> =
  LookupErrorTemplate<TRoot, K> extends infer TTemplate extends string
    ? [TTemplate] extends [never]
      ? `Missing translation for error code "${K}"`
      : Exclude<ExpectedPlaceholderKeys<TTemplate>, ContractKeys<TContract>> extends infer TBad
        ? [TBad] extends [never]
          ? true
          : `Invalid placeholder "${TBad & string}" for error code "${K}"`
        : never
    : `Missing translation for error code "${K}"`;

type CollectErrorIssues<TRoot, TMessages> = TMessages extends string
  ? {
      [K in TMessages]: [LookupErrorTemplate<TRoot, K>] extends [never]
        ? `Missing translation for error code "${K}"`
        : never;
    }[TMessages]
  : TMessages extends Record<string, unknown>
    ? {
        [K in keyof TMessages & string]: CheckCodeEntry<TRoot, K, TMessages[K]> extends true
          ? never
          : CheckCodeEntry<TRoot, K, TMessages[K]>;
      }[keyof TMessages & string]
    : "Invalid TMessages contract";

export type VerifyErrorMessages<TCatalog, TMessages, TPrefix extends string = "errors"> =
  CollectErrorIssues<LookupPath<TCatalog, TPrefix>, TMessages> extends infer TIssues
    ? [TIssues] extends [never]
      ? true
      : TIssues
    : never;
