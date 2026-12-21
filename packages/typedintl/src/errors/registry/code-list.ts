import { isObj } from "@typedintl/shared";

/**
 * Readers of `extensions["x-code-list"]`: what the CLI keeps of a code-list v3 source when it
 * converts it (`typedintl contract pull`, `import-registry`) and typedintl has no field for it:
 * per-code maps (`legacyNumericCodes`, the original `origin` and `status`, `detail`, `paramTypes`)
 * and `fields`, every other per-code field as written (`fields[code].sessionEffect`).
 */

type Obj = Readonly<Record<string, unknown>>;

/** Anything with the `extensions` of a registry: a `defineErrors` registry or its parsed JSON. */
export interface RegistryWithExtensions {
  /** Vendor fields; the code-list ones live under `"x-code-list"`. */
  readonly extensions?: unknown;
}

type Defined<TValue> = Exclude<TValue, undefined>;
/** `TObject[TKey]` when it has that key, else `never`. */
type At<TObject, TKey> = TKey extends keyof TObject ? TObject[TKey] : never;
type DistributeAt<TObject, TKey> = TObject extends unknown ? At<TObject, TKey> : never;
type AnyKey<TObject> = TObject extends unknown ? keyof TObject : never;
/** `true` for an object type with literal keys (a registry defined `as const`). */
type IsLiteral<TObject> = [TObject] extends [never]
  ? false
  : unknown extends TObject
    ? false
    : string extends keyof TObject
      ? false
      : true;

/** The `extensions["x-code-list"]` type of a registry. */
type CodeListOf<TRegistry> = TRegistry extends { readonly extensions?: infer TExtensions }
  ? Defined<At<Defined<TExtensions>, "x-code-list">>
  : never;
type LegacyOf<TRegistry> = Defined<At<CodeListOf<TRegistry>, "legacyNumericCodes">>;
type FieldsOf<TRegistry> = Defined<At<CodeListOf<TRegistry>, "fields">>;
/**
 * The per-code maps of `x-code-list` (`legacyNumericCodes`, `origin`, ...), without its
 * registry-wide entries (`schemaVersion`, and `versionDerived`, which `contract pull` writes).
 */
type MapsOf<TRegistry> = Omit<CodeListOf<TRegistry>, "fields" | "schemaVersion" | "versionDerived">;
type ItemOf<TList> = TList extends readonly (infer TItem)[] ? TItem : never;

/**
 * Code that legacy number `TNumber` maps to in a registry's `legacyNumericCodes`: the one code for
 * a literal number, every code with a legacy number for `number`, `string` when the registry is
 * not literal (read from JSON).
 */
export type LegacyNumberCode<TRegistry, TNumber extends number = number> =
  IsLiteral<LegacyOf<TRegistry>> extends false
    ? string
    : number extends TNumber
      ? keyof LegacyOf<TRegistry> & string
      : {
          [TCode in keyof LegacyOf<TRegistry>]: TNumber extends ItemOf<LegacyOf<TRegistry>[TCode]>
            ? TCode
            : never;
        }[keyof LegacyOf<TRegistry>] &
          string;

/**
 * Code-list fields kept for `TCode`: the keys of `fields[TCode]` and the per-code maps that list
 * it. For a code typed `string`, every kept field of any code; `string` for a registry read from
 * JSON.
 */
export type CodeListFieldName<TRegistry, TCode extends string = string> =
  IsLiteral<CodeListOf<TRegistry>> extends false
    ? string
    : Extract<
        | (string extends TCode
            ? AnyKey<FieldsOf<TRegistry>[keyof FieldsOf<TRegistry>]>
            : TCode extends keyof FieldsOf<TRegistry>
              ? keyof FieldsOf<TRegistry>[TCode]
              : never)
        | {
            [TMap in keyof MapsOf<TRegistry>]: string extends TCode
              ? TMap
              : TCode extends keyof MapsOf<TRegistry>[TMap]
                ? TMap
                : never;
          }[keyof MapsOf<TRegistry>],
        string
      >;

/** Value of code-list field `TField` of `TCode` (`unknown` for a registry read from JSON). */
export type CodeListFieldValue<TRegistry, TCode extends string, TField extends string> =
  IsLiteral<CodeListOf<TRegistry>> extends false
    ? unknown
    : string extends TCode
      ? | DistributeAt<FieldsOf<TRegistry>[keyof FieldsOf<TRegistry>], TField>
        | At<MapsOf<TRegistry>, TField>[keyof At<MapsOf<TRegistry>, TField>]
      : At<At<FieldsOf<TRegistry>, TCode>, TField> | At<At<MapsOf<TRegistry>, TField>, TCode>;

/** `value[key]` when `value` is an object with that own key. */
const own = (value: unknown, key: string): unknown =>
  isObj(value) && Object.hasOwn(value, key) ? value[key] : undefined;

function codeListOf(registry: RegistryWithExtensions): Obj | undefined {
  const value = own(registry.extensions, "x-code-list");
  return isObj(value) ? value : undefined;
}

/** Legacy number to code, built once per `x-code-list` object. */
const legacyIndexes = new WeakMap<Obj, ReadonlyMap<number, string>>();

/**
 * The code a legacy numeric code maps to, from `extensions["x-code-list"].legacyNumericCodes`
 * (a code-list v3 source's `legacyNumericCodes`, kept by `typedintl contract pull`). When two codes
 * list the same number, the first one wins. Typed from a registry defined `as const` (the
 * `--gen ts` module): a literal number gives its code.
 *
 * @param registry - A registry (`defineErrors`, or the vendored JSON).
 * @param legacy - The legacy number, e.g. from an old API's `{ "code": 3000 }`.
 * @returns The code, or `undefined` when no code lists that number.
 * @example
 * ```ts
 * const code = codeFromLegacyNumber(apiErrors, body.code); // "team.denied" | ... | undefined
 * ```
 */
export function codeFromLegacyNumber<
  TRegistry extends RegistryWithExtensions,
  const TNumber extends number,
>(registry: TRegistry, legacy: TNumber): LegacyNumberCode<TRegistry, TNumber> | undefined {
  const codeList = codeListOf(registry);
  if (codeList === undefined) return undefined;
  let index = legacyIndexes.get(codeList);
  if (index === undefined) {
    const map = new Map<number, string>();
    const legacyMap = codeList["legacyNumericCodes"];
    for (const [code, numbers] of Object.entries(isObj(legacyMap) ? legacyMap : {})) {
      for (const number of Array.isArray(numbers) ? numbers : []) {
        if (typeof number === "number" && !map.has(number)) map.set(number, code);
      }
    }
    index = map;
    legacyIndexes.set(codeList, index);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The index holds the registry's own codes.
  return index.get(legacy) as LegacyNumberCode<TRegistry, TNumber> | undefined;
}

/**
 * A code-list field typedintl kept for `code` in `extensions["x-code-list"]`: first
 * `fields[code][field]` (fields with no typedintl equivalent, such as `sessionEffect`), else the
 * per-code map `field` (`legacyNumericCodes`, `origin` for an original `"auth"`, `status`,
 * `detail`, `paramTypes`). Typed from a registry defined `as const` (the `--gen ts` module).
 *
 * @param registry - A registry (`defineErrors`, or the vendored JSON).
 * @param code - The code.
 * @param field - The code-list field.
 * @returns Its value as the source wrote it, or `undefined` when the code has none.
 * @example
 * ```ts
 * codeListField(apiErrors, "team.denied", "sessionEffect"); // "refused" | undefined
 * ```
 */
export function codeListField<
  TRegistry extends RegistryWithExtensions,
  TCode extends string,
  TField extends CodeListFieldName<TRegistry, TCode>,
>(
  registry: TRegistry,
  code: TCode,
  field: TField,
): CodeListFieldValue<TRegistry, TCode, TField> | undefined {
  const codeList = codeListOf(registry);
  const fields = own(own(codeList, "fields"), code);
  let value: unknown;
  if (isObj(fields) && Object.hasOwn(fields, field)) value = fields[field];
  else if (field !== "fields" && field !== "schemaVersion") value = own(own(codeList, field), code);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The value is the registry's own, typed from it.
  return value as CodeListFieldValue<TRegistry, TCode, TField> | undefined;
}

/** Per-code maps and registry-wide entries of `x-code-list` that are not per-code fields. */
const REGISTRY_WIDE = new Set(["fields", "schemaVersion", "versionDerived"]);

/**
 * Every code-list field kept for `code`, as an object: the per-code maps that list it, then its
 * `fields` entries (which win, as in {@link codeListField}).
 *
 * @param registry - A registry.
 * @param code - The code.
 * @returns The fields; empty when the code has none.
 */
export function codeExtensions(
  registry: RegistryWithExtensions,
  code: string,
): Readonly<Record<string, unknown>> {
  const codeList = codeListOf(registry);
  const out: Record<string, unknown> = {};
  if (codeList === undefined) return out;
  for (const [name, map] of Object.entries(codeList)) {
    if (!REGISTRY_WIDE.has(name) && isObj(map) && Object.hasOwn(map, code)) out[name] = map[code];
  }
  const fields = own(own(codeList, "fields"), code);
  return isObj(fields) ? Object.assign(out, fields) : out;
}
