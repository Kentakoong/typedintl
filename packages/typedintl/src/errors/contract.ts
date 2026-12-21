import { isObj } from "@typedintl/shared";
import { REGISTRY_BRAND } from "./registry-brand.js";
import { TRANSPORT_CODES, TRANSPORT_DOMAINS, type TransportCodes } from "./registry/transport.js";
import type {
  CodeDef,
  CodesRecord,
  ContextRecord,
  DomainDef,
  EnumsRecord,
  ErrorRegistry,
  RegistryInput,
  RetiredCode,
} from "./registry/types.js";
import {
  DEFAULT_SURFACES,
  throwIfInvalid,
  validateRegistry,
  type RegistryIssue,
} from "./registry/validate.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

type Flatten<TType> = { [TKey in keyof TType]: TType[TKey] };
// oxlint-disable-next-line typescript/no-generated-empty-object-type -- Neutral element of the code/enum intersections below.
type Empty = Record<never, never>;

type OmitKeys<TType, TKey> = {
  [TProp in keyof TType as TProp extends TKey ? never : TProp]: TType[TProp];
};
type FieldOf<TRegistry, TField extends "codes" | "enums" | "context"> = TRegistry extends {
  readonly [TProp in TField]: infer TValue;
}
  ? TValue
  : Empty;

/**
 * Codes or enums of the `extends` parents; the first parent defining a name wins, as at runtime
 * (parents that define it differently are reported by the development-time validation).
 */
type ExtendsField<
  TExtends,
  TField extends "codes" | "enums" | "context",
> = TExtends extends readonly [infer THead, ...infer Rest]
  ? FieldOf<THead, TField> & OmitKeys<ExtendsField<Rest, TField>, keyof FieldOf<THead, TField>>
  : Empty;

type ExtendsOf<TRegistry> = TRegistry extends { readonly extends: infer TExtends } ? TExtends : [];
type OwnEnums<TRegistry> = TRegistry extends { readonly enums: infer TExtends } ? TExtends : Empty;
type OwnContext<TRegistry> = TRegistry extends { readonly context: infer TContext }
  ? TContext
  : Empty;

/** Codes of `defineErrors(TRegistry)`: own codes, then `extends` codes, then transport codes. */
export type MergedCodes<TRegistry extends RegistryInput> = Flatten<
  TRegistry["codes"] &
    OmitKeys<ExtendsField<ExtendsOf<TRegistry>, "codes">, keyof TRegistry["codes"]> &
    OmitKeys<
      TransportCodes,
      keyof TRegistry["codes"] | keyof ExtendsField<ExtendsOf<TRegistry>, "codes">
    >
>;

/** Enums of `defineErrors(TRegistry)`: own enums plus `extends` enums. */
export type MergedEnums<TRegistry extends RegistryInput> = Flatten<
  OwnEnums<TRegistry> &
    OmitKeys<ExtendsField<ExtendsOf<TRegistry>, "enums">, keyof OwnEnums<TRegistry>>
>;

/** Context params of `defineErrors(TRegistry)`: own context params plus those of `extends`. */
export type MergedContext<TRegistry extends RegistryInput> = Flatten<
  OwnContext<TRegistry> &
    OmitKeys<ExtendsField<ExtendsOf<TRegistry>, "context">, keyof OwnContext<TRegistry>>
>;

type DefaultSurface = "toast" | "field" | "form" | "screen";
type SurfacesOf<TRegistry, TFallback> = TRegistry extends {
  readonly surfaces: readonly (infer TSurface extends string)[];
}
  ? TSurface
  : TFallback;

/** Surfaces of `defineErrors(TRegistry)`: its own (else the default set) plus those of `extends`. */
export type MergedSurfaces<TRegistry extends RegistryInput> =
  | SurfacesOf<TRegistry, DefaultSurface>
  | SurfacesOf<ExtendsOf<TRegistry>[number], never>;

/** `extensions` of a registry input or registry, kept literal (`as const`), else nothing. */
type OwnExtensionsOf<TRegistry> = TRegistry extends {
  readonly extensions: infer TExtensions extends Readonly<Record<string, unknown>>;
}
  ? { readonly extensions: TExtensions }
  : unknown;

/**
 * `extensions` of a registry input as written, else those of its one parent (a client registry
 * wrapping a pulled one keeps them, as `buildRegistry` does), else nothing.
 */
type ExtensionsOf<TRegistry> = TRegistry extends { readonly extensions: object }
  ? OwnExtensionsOf<TRegistry>
  : TRegistry extends { readonly extends: readonly [infer TParent] }
    ? OwnExtensionsOf<TParent>
    : unknown;

/** Registry type produced by `defineErrors(TRegistry)`. */
export type DefinedRegistry<TRegistry extends RegistryInput> = ErrorRegistry<
  MergedCodes<TRegistry> extends CodesRecord ? MergedCodes<TRegistry> : CodesRecord,
  MergedEnums<TRegistry> extends EnumsRecord ? MergedEnums<TRegistry> : EnumsRecord,
  MergedSurfaces<TRegistry>,
  MergedContext<TRegistry> extends ContextRecord ? MergedContext<TRegistry> : ContextRecord
> &
  ExtensionsOf<TRegistry>;

type DomainId<TDomain> = TDomain extends string
  ? TDomain
  : TDomain extends { readonly id: infer TId extends string }
    ? TId
    : never;
type FirstSegment<TCode> = TCode extends `${infer Head}.${string}` ? Head : never;
type DeclaredDomains<TRegistry extends RegistryInput> =
  | DomainId<TRegistry["domains"][number]>
  | FirstSegment<keyof ExtendsField<ExtendsOf<TRegistry>, "codes">>
  | (typeof TRANSPORT_DOMAINS)[number]["id"];

type ReservedSegment = "enums" | "generic" | "support" | "fields";
type BadChar = " " | "-" | "/" | ":" | "@" | "#" | "$" | "*" | "+" | "," | "'" | '"';
// prettier-ignore
type LowerLetter = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m"
  | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z";
/** `true` when a dot-separated segment of `TCode` does not start with a lowercase letter. */
type HasBadSegment<TCode extends string> = TCode extends `${infer Head}.${infer Rest}`
  ? Head extends `${LowerLetter}${string}`
    ? HasBadSegment<Rest>
    : true
  : TCode extends `${LowerLetter}${string}`
    ? false
    : true;
type Retired<TRegistry> = TRegistry extends { readonly retired: readonly (infer TExtends)[] }
  ? TExtends extends { readonly code: infer TCode extends string }
    ? TCode
    : never
  : never;

/**
 * Type-level naming issue of code `TKey`, or `never`. Characters outside `[a-z0-9_]` that are not
 * in `BadChar` and the no-prefix rule are runtime/CLI only (`validateRegistry`).
 */
type CodeIssue<TKey extends string, TDomain extends string, Ret extends string> = TKey extends Ret
  ? `[typedintl] code "${TKey}" is retired and can never be redefined`
  : TKey extends Lowercase<TKey>
    ? TKey extends `${infer Head}.${infer Rest}`
      ? Head extends ReservedSegment
        ? `[typedintl] code "${TKey}": "${Head}" is reserved for catalog sections`
        : Head extends TDomain
          ? Rest extends `${string}.${string}.${string}.${string}`
            ? `[typedintl] code "${TKey}" has more than 4 segments`
            : TKey extends `${string}${BadChar}${string}`
              ? `[typedintl] code "${TKey}" must match ^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*){1,3}$`
              : HasBadSegment<TKey> extends true
                ? `[typedintl] code "${TKey}": every segment must start with a lowercase letter`
                : never
          : `[typedintl] code "${TKey}": first segment "${Head}" is not a declared domain`
      : `[typedintl] code "${TKey}" needs 2 to 4 dot-separated segments`
    : `[typedintl] code "${TKey}" must be lowercase`;

/** Params of `TDef` declared as top-level objects. */
type ObjectParams<TDef> = TDef extends { readonly params: infer TParams }
  ? {
      [TName in keyof TParams & string]: TParams[TName] extends { readonly type: "object" }
        ? TName
        : never;
    }[keyof TParams & string]
  : never;

/** Fields of `TDef` the format does not know (`additionalProperties: false`), e.g. `retriable`. */
type UnknownFieldIssue<TKey extends string, TDef> =
  Exclude<keyof TDef, keyof CodeDef> extends infer TName extends string
    ? TName extends unknown
      ? `[typedintl] code "${TKey}": unknown field "${TName}"`
      : never
    : never;

/** Type-level definition issues of code `TKey`: status, surface, top-level objects, unknown fields. */
type DefIssue<TKey extends string, TDef, TSurface extends string> =
  | UnknownFieldIssue<TKey, TDef>
  | (TDef extends { readonly status: number }
      ? never
      : TDef extends { readonly origin: "client" }
        ? never
        : `[typedintl] code "${TKey}" needs a status (required unless origin is "client")`)
  | (TDef extends { readonly surface: infer TValue extends string }
      ? TValue extends TSurface
        ? never
        : `[typedintl] code "${TKey}": surface "${TValue}" is not one of the registry surfaces`
      : never)
  | (ObjectParams<TDef> extends infer TName extends string
      ? TName extends unknown
        ? `[typedintl] code "${TKey}": param "${TName}" is an object; objects are only allowed as list items`
        : never
      : never);

type CodeIssues<TRegistry extends RegistryInput> = {
  [TKey in keyof TRegistry["codes"] & string]:
    | CodeIssue<TKey, DeclaredDomains<TRegistry>, Retired<TRegistry>>
    | DefIssue<TKey, TRegistry["codes"][TKey], MergedSurfaces<TRegistry>>;
};

type BadCodes<TRegistry extends RegistryInput> = {
  [TKey in keyof CodeIssues<TRegistry>]: [CodeIssues<TRegistry>[TKey]] extends [never]
    ? never
    : TKey;
}[keyof CodeIssues<TRegistry>];

/**
 * Type-level registry check: code pattern, declared domain, reserved segments, retired reuse,
 * required status, closed surfaces and objects outside lists.
 * Resolves to `unknown` when valid; otherwise each offending code requires a `[typedintl] …`
 * property, so the error names the problem at that code.
 */
export type ValidateRegistry<TRegistry extends RegistryInput> = [BadCodes<TRegistry>] extends [
  never,
]
  ? unknown
  : {
      readonly codes: {
        readonly [TKey in BadCodes<TRegistry>]: {
          readonly [TMessage in CodeIssues<TRegistry>[TKey]]: true;
        };
      };
    };

function toDomain(entry: string | DomainDef): DomainDef {
  return typeof entry === "string" ? { id: entry } : entry;
}

function mergeDomains(lists: readonly (readonly (string | DomainDef)[])[]): DomainDef[] {
  const byId = new Map<string, DomainDef>();
  for (const list of lists) {
    for (const entry of list) {
      const domain = toDomain(entry);
      if (!byId.has(domain.id)) byId.set(domain.id, domain);
    }
  }
  return [...byId.values()];
}

function unique<TValue>(values: readonly TValue[]): TValue[] {
  return [...new Set(values)];
}

/** JSON of a definition with sorted keys; functions (the `optional()` builders) are dropped. */
function shapeOf(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    isObj(entry)
      ? Object.fromEntries(
          Object.entries(entry).toSorted(([left], [right]) => (left < right ? -1 : 1)),
        )
      : entry,
  );
}

/** Enum values compare as a set. */
const enumShape = (values: unknown): string =>
  shapeOf(Array.isArray(values) ? values.map(String).toSorted() : values);

/**
 * Codes and enums two `extends` parents define differently (the merge would silently keep one).
 * Own codes and enums override parents on purpose and are not compared.
 *
 * @param input - The `defineErrors` input.
 * @returns One issue per conflicting code or enum, at the later parent.
 */
export function extendsIssues(input: RegistryInput): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const seen = {
    codes: new Map<string, [number, string]>(),
    enums: new Map<string, [number, string]>(),
    context: new Map<string, [number, string]>(),
  };
  (input.extends ?? []).forEach((parent, index) => {
    for (const field of ["codes", "enums", "context"] as const) {
      const entries: Record<string, unknown> = isObj(parent[field]) ? parent[field] : {};
      for (const [name, def] of Object.entries(entries)) {
        const shape = field === "enums" ? enumShape(def) : shapeOf(def);
        const first = seen[field].get(name);
        if (first === undefined) seen[field].set(name, [index, shape]);
        else if (first[1] !== shape) {
          issues.push({
            path: `extends.${index}.${field}.${name}`,
            message: `conflicts with extends.${first[0]}, which defines "${name}" differently`,
          });
        }
      }
    }
  });
  return issues;
}

/**
 * Builds the merged runtime registry: own definitions win over `extends` (the first parent
 * defining a name wins), which win over transport codes.
 */
export function buildRegistry(input: RegistryInput): ErrorRegistry {
  const parents = input.extends ?? [];
  // A registry that wraps one other (a client registry adding context params) keeps its vendor
  // fields, so the projection stays the server's; with several parents only its own count.
  const extensions =
    input.extensions ?? (parents.length === 1 ? parents[0]?.extensions : undefined);
  const codes: Record<string, CodesRecord[string]> = { ...TRANSPORT_CODES };
  const enums: Record<string, readonly string[]> = {};
  const context: Record<string, ContextRecord[string]> = {};
  // Assigned last to first, so the first parent defining a name wins.
  for (const parent of parents.toReversed()) {
    Object.assign(codes, parent.codes);
    Object.assign(enums, parent.enums);
    Object.assign(context, parent.context);
  }
  Object.assign(codes, input.codes);
  Object.assign(enums, input.enums);
  Object.assign(context, input.context);
  const surfaces = unique([
    ...(input.surfaces ?? DEFAULT_SURFACES),
    ...parents.flatMap((parent) => parent.surfaces),
  ]);
  // An entry inherited through several parents (a shared base) is the same object: listed once.
  const retired: RetiredCode[] = unique([
    ...(input.retired ?? []),
    ...parents.flatMap((parent) => parent.retired),
  ]);
  const registry: ErrorRegistry = {
    name: input.name,
    version: input.version,
    ...(input.typeBase === undefined ? {} : { typeBase: input.typeBase }),
    surfaces,
    domains: mergeDomains([
      input.domains,
      ...parents.map((parent) => parent.domains),
      TRANSPORT_DOMAINS,
    ]),
    enums,
    codes,
    // Only a registry with context params has the key: the canonical JSON (and its hash) of every
    // other registry stays as it was.
    ...(Object.keys(context).length > 0 ? { context } : {}),
    retired,
    ...(isObj(extensions) ? { extensions } : {}),
  };
  Object.defineProperty(registry, REGISTRY_BRAND, { value: true });
  return registry;
}

/** Options for {@link defineErrors}. */
export interface DefineErrorsOptions {
  /**
   * `false` skips the development-time validation. To validate in production (or in a browser
   * without a bundler, where `process` is missing), call `assertValidRegistry(registry)`.
   */
  readonly validate?: false | undefined;
}

/**
 * Define the error contract of an API. The registry object *is* the type: `CodeOf`, `ParamsOf`
 * and friends read it, so there is nothing to generate. `extends` presets (such as
 * `validationCodes`) and the transport codes (`network.*`, `response.invalid`,
 * `internal.unexpected`) are merged in. In development (`process.env.NODE_ENV` is not
 * `"production"`) the registry is validated at runtime (naming, domains, the no-prefix rule,
 * retired reuse, param types) and invalid registries throw. Production builds drop the validator;
 * call `assertValidRegistry(registry)` to validate there.
 *
 * @param registry - The registry definition. Codes are checked at the type level for their
 *   pattern, domain, reserved segments, retired reuse, status, surface and top-level objects.
 * @param options - `validate: false` skips the development-time validation.
 * @returns The merged registry.
 * @example
 * ```ts
 * export const apiErrors = defineErrors({
 *   name: "example-api",
 *   version: "1.0.0",
 *   extends: [validationCodes],
 *   domains: ["auth"],
 *   codes: { "auth.email_taken": { status: 409, surface: "field", params: { email: p.string() } } },
 * });
 * ```
 * @example
 * ```ts
 * // A vendored registry plus what the client fills in (context params, never sent by a server).
 * export const appErrors = defineErrors({
 *   name: apiErrors.name,
 *   version: apiErrors.version,
 *   domains: [],
 *   extends: [apiErrors],
 *   codes: {},
 *   context: { productName: p.string(), seatLimit: p.integer() },
 * });
 * ```
 */
export function defineErrors<const TRegistry extends RegistryInput>(
  registry: TRegistry & ValidateRegistry<TRegistry>,
  options: DefineErrorsOptions = {},
): DefinedRegistry<TRegistry> {
  const merged = buildRegistry(registry);
  // The dev check comes first and reads `process.env.NODE_ENV` literally, so bundlers fold it to
  // `false` in production builds and drop the validator.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production" &&
    options.validate !== false
  ) {
    throwIfInvalid(merged, [...extendsIssues(registry), ...validateRegistry(merged)]);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The merged runtime object is exactly what DefinedRegistry<TRegistry> computes at the type level.
  return merged as DefinedRegistry<TRegistry>;
}
