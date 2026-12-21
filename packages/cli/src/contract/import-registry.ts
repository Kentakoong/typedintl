import {
  TRANSPORT_CODES,
  toRegistryJson,
  validateRegistry,
  type JsonValue,
  type RegistryIssue,
  type RegistryJson,
} from "@typedintl/core/errors";
import { isObj } from "@typedintl/shared";

/**
 * Input formats of `typedintl import-registry`: `code-list-v3` is a registry with a numeric schema
 * `"version": 3` whose codes are a list of `{ code, ... }` objects (often named
 * `registry.public.json`); `typedintl` is the canonical registry.
 */
export type ImportRegistryFormat = "code-list-v3" | "typedintl";

/** Options for {@link importRegistry}. */
export interface ImportRegistryOptions {
  /** Input format. */
  readonly from: ImportRegistryFormat;
  /** Contract `name` (code-list-v3 files have none). @default input `name`, else `"errors"` */
  readonly name?: string | undefined;
  /**
   * Contract `version` (code-list-v3 `version` is the schema version). @default the input
   * `contractVersion` (or `registryVersion`), else `"1.0.0"` with a warning
   */
  readonly version?: string | undefined;
  /**
   * Problem `type` prefix (`typeBase`), e.g. `https://errors.example.com/` (code-list v3 files
   * have none). @default the input `typeBase`
   */
  readonly typeBase?: string | undefined;
}

/** Result of {@link importRegistry}. */
export interface ImportRegistryResult {
  /**
   * The imported registry in canonical form (sorted keys, defaults filled in), but as the source
   * has it: only the codes it defines (no transport codes added) and enum values in its order.
   */
  readonly registry: RegistryJson;
  /** Validation issues of the result; nothing should be written when there are any. */
  readonly issues: readonly RegistryIssue[];
  /** Fields that were mapped lossily or dropped. */
  readonly warnings: readonly string[];
  /** Number of codes imported (duplicates dropped). */
  readonly codes: number;
  /**
   * `false` when the registry has no contract version of its own (a code list without
   * `contractVersion` and no `version` option): its `version` is then `"1.0.0"`, a placeholder.
   */
  readonly versioned: boolean;
}

type Json = Record<string, unknown>;

const DEFAULT_SURFACES = ["toast", "field", "form", "screen"];
const PARAM_TYPES = new Set([
  "integer",
  "number",
  "string",
  "boolean",
  "enum",
  "list",
  "object",
  "datetime",
  "date",
  "duration_seconds",
  "money",
  "bytes",
  "currency",
]);
/**
 * code-list param types with no typedintl equivalent that are strings on the wire: imported as
 * `string` without a warning, the original kept in `extensions["x-code-list"].paramTypes`.
 */
const STRING_PARAM_TYPES = new Set(["uuid", "ulid", "email", "url", "uri"]);
/** Input fields read as the contract version, in order (the code-list `version` is the schema). */
const CONTRACT_VERSION_FIELDS = ["contractVersion", "registryVersion"] as const;
/** code-list-v3 code fields with a direct typedintl equivalent. */
const KNOWN_CODE_FIELDS = new Set([
  "code",
  "origin",
  "status",
  "title",
  "description",
  "params",
  "retryable",
  "safeDetails",
  "surface",
  "since",
  "legacyNumericCodes",
  "deprecated",
  "detail",
  "visibility",
]);

/**
 * Per-code code-list fields with no typedintl equivalent, kept in `extensions["x-code-list"]`
 * (the other fields of a code go to its own `"x-code-list"` field).
 * Maps (then `Object.fromEntries`), so a code named `__proto__` stays a key instead of setting a prototype.
 */
type Extensions = Readonly<
  Record<"origin" | "status" | "legacyNumericCodes" | "detail" | "paramTypes", Map<string, unknown>>
>;

/** code-list param fields read by {@link mapParam}; others are reported. */
const KNOWN_PARAM_FIELDS = new Set(["type", "optional", "enum", "description", "of", "fields"]);

interface MapContext {
  readonly warnings: string[];
  /** Unknown code fields kept in each code's `x-code-list`, with the number of codes that have each. */
  readonly unknownFields: Map<string, number>;
  readonly ext: Extensions;
  /** Surfaces declared by the input (or the defaults). */
  readonly surfaces: readonly string[];
  /** Surfaces codes use beyond the declared ones. */
  readonly extraSurfaces: Set<string>;
}

/** A param inside a code: `path` is relative to the code's `params` (`sections.of.fields.id`). */
interface ParamRef {
  readonly code: string;
  readonly path: string;
}

function pick(source: Json, keys: readonly string[]): Json {
  const out: Json = {};
  for (const key of keys)
    if (source[key] !== undefined && source[key] !== null) out[key] = source[key];
  return out;
}

/** Keep a param's original code-list type in `x-code-list.paramTypes[code][path]`. */
function keepParamType(ref: ParamRef, type: unknown, ctx: MapContext): void {
  const existing = ctx.ext.paramTypes.get(ref.code);
  ctx.ext.paramTypes.set(
    ref.code,
    Object.fromEntries([...Object.entries(isObj(existing) ? existing : {}), [ref.path, type]]),
  );
}

function mapParam(ref: ParamRef, def: unknown, ctx: MapContext): Json {
  const param = isObj(def) ? def : {};
  const dropped = Object.keys(param).filter((key) => !KNOWN_PARAM_FIELDS.has(key));
  if (dropped.length > 0) {
    ctx.warnings.push(
      `codes.${ref.code}.params.${ref.path}: dropped unknown fields ${dropped.join(", ")}`,
    );
  }
  const type = param["type"];
  const optional = param["optional"] === true ? { optional: true } : {};
  if (typeof type !== "string" || !PARAM_TYPES.has(type)) {
    keepParamType(ref, type, ctx);
    if (typeof type !== "string" || !STRING_PARAM_TYPES.has(type)) {
      ctx.warnings.push(
        `codes.${ref.code}.params.${ref.path}: unknown param type ${JSON.stringify(type)}, imported as "string" (the original is kept in extensions["x-code-list"].paramTypes)`,
      );
    }
    const description =
      typeof param["description"] === "string" ? { description: param["description"] } : {};
    return { type: "string", ...optional, ...description };
  }
  const out: Json = { type, ...optional };
  if (typeof param["enum"] === "string") out["enum"] = param["enum"];
  if (typeof param["description"] === "string") out["description"] = param["description"];
  if (param["of"] !== undefined) {
    out["of"] = mapParam({ code: ref.code, path: `${ref.path}.of` }, param["of"], ctx);
  }
  if (isObj(param["fields"])) {
    out["fields"] = Object.fromEntries(
      Object.entries(param["fields"]).map(([name, field]) => [
        name,
        mapParam({ code: ref.code, path: `${ref.path}.fields.${name}` }, field, ctx),
      ]),
    );
  }
  return out;
}

/**
 * `origin`: `auth` (and anything unknown) becomes `server`, the original kept in
 * `x-code-list.origin`.
 */
function mapOrigin(code: string, raw: unknown, ctx: MapContext): string | undefined {
  if (raw === undefined || raw === "server" || raw === "client" || raw === "both") {
    return typeof raw === "string" ? raw : undefined;
  }
  ctx.ext.origin.set(code, typeof raw === "string" ? raw : JSON.stringify(raw));
  if (raw !== "auth")
    ctx.warnings.push(
      `codes.${code}.origin: unknown origin ${JSON.stringify(raw)}, imported as "server"`,
    );
  return "server";
}

/** `status`: code-list v3 writes `0` for client codes (no HTTP status). */
function mapStatus(
  code: string,
  raw: unknown,
  origin: string | undefined,
  ctx: MapContext,
): number | undefined {
  if (typeof raw !== "number" || raw === 0) {
    if (raw !== undefined && raw !== 0) ctx.ext.status.set(code, Number(raw));
    if (origin !== "client")
      ctx.warnings.push(`codes.${code}.status: ${JSON.stringify(raw)} is not an HTTP status`);
    return undefined;
  }
  return raw;
}

/** Code-list fields of a code with no typedintl equivalent (`sessionEffect`), or `undefined`. */
function mapExtras(code: string, def: Json, ctx: MapContext): Json | undefined {
  if (Array.isArray(def["legacyNumericCodes"]) && def["legacyNumericCodes"].length > 0) {
    ctx.ext.legacyNumericCodes.set(code, def["legacyNumericCodes"]);
  }
  if (def["detail"] !== undefined && def["detail"] !== null) {
    ctx.ext.detail.set(code, def["detail"]);
  }
  const { deprecated } = def;
  const badDeprecated = deprecated !== undefined && deprecated !== null && !isObj(deprecated);
  if (badDeprecated) {
    ctx.warnings.push(
      `codes.${code}.deprecated: ${JSON.stringify(deprecated)} is not an object, so the code was not marked deprecated; kept in the code's "x-code-list"`,
    );
  }
  const unknown = Object.keys(def).filter(
    (key) => !KNOWN_CODE_FIELDS.has(key) || (key === "deprecated" && badDeprecated),
  );
  for (const key of unknown) {
    if (key !== "deprecated") ctx.unknownFields.set(key, (ctx.unknownFields.get(key) ?? 0) + 1);
  }
  const fields = pick(def, unknown);
  return Object.keys(fields).length > 0 ? fields : undefined;
}

/** One warning for every unknown code field kept, with how many codes have it. */
function unknownFieldsWarning(unknownFields: ReadonlyMap<string, number>): string[] {
  if (unknownFields.size === 0) return [];
  const fields = [...unknownFields].map(
    ([field, count]) => `${field} (${count} ${count === 1 ? "code" : "codes"})`,
  );
  return [`kept unknown code fields in each code's "x-code-list": ${fields.join(", ")}`];
}

function mapCode(code: string, def: Json, ctx: MapContext): Json {
  const origin = mapOrigin(code, def["origin"], ctx);
  const surface = def["surface"];
  if (typeof surface === "string" && !ctx.surfaces.includes(surface)) {
    ctx.extraSurfaces.add(surface);
  }
  const params = isObj(def["params"]) ? def["params"] : {};
  const out: Json = {
    ...pick(def, ["title", "description", "surface", "retryable", "safeDetails", "visibility"]),
    origin,
    status: mapStatus(code, def["status"], origin, ctx),
    since:
      typeof def["since"] === "string" || typeof def["since"] === "number"
        ? String(def["since"])
        : undefined,
    params: Object.fromEntries(
      Object.entries(params).map(([name, param]) => [
        name,
        mapParam({ code, path: name }, param, ctx),
      ]),
    ),
  };
  if (isObj(def["deprecated"]))
    out["deprecated"] = pick(def["deprecated"], ["since", "replacedBy", "reason"]);
  const fields = mapExtras(code, def, ctx);
  if (fields !== undefined) out["x-code-list"] = fields;
  return out;
}

/** Codes as `[code, definition]`: v3 writes a list of `{ code, ... }`; a map is accepted too. */
function codeEntries(raw: unknown): [string, Json][] {
  if (Array.isArray(raw)) {
    return raw
      .filter((entry): entry is Json => isObj(entry) && typeof entry["code"] === "string")
      .map((entry) => [String(entry["code"]), entry]);
  }
  return Object.entries(isObj(raw) ? raw : {}).filter((entry): entry is [string, Json] =>
    isObj(entry[1]),
  );
}

function mapRetired(raw: unknown): Json[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry: unknown): Json[] => {
    if (typeof entry === "string") return [{ code: entry }];
    return isObj(entry) && typeof entry["code"] === "string"
      ? [pick(entry, ["code", "since", "reason"])]
      : [];
  });
}

function mapDomains(raw: unknown): Json[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry: unknown): Json[] => {
    if (typeof entry === "string") return [{ id: entry }];
    return isObj(entry) && typeof entry["id"] === "string"
      ? [pick(entry, ["id", "owner", "description"])]
      : [];
  });
}

function contractVersion(input: Json): string | undefined {
  for (const field of CONTRACT_VERSION_FIELDS) {
    if (typeof input[field] === "string") return input[field];
  }
  return undefined;
}

type JsonMap = { readonly [key: string]: JsonValue };
const isJsonMap = (value: JsonValue | undefined): value is JsonMap =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Enum values in the source's order (the canonical form sorts them). */
function sourceEnumOrder(enums: JsonValue | undefined, sourceEnums: unknown): JsonValue {
  if (!isJsonMap(enums)) return enums ?? {};
  const source: Json = isObj(sourceEnums) ? sourceEnums : {};
  const out: Record<string, JsonValue> = {};
  for (const [name, sorted] of Object.entries(enums)) {
    const values: unknown = source[name];
    const strings = Array.isArray(values)
      ? values.filter((value): value is string => typeof value === "string")
      : [];
    out[name] = Array.isArray(values) && strings.length === values.length ? strings : sorted;
  }
  return out;
}

/** Codes a registry's deprecations point at. */
function replacements(codes: JsonMap): Set<string> {
  const out = new Set<string>();
  for (const def of Object.values(codes)) {
    const deprecated = isJsonMap(def) ? def["deprecated"] : undefined;
    const target = isJsonMap(deprecated) ? deprecated["replacedBy"] : undefined;
    if (typeof target === "string") out.add(target);
  }
  return out;
}

/**
 * The canonical form of an imported registry as the source has it: the transport codes (and
 * their domains) the canonical form merges in are left out unless the source defines them (or
 * a deprecation names one), and enum values keep the source's order. Every typedintl reader merges
 * the transport codes again, so the contract (and its hash) is the same.
 */
function asTheSourceHasIt(
  registry: RegistryJson,
  source: {
    readonly codes: ReadonlySet<string>;
    readonly domains: unknown;
    readonly enums: unknown;
  },
): RegistryJson {
  const all = isJsonMap(registry["codes"]) ? registry["codes"] : {};
  const named = replacements(all);
  const codes = Object.fromEntries(
    Object.entries(all).filter(
      ([code]) =>
        !Object.hasOwn(TRANSPORT_CODES, code) || source.codes.has(code) || named.has(code),
    ),
  );
  const declared = new Set(
    (Array.isArray(source.domains) ? source.domains : []).map((domain: unknown) =>
      isObj(domain) ? domain["id"] : domain,
    ),
  );
  const used = new Set(Object.keys(codes).map((code) => code.split(".", 1)[0]));
  const domainList = registry["domains"];
  const domains = (Array.isArray(domainList) ? domainList : []).filter((domain: JsonValue) => {
    const id = isJsonMap(domain) ? domain["id"] : undefined;
    return typeof id === "string" && (declared.has(id) || used.has(id));
  });
  // Same key order as the canonical form: `enums` keeps its place.
  return { ...registry, codes, domains, enums: sourceEnumOrder(registry["enums"], source.enums) };
}

function codeListExtensions(input: Json, ext: Extensions): Json {
  const out: Json = { schemaVersion: input["version"] };
  for (const [key, value] of Object.entries(ext)) {
    if (value.size > 0) out[key] = Object.fromEntries(value);
  }
  const extensions: Json = isObj(input["extensions"]) ? input["extensions"] : {};
  return { ...extensions, "x-code-list": out };
}

/**
 * A legacy number listed for two codes in `extensions["x-code-list"].legacyNumericCodes`: a
 * legacy number must name one code, or the old API's `{ "code": 3000 }` reads as either. The
 * first code (in map order) keeps it; every later one is an issue.
 *
 * @param registry - A registry (converted, or vendored).
 * @returns One issue per code that repeats an earlier code's legacy number.
 */
export function legacyNumberIssues(registry: unknown): RegistryIssue[] {
  const extensions = isObj(registry) ? registry["extensions"] : undefined;
  const codeList = isObj(extensions) ? extensions["x-code-list"] : undefined;
  const legacy = isObj(codeList) ? codeList["legacyNumericCodes"] : undefined;
  const owners = new Map<number, string>();
  const issues: RegistryIssue[] = [];
  for (const [code, numbers] of Object.entries(isObj(legacy) ? legacy : {})) {
    for (const number of Array.isArray(numbers) ? numbers : []) {
      if (typeof number !== "number") continue;
      const owner = owners.get(number);
      if (owner === undefined) owners.set(number, code);
      else if (owner !== code) {
        issues.push({
          path: `extensions.x-code-list.legacyNumericCodes.${code}`,
          message: `legacy number ${number} is also mapped to "${owner}"`,
        });
      }
    }
  }
  return issues;
}

/**
 * Whether `input` is a code-list v3 registry: a numeric `"version": 3` (a typedintl registry's
 * `version` is a semver string).
 *
 * @param input - A parsed registry.
 * @returns `true` for code-list v3.
 */
export function isCodeListV3(input: unknown): boolean {
  return isObj(input) && input["version"] === 3;
}

/**
 * Map a code-list v3 `registry.public.json` to a `typedintl/errors-registry@1` registry.
 *
 * - codes (a list of `{ code, ... }`), status, surface, retryable, safeDetails, title, since
 *   (kept as written, e.g. `"2026-10"`), deprecated, params and their types map 1:1;
 * - surfaces the input adds (`checkout`, `media`) are declared in `surfaces` (sorted, after the
 *   declared or default ones, so the result does not depend on code order);
 * - param types with no typedintl equivalent (`uuid`, ...) become `string`, the original kept in
 *   `extensions["x-code-list"].paramTypes[code][paramPath]`;
 * - the contract version is `options.version`, else the input `contractVersion` /
 *   `registryVersion`, else `"1.0.0"` (with a warning: imports then never look bumped);
 * - `origin: "auth"` becomes `server`; client codes lose their `status: 0`;
 * - `legacyNumericCodes`, `detail` and original origins go to `extensions["x-code-list"]`, keyed
 *   by code; every other field of a code goes to its own `"x-code-list"` vendor field
 *   (`codes[code]["x-code-list"].sessionEffect`); retired codes (strings) become `{ code }`;
 * - `options.typeBase` sets `typeBase` (a code-list file has none).
 *
 * @param input - The parsed code-list registry.
 * @param options - Contract name and version.
 * @returns The canonical registry, its validation issues and the lossy mappings.
 */
export function importCodeListV3(
  input: unknown,
  options: Omit<ImportRegistryOptions, "from"> = {},
): ImportRegistryResult {
  if (!isObj(input) || input["version"] !== 3) {
    throw new Error('Expected a code-list registry with schema "version": 3.');
  }
  const ctx: MapContext = {
    warnings: [],
    unknownFields: new Map(),
    ext: {
      origin: new Map(),
      status: new Map(),
      legacyNumericCodes: new Map(),
      detail: new Map(),
      paramTypes: new Map(),
    },
    surfaces: Array.isArray(input["surfaces"])
      ? input["surfaces"].map(String)
      : [...DEFAULT_SURFACES],
    extraSurfaces: new Set(),
  };
  const entries = codeEntries(input["codes"]);
  // A Map (then Object.fromEntries): a "__proto__" code stays a key, so validation reports it.
  const byCode = new Map<string, Json>();
  for (const [code, def] of entries) {
    if (byCode.has(code)) {
      ctx.warnings.push(
        `duplicate code "${code}": the first definition is kept, later ones are ignored`,
      );
      continue;
    }
    byCode.set(code, mapCode(code, def, ctx));
  }
  const codes = Object.fromEntries(byCode);
  const version = options.version ?? contractVersion(input);
  ctx.warnings.push(...unknownFieldsWarning(ctx.unknownFields));
  const canonical = toRegistryJson({
    name: options.name ?? (typeof input["name"] === "string" ? input["name"] : "errors"),
    version: version ?? "1.0.0",
    typeBase:
      options.typeBase ?? (typeof input["typeBase"] === "string" ? input["typeBase"] : undefined),
    surfaces: [...ctx.surfaces, ...[...ctx.extraSurfaces].toSorted()],
    domains: mapDomains(input["domains"]),
    enums: isObj(input["enums"]) ? input["enums"] : {},
    codes,
    retired: mapRetired(input["retired"]),
    extensions: codeListExtensions(input, ctx.ext),
  });
  const registry = asTheSourceHasIt(canonical, {
    codes: new Set(byCode.keys()),
    domains: mapDomains(input["domains"]),
    enums: input["enums"],
  });
  return {
    registry,
    issues: [...validateRegistry(registry), ...legacyNumberIssues(registry)],
    warnings: ctx.warnings,
    codes: byCode.size,
    versioned: version !== undefined,
  };
}

/** The warning of a code list imported without a contract version. */
const UNVERSIONED_WARNING =
  'code-list-v3 has no contract version (contractVersion): using "1.0.0". Pass --contract-version, or "contract diff --require-bump" cannot tell imports apart';

/**
 * Convert a registry from another format (`code-list-v3`), or normalize a typedintl registry
 * (`typedintl`), to the canonical `typedintl/errors-registry@1` projection.
 *
 * @param input - The parsed registry.
 * @param options - Input format, contract name and version.
 * @returns The canonical registry, its issues and warnings.
 */
export function importRegistry(
  input: unknown,
  options: ImportRegistryOptions,
): ImportRegistryResult {
  if (options.from === "code-list-v3") {
    const result = importCodeListV3(input, options);
    return result.versioned
      ? result
      : { ...result, warnings: [...result.warnings, UNVERSIONED_WARNING] };
  }
  const source = isObj(input) ? input : {};
  const sourceCodes = new Set(Object.keys(isObj(source["codes"]) ? source["codes"] : {}));
  const registry = asTheSourceHasIt(
    toRegistryJson({
      ...source,
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.version === undefined ? {} : { version: options.version }),
      ...(options.typeBase === undefined ? {} : { typeBase: options.typeBase }),
    }),
    { codes: sourceCodes, domains: source["domains"], enums: source["enums"] },
  );
  const output = isObj(registry["codes"]) ? registry["codes"] : {};
  const codes = [...sourceCodes].filter((code) => Object.hasOwn(output, code)).length;
  return { registry, issues: validateRegistry(registry), warnings: [], codes, versioned: true };
}
