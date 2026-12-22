import { isObj } from "@typedintl/shared";

/**
 * Readers of `extensions["x-code-list"]`: what the CLI keeps of a code-list v3 source when it
 * converts it (`typedintl contract pull`, `import-registry`) and typedintl has no field for it:
 * per-code maps (`legacyNumericCodes`, the original `origin` and `status`, `detail`, `paramTypes`)
 * and every other per-code field as written, on the code itself
 * (`codes[code]["x-code-list"].sessionEffect`; earlier versions kept them in
 * `extensions["x-code-list"].fields[code]`, which is still read).
 */

type Obj = Readonly<Record<string, unknown>>;

/** Anything with the `extensions` of a registry: a `defineErrors` registry or its parsed JSON. */
export interface RegistryWithExtensions {
  /** Vendor fields; the code-list ones live under `"x-code-list"`. */
  readonly extensions?: unknown;
  /** Codes; a code's own code-list fields live under its `"x-code-list"`. */
  readonly codes?: unknown;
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
/** An object without keys: no code-list fields. */
// oxlint-disable-next-line typescript/no-generated-empty-object-type -- the point is having no keys
type NoKeys = Record<never, never>;
/** `TObject`, or an empty object for `never` (whose keys would be every key). */
type OrEmpty<TObject> = [TObject] extends [never] ? NoKeys : TObject;
/** The `extensions["x-code-list"]` of a registry when it is literal, else an empty object. */
type LiteralCodeListOf<TRegistry> =
  IsLiteral<CodeListOf<TRegistry>> extends true ? CodeListOf<TRegistry> : NoKeys;
type FieldsOf<TRegistry> = OrEmpty<Defined<At<LiteralCodeListOf<TRegistry>, "fields">>>;
type CodesOf<TRegistry> = Defined<At<TRegistry, "codes">>;
/** `TCode`'s own `"x-code-list"` fields. */
type OwnFieldsOf<TRegistry, TCode> = Defined<At<At<CodesOf<TRegistry>, TCode>, "x-code-list">>;
/** The own `"x-code-list"` fields of every code, as a union. */
type AllOwnFieldsOf<TRegistry> = {
  [TCode in keyof CodesOf<TRegistry>]: OwnFieldsOf<TRegistry, TCode>;
}[keyof CodesOf<TRegistry>];
/** `keyof TObject`, or `never` for `never` (whose keys would be every key). */
type KeysOf<TObject> = [TObject] extends [never] ? never : keyof TObject;
/**
 * The per-code maps of `x-code-list` (`legacyNumericCodes`, `origin`, ...), without its
 * registry-wide entries (`schemaVersion`, and `versionDerived`, which `contract pull` writes).
 */
type MapsOf<TRegistry> = Omit<
  LiteralCodeListOf<TRegistry>,
  "fields" | "schemaVersion" | "versionDerived"
>;
/**
 * `true` when a registry's code-list fields are literal (defined `as const`): its
 * `extensions["x-code-list"]`, or a code's own `"x-code-list"`.
 */
type HasLiteralFields<TRegistry> =
  IsLiteral<CodeListOf<TRegistry>> extends true
    ? true
    : [AllOwnFieldsOf<TRegistry>] extends [never]
      ? false
      : IsLiteral<CodesOf<TRegistry>>;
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
  HasLiteralFields<TRegistry> extends false
    ? string
    : Extract<
        | (string extends TCode
            ? | AnyKey<FieldsOf<TRegistry>[keyof FieldsOf<TRegistry>]>
              | AnyKey<AllOwnFieldsOf<TRegistry>>
            : | KeysOf<OwnFieldsOf<TRegistry, TCode>>
              | (TCode extends keyof FieldsOf<TRegistry>
                  ? keyof FieldsOf<TRegistry>[TCode]
                  : never))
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
  HasLiteralFields<TRegistry> extends false
    ? unknown
    : string extends TCode
      ? | DistributeAt<FieldsOf<TRegistry>[keyof FieldsOf<TRegistry>], TField>
        | DistributeAt<AllOwnFieldsOf<TRegistry>, TField>
        | At<MapsOf<TRegistry>, TField>[keyof At<MapsOf<TRegistry>, TField>]
      : | At<OwnFieldsOf<TRegistry, TCode>, TField>
        | At<At<FieldsOf<TRegistry>, TCode>, TField>
        | At<At<MapsOf<TRegistry>, TField>, TCode>;

/** `value[key]` when `value` is an object with that own key. */
const own = (value: unknown, key: string): unknown =>
  isObj(value) && Object.hasOwn(value, key) ? value[key] : undefined;

function codeListOf(registry: RegistryWithExtensions): Obj | undefined {
  const value = own(registry.extensions, "x-code-list");
  return isObj(value) ? value : undefined;
}

/** `code`'s own code-list fields, then those an earlier import kept in `fields[code]`. */
function fieldsOf(registry: RegistryWithExtensions, code: string): readonly Obj[] {
  return [
    own(own(registry.codes, code), "x-code-list"),
    own(own(codeListOf(registry), "fields"), code),
  ].filter((value) => isObj(value));
}

/** Legacy number to code, built once per `x-code-list` object. */
const legacyIndexes = new WeakMap<Obj, ReadonlyMap<number, string>>();

/**
 * The code a legacy numeric code maps to, from `extensions["x-code-list"].legacyNumericCodes`
 * (a code-list v3 source's `legacyNumericCodes`, kept by `typedintl contract pull`). When two codes
 * list the same number, the first one wins. Typed from a registry defined `as const` (the
 * `--gen ts` module): a literal number gives its code.
 *
 * Numbers kept in a vendor field of each code (`"x-acme": { legacyCode: 3000 }`) are read through
 * `errorFacts`, which types them:
 * `Object.keys(apiErrors.codes).find((code) => errorFacts(apiErrors, code)?.extensions["x-acme"]?.legacyCode === legacy)`.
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
 * A code-list field typedintl kept for `code`: first the code's own `"x-code-list"` field (fields
 * with no typedintl equivalent, such as `sessionEffect`; `extensions["x-code-list"].fields[code]`
 * in a registry an earlier version imported), else the per-code map `field` of
 * `extensions["x-code-list"]` (`legacyNumericCodes`, `origin` for an original `"auth"`,
 * `status`, `detail`, `paramTypes`). Typed from a registry defined `as const` (the `--gen ts`
 * module).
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
  const fields = fieldsOf(registry, code).find((entry) => Object.hasOwn(entry, field));
  let value: unknown;
  if (fields !== undefined) value = fields[field];
  else if (field !== "fields" && field !== "schemaVersion") {
    value = own(own(codeListOf(registry), field), code);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The value is the registry's own, typed from it.
  return value as CodeListFieldValue<TRegistry, TCode, TField> | undefined;
}

/** Per-code maps and registry-wide entries of `x-code-list` that are not per-code fields. */
const REGISTRY_WIDE = new Set(["fields", "schemaVersion", "versionDerived"]);

/**
 * The vendor data of `code`, as an object: the code-list fields kept for it (the per-code maps that
 * list it, then its own fields, which win, as in {@link codeListField}), and its own `x-*` fields
 * under their names.
 *
 * @param registry - A registry.
 * @param code - The code.
 * @returns The fields; empty when the code has none.
 */
export function codeExtensions(
  registry: RegistryWithExtensions,
  code: string,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [name, map] of Object.entries(codeListOf(registry) ?? {})) {
    if (!REGISTRY_WIDE.has(name) && isObj(map) && Object.hasOwn(map, code)) out[name] = map[code];
  }
  for (const fields of fieldsOf(registry, code).toReversed()) Object.assign(out, fields);
  const def = own(registry.codes, code);
  for (const [name, value] of Object.entries(isObj(def) ? def : {})) {
    if (name.startsWith("x-")) out[name] = value;
  }
  return out;
}
