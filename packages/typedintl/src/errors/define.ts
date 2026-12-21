import { isObj } from "@typedintl/shared";
import type { DefinedRegistry, ValidateRegistry } from "./contract.js";
import { REGISTRY_BRAND } from "./registry-brand.js";
import { TRANSPORT_CODES, TRANSPORT_DOMAINS } from "./registry/transport.js";
import type { DomainDef, RegistryInput, RetiredCode } from "./registry/types.js";

/**
 * This module is everything a registry module runs when it loads: no validator, no client, no
 * problem factory. `defineErrors` builds the registry object and leaves the merge to the first
 * read of each field.
 */

/** The surfaces of a registry that lists none. */
export const DEFAULT_SURFACES: readonly string[] = ["toast", "field", "form", "screen"];

/** Options for {@link defineErrors}. */
export interface DefineErrorsOptions {
  /**
   * `false` skips the validation a registry gets on first use in development. To validate in
   * production (or in a browser without a bundler, where `process` is missing), call
   * `assertValidRegistry(registry)`.
   */
  readonly validate?: false | undefined;
}

/** What a registry from `defineErrors` was made of: its input and whether it is checked on first use. */
interface Definition {
  readonly input: RegistryInput;
  readonly validate: boolean;
}

const definitions = new WeakMap<object, Definition>();

/**
 * The input a registry was defined from, for the validator.
 *
 * @param registry - Any value.
 * @returns Its definition, or `undefined` when it did not come from `defineErrors`.
 */
export function definitionOf(registry: unknown): Definition | undefined {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `WeakMap#get` answers `undefined` for a non-object key.
  return definitions.get(registry as object);
}

const toDomain = (entry: string | DomainDef): DomainDef =>
  typeof entry === "string" ? { id: entry } : entry;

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

const unique = <TValue>(values: readonly TValue[]): TValue[] => [...new Set(values)];

type MergedField = "codes" | "enums" | "context";

/** Own definitions over those of the parents (the first parent defining a name wins), over `base`. */
function mergeField(
  input: RegistryInput,
  field: MergedField,
  base: Record<string, unknown>,
): Record<string, unknown> {
  const merged = base;
  // Assigned last to first, so the first parent defining a name wins.
  for (const parent of (input.extends ?? []).toReversed()) Object.assign(merged, parent[field]);
  return Object.assign(merged, input[field]);
}

/**
 * Define the error contract of an API. The registry object *is* the type: `CodeOf`, `ParamsOf`
 * and friends read it, so there is nothing to generate. `extends` presets (such as
 * `validationCodes`) and the transport codes (`network.*`, `response.invalid`,
 * `internal.unexpected`) are merged in.
 *
 * Nothing is merged or checked when it runs: `codes`, `enums`, `surfaces`, `domains` and
 * `retired` are built the first time each is read, and kept. In development
 * (`process.env.NODE_ENV` is not `"production"`) the registry is validated (naming, domains, the
 * no-prefix rule, retired reuse, param types, conflicting `extends`) the first time an error
 * client or problem factory is made from it, and an invalid one throws there; `typedintl check`
 * and `assertValidRegistry(registry)` validate on demand. Production builds drop the validator.
 *
 * @param registry - The registry definition. Codes are checked at the type level for their
 *   pattern, domain, reserved segments, retired reuse, status, surface and top-level objects.
 * @param options - `validate: false` skips the first-use validation.
 * @returns The registry.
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
  const input: RegistryInput = registry;
  const parents = input.extends ?? [];
  // A registry that wraps one other (a client registry adding context params) keeps its vendor
  // fields, so the projection stays the server's; with several parents only its own count.
  const extensions =
    input.extensions ?? (parents.length === 1 ? parents[0]?.extensions : undefined);
  // Small, and its presence tells whether the key exists, so it is not left for later.
  const context = mergeField(input, "context", {});
  const defined: Record<string, unknown> = {
    name: input.name,
    version: input.version,
    ...(input.typeBase === undefined ? {} : { typeBase: input.typeBase }),
  };
  // Each field is built on first read and kept in the closure behind a getter that never changes,
  // so a frozen, sealed or deep-frozen registry reads like any other. Fields are added in key
  // order; the first read of each swaps its getter for a plain value (below) where it can.
  const lazy = (key: string, build: () => unknown): void => {
    let built = false;
    let value: unknown;
    Object.defineProperty(defined, key, {
      enumerable: true,
      configurable: true,
      get() {
        if (!built) {
          value = build();
          built = true;
          // A plain data property reads fastest; a frozen or sealed registry refuses it (false,
          // no throw) and keeps reading through the getter.
          Reflect.defineProperty(defined, key, {
            value,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
        return value;
      },
    });
  };
  lazy("surfaces", () =>
    unique([
      ...(input.surfaces ?? DEFAULT_SURFACES),
      ...parents.flatMap((parent) => parent.surfaces),
    ]),
  );
  lazy("domains", () =>
    mergeDomains([input.domains, ...parents.map((parent) => parent.domains), TRANSPORT_DOMAINS]),
  );
  lazy("enums", () => mergeField(input, "enums", {}));
  lazy("codes", () => mergeField(input, "codes", { ...TRANSPORT_CODES }));
  // Only a registry with context params has the key: the canonical JSON (and its hash) of every
  // other registry stays as it was.
  if (Object.keys(context).length > 0) defined["context"] = context;
  // An entry inherited through several parents (a shared base) is the same object: listed once.
  lazy("retired", () =>
    unique<RetiredCode>([...(input.retired ?? []), ...parents.flatMap((parent) => parent.retired)]),
  );
  if (isObj(extensions)) defined["extensions"] = extensions;
  Object.defineProperty(defined, REGISTRY_BRAND, { value: true });
  definitions.set(defined, { input, validate: options.validate !== false });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The object is exactly what DefinedRegistry<TRegistry> computes at the type level.
  return defined as unknown as DefinedRegistry<TRegistry>;
}
