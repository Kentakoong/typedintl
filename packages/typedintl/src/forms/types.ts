import type { LookupPath, TranslationFn } from "../core/types.js";

export type FieldPath = readonly (string | number)[];

export type PathStyle = "bracket" | "dot";

export type FieldMap =
  | Readonly<Record<string, string | FieldPath>>
  | ((dotPath: string, bracketPath: string) => string | FieldPath | undefined);

export interface TypedIntlError<
  TCode extends string = string,
  TParams extends Record<string, unknown> | undefined = Record<string, unknown> | undefined,
> {
  readonly code: TCode;
  readonly params?: TParams | undefined;
  readonly message?: string | undefined;
}

export interface TranslatedError {
  readonly message: string;
  readonly translated: true;
}

export interface StandardSchemaPathSegment {
  readonly key: PropertyKey;
}

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | StandardSchemaPathSegment)[] | undefined;
  readonly code?: string | undefined;
  readonly type?: string | undefined;
  readonly kind?: string | undefined;
  readonly params?: Record<string, unknown> | undefined;
}

export interface StandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
      options?: { readonly libraryOptions?: Record<string, unknown> | undefined } | undefined,
    ) =>
      | { readonly value: TOutput; readonly issues?: undefined }
      | { readonly issues: readonly StandardSchemaIssue[] }
      | Promise<
          | { readonly value: TOutput; readonly issues?: undefined }
          | { readonly issues: readonly StandardSchemaIssue[] }
        >;
    readonly types?: { readonly input: TInput; readonly output: TOutput } | undefined;
  };
}

export interface ZodV4IssueLike {
  readonly code?: string | undefined;
  readonly message: string;
  readonly path?: readonly (PropertyKey | StandardSchemaPathSegment)[] | undefined;
  readonly input?: unknown;
  readonly origin?: string | undefined;
  readonly expected?: string | undefined;
  readonly minimum?: number | bigint | undefined;
  readonly maximum?: number | bigint | undefined;
  readonly inclusive?: boolean | undefined;
  readonly exact?: boolean | undefined;
  readonly format?: string | undefined;
  readonly pattern?: string | undefined;
  readonly divisor?: number | undefined;
  readonly keys?: readonly string[] | undefined;
  readonly values?: readonly unknown[] | undefined;
  readonly errors?: readonly (readonly ZodV4IssueLike[])[] | undefined;
  readonly issues?: readonly ZodV4IssueLike[] | undefined;
  readonly params?: Record<string, unknown> | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly includes?: string | undefined;
  readonly algorithm?: string | undefined;
}

export type ZodV4ErrorMap = (issue: {
  readonly code?: string | undefined;
  readonly path?: readonly PropertyKey[] | undefined;
  readonly input?: unknown;
  readonly message?: string | undefined;
  readonly [key: string]: unknown;
}) => { message: string } | string | undefined;

export interface ValibotIssueLike {
  readonly kind: string;
  readonly type: string;
  readonly message: string;
  readonly expected?: string | null | undefined;
  readonly received?: string | undefined;
  readonly requirement?: unknown;
  readonly path?: readonly { readonly key: unknown }[] | undefined;
  readonly issues?: readonly ValibotIssueLike[] | undefined;
}

export type FormTranslator =
  | ((key: never, params?: never) => unknown)
  | TranslationFn<never, string>;

export interface IssueMapOptions {
  readonly prefix?: string | undefined;
}

export interface ErrorMapOptions extends IssueMapOptions {
  readonly t?: FormTranslator | undefined;
}

export interface ApiFieldErrorInput {
  readonly path?: string | readonly (PropertyKey | StandardSchemaPathSegment)[] | undefined;
  readonly bracketPath?: string | undefined;
  readonly dotPath?: string | undefined;
  readonly code?: string | undefined;
  readonly key?: string | undefined;
  readonly params?: Record<string, unknown> | undefined;
  readonly message?: string | undefined;
  readonly translated?: boolean | undefined;
}

export interface ApiErrorPayload {
  readonly code?: string | undefined;
  readonly key?: string | undefined;
  readonly params?: Record<string, unknown> | undefined;
  readonly message?: string | undefined;
  readonly translated?: boolean | undefined;
  readonly form?: unknown;
  readonly fields?: readonly ApiFieldErrorInput[] | Readonly<Record<string, unknown>> | undefined;
  readonly issues?: readonly StandardSchemaIssue[] | undefined;
}

export interface TanStackErrorMap {
  readonly form?: unknown;
  readonly fields: Record<string, unknown>;
}

export interface TanStackFormLike {
  setErrorMap(errorMap: {
    readonly onServer?: TanStackErrorMap | undefined;
    readonly onSubmit?: TanStackErrorMap | undefined;
  }): void;
}

export interface ServerValidateOptions {
  readonly fieldMap?: FieldMap | undefined;
}

export interface ApplyApiErrorsOptions extends ServerValidateOptions {
  readonly channel?: "onServer" | "onSubmit" | undefined;
}

export interface RHFFieldError {
  readonly type?: string | undefined;
  readonly message?: unknown;
  readonly types?: Record<string, unknown> | undefined;
}

export type RHFSetErrorFn = (
  name: never,
  error: { type?: string; message?: string; types?: Record<string, string | string[]> },
  options?: { shouldFocus?: boolean },
) => void;

export interface TypedResolverOptions extends IssueMapOptions {
  readonly t?: FormTranslator | undefined;
}

export interface ApplyRHFErrorsOptions extends TypedResolverOptions {
  readonly fieldMap?: FieldMap | undefined;
  readonly rootName?: string | undefined;
}

export type CatalogCode<TCatalog, K extends string> =
  LookupPath<TCatalog, K> extends string ? K : never;
