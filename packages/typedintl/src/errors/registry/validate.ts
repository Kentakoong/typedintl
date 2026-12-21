import { isObj } from "@typedintl/shared";
import { DEFAULT_SURFACES, definitionOf } from "../define.js";
import { isVendorKey } from "./canonical.js";
import { isTransportCode } from "./transport.js";
import type { RegistryInput } from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

/** One problem found by {@link validateRegistry}. */
export interface RegistryIssue {
  /** Dotted location inside the registry, e.g. `codes.auth.email_taken.params.email`. */
  readonly path: string;
  /** What is wrong. */
  readonly message: string;
}

/**
 * Identifiers (code segments, domain ids, enum names and values, param and field names) are at
 * most 64 characters: they become identifiers in generated code and keys of catalogs.
 */
/** Code naming rule: 2 to 4 lowercase segments of at most 64 characters. */
export const CODE_RE = /^[a-z][a-z0-9_]{0,63}(?:\.[a-z][a-z0-9_]{0,63}){1,3}$/u;
const SEGMENT_RE = /^[a-z][a-z0-9_]{0,63}$/u;
const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
const ENUM_VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9_]{0,63}$/u;
const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/u;
/** Contract names end up in the `Typedintl-Contract` header and generated code comments. */
const NAME_RE = /^[A-Za-z0-9@][A-Za-z0-9@._/-]*$/u;
/** An absolute URI (scheme, then printable ASCII without spaces). */
const TYPE_BASE_RE = /^[A-Za-z][A-Za-z0-9+.-]*:[!-~]*$/u;
/** Problems are HTTP error responses. */
const MIN_STATUS = 400;
const MAX_STATUS = 599;
/** Names that collide with `Object.prototype` lookups (and that TypeScript drops). */
const UNSAFE_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
const UNSAFE_MESSAGE = "__proto__, constructor and prototype cannot be used as names";

/** First segments reserved for catalog sections (`errors.enums`, `errors.generic`, ...). */
export const RESERVED_SEGMENTS: readonly string[] = ["enums", "generic", "support", "fields"];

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
const ORIGINS = new Set(["server", "client", "both"]);

/** Known keys at each level of the format (`additionalProperties: false` in the JSON Schema). */
const REGISTRY_KEYS: ReadonlySet<string> = new Set([
  "$schema",
  "name",
  "version",
  "typeBase",
  "surfaces",
  "domains",
  "enums",
  "codes",
  "context",
  "retired",
  "extensions",
]);
const DOMAIN_KEYS: ReadonlySet<string> = new Set(["id", "owner", "description"]);
const CODE_KEYS: ReadonlySet<string> = new Set([
  "origin",
  "status",
  "surface",
  "retryable",
  "safeDetails",
  "params",
  "since",
  "title",
  "description",
  "visibility",
  "deprecated",
]);
const DEPRECATED_KEYS: ReadonlySet<string> = new Set(["since", "replacedBy", "reason"]);
const RETIRED_KEYS: ReadonlySet<string> = new Set(["code", "since", "reason"]);
const PARAM_BASE_KEYS = ["type", "optional", "description"];
/** Keys of a param definition, by type (`enum`, `of` and `fields` only where they apply). */
const paramKeys = (type: string): ReadonlySet<string> =>
  new Set([
    ...PARAM_BASE_KEYS,
    ...(type === "enum" ? ["enum"] : []),
    ...(type === "list" ? ["of"] : []),
    ...(type === "object" ? ["fields"] : []),
  ]);

type Report = (path: string, message: string) => void;

const join = (path: string, key: string): string => (path === "" ? key : `${path}.${key}`);

/** Reports every own key of `value` outside `known`. */
function checkKeys(path: string, value: object, known: ReadonlySet<string>, report: Report): void {
  for (const key of Object.keys(value)) {
    if (!known.has(key)) report(join(path, key), `unknown field "${key}"`);
  }
}

/** Reports `value[key]` when it is set but not a string. */
function checkString(
  path: string,
  value: Record<string, unknown>,
  key: string,
  report: Report,
): void {
  if (value[key] !== undefined && typeof value[key] !== "string") {
    report(join(path, key), "must be a string");
  }
}

interface CodeContext {
  readonly codes: Readonly<Record<string, unknown>>;
  readonly domains: ReadonlySet<string>;
  readonly surfaces: ReadonlySet<string>;
  readonly enums: ReadonlySet<string>;
  readonly retired: ReadonlySet<string>;
  readonly report: Report;
}

/** Ids of `domains`, given as strings or `{ id }` objects. */
function collectDomains(raw: unknown, report: Report): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(raw)) {
    report("domains", "must be an array of domain ids or { id } objects");
    return ids;
  }
  raw.forEach((entry: unknown, index) => {
    const id = isObj(entry) ? entry["id"] : entry;
    if (isObj(entry)) {
      checkKeys(`domains.${index}`, entry, DOMAIN_KEYS, report);
      checkString(`domains.${index}`, entry, "owner", report);
      checkString(`domains.${index}`, entry, "description", report);
    }
    if (typeof id !== "string" || !SEGMENT_RE.test(id)) {
      report(`domains.${index}`, "domain id must match ^[a-z][a-z0-9_]{0,63}$");
    } else if (RESERVED_SEGMENTS.includes(id)) {
      report(`domains.${index}`, `"${id}" is reserved for catalog sections`);
    } else if (UNSAFE_NAMES.has(id)) {
      report(`domains.${index}`, UNSAFE_MESSAGE);
    } else if (ids.has(id)) {
      report(`domains.${index}`, `duplicate domain "${id}"`);
    }
    if (typeof id === "string") ids.add(id);
  });
  return ids;
}

function collectStrings(raw: unknown, path: string, report: Report): Set<string> | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string" && item.length > 0)) {
    report(path, "must be an array of non-empty strings");
    return new Set();
  }
  const values = new Set<string>();
  for (const item of raw.filter((entry) => typeof entry === "string")) {
    if (values.has(item)) report(path, `duplicate value "${item}"`);
    values.add(item);
  }
  return values;
}

function collectEnums(raw: unknown, report: Report): Set<string> {
  const names = new Set<string>();
  if (raw === undefined) return names;
  if (!isObj(raw)) {
    report("enums", "must be an object of enum name to values");
    return names;
  }
  for (const [name, values] of Object.entries(raw)) {
    names.add(name);
    if (!SEGMENT_RE.test(name)) {
      report(`enums.${name}`, "enum name must match ^[a-z][a-z0-9_]{0,63}$");
    }
    if (UNSAFE_NAMES.has(name)) report(`enums.${name}`, UNSAFE_MESSAGE);
    if (!Array.isArray(values) || values.length === 0) {
      report(`enums.${name}`, "must be a non-empty array of values");
      continue;
    }
    const seen = new Set<unknown>();
    for (const value of values) {
      if (typeof value !== "string" || !ENUM_VALUE_RE.test(value)) {
        report(
          `enums.${name}`,
          `value ${JSON.stringify(value)} must match ^[A-Za-z0-9][A-Za-z0-9_]{0,63}$`,
        );
      } else if (seen.has(value)) {
        report(`enums.${name}`, `duplicate value "${value}"`);
      } else if (UNSAFE_NAMES.has(value)) {
        report(`enums.${name}`, `value "${value}": ${UNSAFE_MESSAGE}`);
      }
      seen.add(value);
    }
  }
  return names;
}

function collectRetired(raw: unknown, report: Report): Set<string> {
  const codes = new Set<string>();
  if (raw === undefined) return codes;
  if (!Array.isArray(raw)) {
    report("retired", "must be an array of { code, since } objects");
    return codes;
  }
  raw.forEach((entry: unknown, index) => {
    const path = `retired.${index}`;
    if (!isObj(entry) || typeof entry["code"] !== "string") {
      report(path, "must be an object with a string `code`");
      return;
    }
    const { code } = entry;
    checkKeys(path, entry, RETIRED_KEYS, report);
    checkString(path, entry, "since", report);
    checkString(path, entry, "reason", report);
    if (!CODE_RE.test(code)) report(`${path}.code`, `"${code}" is not a valid code`);
    else if (codes.has(code)) report(`${path}.code`, `"${code}" is retired twice`);
    codes.add(code);
  });
  return codes;
}

/** Checks one param definition. `inList` allows `object` (only valid as a list item). */
function checkParam(path: string, def: unknown, ctx: CodeContext, inList: boolean): void {
  const { report } = ctx;
  if (!isObj(def) || typeof def["type"] !== "string" || !PARAM_TYPES.has(def["type"])) {
    report(path, `must be { type } with type one of ${[...PARAM_TYPES].join(", ")}`);
    return;
  }
  const { type, optional } = def;
  checkKeys(path, def, paramKeys(type), report);
  checkString(path, def, "description", report);
  // Builders from `p` carry an `optional()` method; JSON registries a boolean.
  if (optional !== undefined && typeof optional !== "boolean" && typeof optional !== "function") {
    report(`${path}.optional`, "must be a boolean");
  }
  if (type === "enum") {
    const name = def["enum"];
    if (typeof name !== "string" || !ctx.enums.has(name)) {
      report(`${path}.enum`, `must name a declared enum (got ${JSON.stringify(name)})`);
    }
  } else if (type === "list") {
    if (inList) report(path, "lists cannot be nested");
    else checkParam(`${path}.of`, def["of"], ctx, true);
  } else if (type === "object") {
    checkObjectParam(path, def["fields"], ctx, inList);
  }
}

function checkObjectParam(path: string, fields: unknown, ctx: CodeContext, inList: boolean): void {
  if (!inList) {
    ctx.report(path, "object params are only allowed as list items");
    return;
  }
  if (!isObj(fields) || Object.keys(fields).length === 0) {
    ctx.report(`${path}.fields`, "must be a non-empty object of field definitions");
    return;
  }
  for (const [name, field] of Object.entries(fields)) {
    if (!PARAM_NAME_RE.test(name))
      ctx.report(`${path}.fields.${name}`, "field names must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$");
    else if (UNSAFE_NAMES.has(name)) ctx.report(`${path}.fields.${name}`, UNSAFE_MESSAGE);
    if (isObj(field) && (field["type"] === "list" || field["type"] === "object")) {
      ctx.report(`${path}.fields.${name}`, "object fields must be scalar");
    } else {
      checkParam(`${path}.fields.${name}`, field, ctx, false);
    }
  }
}

function checkParams(path: string, params: unknown, ctx: CodeContext): void {
  if (params === undefined) return;
  if (!isObj(params)) {
    ctx.report(path, "must be an object of param definitions");
    return;
  }
  for (const [name, def] of Object.entries(params)) {
    if (!PARAM_NAME_RE.test(name)) {
      ctx.report(`${path}.${name}`, "param names must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$");
    } else if (UNSAFE_NAMES.has(name)) {
      ctx.report(`${path}.${name}`, UNSAFE_MESSAGE);
    }
    checkParam(`${path}.${name}`, def, ctx, false);
  }
}

/**
 * Context params: an object of required param definitions (no `object`, which is only a list
 * item). Returns their names, so codes can be checked for params that take one.
 */
function checkContext(raw: unknown, ctx: CodeContext): Set<string> {
  const names = new Set<string>();
  if (raw === undefined) return names;
  if (!isObj(raw)) {
    ctx.report("context", "must be an object of param definitions");
    return names;
  }
  checkParams("context", raw, ctx);
  for (const [name, def] of Object.entries(raw)) {
    names.add(name);
    if (isObj(def) && def["optional"] === true) {
      ctx.report(
        `context.${name}.optional`,
        "context params are always filled in: none is optional",
      );
    }
  }
  return names;
}

/** Code params that take the name of a context param (the client fills that name in). */
function checkContextNames(
  code: string,
  def: unknown,
  context: ReadonlySet<string>,
  report: Report,
): void {
  const params = isObj(def) ? def["params"] : undefined;
  if (context.size === 0 || !isObj(params)) return;
  for (const name of Object.keys(params)) {
    if (context.has(name)) {
      report(
        `codes.${code}.params.${name}`,
        `"${name}" is a context param, which the client fills in`,
      );
    }
  }
}

/** Naming rules of one code: pattern, declared domain, reserved segments, retired reuse. */
function checkCodeName(code: string, ctx: CodeContext): void {
  const path = `codes.${code}`;
  if (!CODE_RE.test(code)) {
    ctx.report(
      path,
      "code must match ^[a-z][a-z0-9_]{0,63}(\\.[a-z][a-z0-9_]{0,63}){1,3}$ (2 to 4 segments)",
    );
  }
  if (code.split(".").some((segment) => UNSAFE_NAMES.has(segment))) {
    ctx.report(path, `code segments: ${UNSAFE_MESSAGE}`);
  }
  const domain = code.split(".")[0] ?? "";
  if (RESERVED_SEGMENTS.includes(domain)) {
    ctx.report(path, `first segment "${domain}" is reserved for catalog sections`);
  } else if (!ctx.domains.has(domain)) {
    ctx.report(path, `first segment "${domain}" is not a declared domain`);
  }
  if (ctx.retired.has(code)) ctx.report(path, "code is retired and can never be redefined");
  const segments = code.split(".");
  for (let end = 1; end < segments.length; end++) {
    const prefix = segments.slice(0, end).join(".");
    if (Object.hasOwn(ctx.codes, prefix)) {
      ctx.report(path, `code "${prefix}" is a prefix of this code (no code may prefix another)`);
    }
  }
}

function checkStatus(path: string, def: Record<string, unknown>, ctx: CodeContext): void {
  const status = def["status"];
  if (status === undefined) {
    if (def["origin"] !== "client")
      ctx.report(`${path}.status`, "required unless origin is client");
    return;
  }
  if (
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < MIN_STATUS ||
    status > MAX_STATUS
  ) {
    ctx.report(`${path}.status`, "must be an HTTP error status between 400 and 599");
  }
}

function checkFlags(path: string, def: Record<string, unknown>, ctx: CodeContext): void {
  for (const flag of ["retryable", "safeDetails"]) {
    if (def[flag] !== undefined && typeof def[flag] !== "boolean") {
      ctx.report(`${path}.${flag}`, "must be a boolean");
    }
  }
  const { origin, surface, visibility } = def;
  if (origin !== undefined && (typeof origin !== "string" || !ORIGINS.has(origin))) {
    ctx.report(`${path}.origin`, "must be server, client or both");
  }
  if (surface !== undefined && (typeof surface !== "string" || !ctx.surfaces.has(surface))) {
    ctx.report(`${path}.surface`, `must be one of ${[...ctx.surfaces].join(", ")}`);
  }
  if (visibility !== undefined && visibility !== "public" && visibility !== "internal") {
    ctx.report(`${path}.visibility`, "must be public or internal");
  }
}

/**
 * `deprecated` is a `{ since, replacedBy, reason }` object; `replacedBy` names another code of
 * the registry, and a public code is never replaced by an internal one.
 */
function checkDeprecated(code: string, def: Record<string, unknown>, ctx: CodeContext): void {
  const path = `codes.${code}.deprecated`;
  const { deprecated } = def;
  if (deprecated === undefined) return;
  if (!isObj(deprecated)) {
    ctx.report(path, "must be an object { since?, replacedBy?, reason? }");
    return;
  }
  checkKeys(path, deprecated, DEPRECATED_KEYS, ctx.report);
  for (const key of DEPRECATED_KEYS) checkString(path, deprecated, key, ctx.report);
  const { replacedBy } = deprecated;
  if (typeof replacedBy !== "string") return;
  const target = Object.hasOwn(ctx.codes, replacedBy) ? ctx.codes[replacedBy] : undefined;
  if (replacedBy === code) {
    ctx.report(`${path}.replacedBy`, "a code cannot replace itself");
  } else if (ctx.retired.has(replacedBy)) {
    ctx.report(`${path}.replacedBy`, `"${replacedBy}" is retired`);
  } else if (target === undefined) {
    ctx.report(`${path}.replacedBy`, `"${replacedBy}" is not a code of this registry`);
  } else if (
    def["visibility"] !== "internal" &&
    isObj(target) &&
    target["visibility"] === "internal"
  ) {
    ctx.report(
      `${path}.replacedBy`,
      `"${replacedBy}" is internal; a public code cannot be replaced by an internal one`,
    );
  }
}

function checkCodeDef(code: string, def: unknown, ctx: CodeContext): void {
  const path = `codes.${code}`;
  if (!isObj(def)) {
    ctx.report(path, "must be an object");
    return;
  }
  // Known fields, plus `x-*` vendor fields holding JSON data.
  for (const [key, value] of Object.entries(def)) {
    if (isVendorKey(key)) checkVendorJson(join(path, key), value, ctx.report);
    else if (!CODE_KEYS.has(key)) ctx.report(join(path, key), `unknown field "${key}"`);
  }
  for (const key of ["since", "title", "description"]) checkString(path, def, key, ctx.report);
  checkStatus(path, def, ctx);
  checkFlags(path, def, ctx);
  checkParams(`${path}.params`, def["params"], ctx);
  checkDeprecated(code, def, ctx);
  const params = def["params"];
  if (isTransportCode(code) && isObj(params) && Object.keys(params).length > 0) {
    ctx.report(`${path}.params`, "transport codes cannot declare params");
  }
}

/**
 * `extensions` is passed through uninterpreted, but its keys reach every consumer of the canonical
 * JSON: `__proto__`, `constructor` and `prototype` are rejected at any depth. Iterative, so deep
 * JSON cannot overflow the stack.
 */
function checkExtensions(extensions: unknown, report: Report): void {
  if (extensions === undefined) return;
  if (!isObj(extensions)) {
    report("extensions", "must be an object");
    return;
  }
  checkVendorJson("extensions", extensions, report);
}

/** Vendor data (`extensions`, a code's `x-*` fields): no unsafe name at any depth. */
function checkVendorJson(root: string, data: unknown, report: Report): void {
  const pending: (readonly [path: string, value: unknown])[] = [[root, data]];
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [path, value] = entry;
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) pending.push([`${path}.${index}`, item]);
    } else if (isObj(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (UNSAFE_NAMES.has(key)) report(join(path, key), UNSAFE_MESSAGE);
        else pending.push([join(path, key), child]);
      }
    }
  }
}

function checkHeader(input: Record<string, unknown>, report: Report): void {
  checkKeys("", input, REGISTRY_KEYS, report);
  checkString("", input, "$schema", report);
  checkExtensions(input["extensions"], report);
  const { name, version, typeBase } = input;
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    report("name", "must match ^[A-Za-z0-9@][A-Za-z0-9@._/-]*$, e.g. example-api or @acme/api");
  }
  if (typeof version !== "string" || !VERSION_RE.test(version)) {
    report("version", "must be a semver version such as 1.0.0");
  }
  if (typeBase !== undefined && (typeof typeBase !== "string" || !TYPE_BASE_RE.test(typeBase))) {
    report("typeBase", "must be an absolute URI such as https://errors.example.com/");
  }
}

function registryIssues(input: unknown): readonly RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const report: Report = (path, message) => {
    issues.push({ path, message });
  };
  if (!isObj(input)) {
    report("", "registry must be an object");
    return issues;
  }
  checkHeader(input, report);
  const codes = input["codes"];
  const ctx: CodeContext = {
    codes: isObj(codes) ? codes : {},
    domains: collectDomains(input["domains"], report),
    surfaces: collectStrings(input["surfaces"], "surfaces", report) ?? new Set(DEFAULT_SURFACES),
    enums: collectEnums(input["enums"], report),
    retired: collectRetired(input["retired"], report),
    report,
  };
  const context = checkContext(input["context"], ctx);
  if (!isObj(codes)) {
    report("codes", "must be an object of code definitions");
    return issues;
  }
  for (const [code, def] of Object.entries(codes)) {
    checkCodeName(code, ctx);
    checkCodeDef(code, def, ctx);
    checkContextNames(code, def, context, report);
  }
  return issues;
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
 */
function extendsIssues(input: RegistryInput): RegistryIssue[] {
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
 * Validate a registry against the `typedintl/errors-registry@1` rules: shape (unknown fields are
 * rejected at every level, as the JSON Schema's `additionalProperties: false`), code naming
 * (2 to 4 segments, declared domain first, reserved sections), the no-prefix rule, retired codes
 * (valid, unique, never reused), deprecations (`replacedBy` names another non-retired code, never
 * an internal one for a public code), param types and enum references, and context params
 * (required, never the name of a code's param). For a registry from `defineErrors` it also
 * reports `extends` parents that define a name differently. An error client or problem factory
 * runs it in development on first use; the CLI runs it on JSON registries.
 *
 * @param input - A registry object (untrusted JSON is fine).
 * @returns Every issue found; empty when the registry is valid.
 * @example
 * ```ts
 * const issues = validateRegistry(JSON.parse(text));
 * if (issues.length > 0) throw new Error(issues.map((issue) => issue.message).join("\n"));
 * ```
 */
export function validateRegistry(input: unknown): readonly RegistryIssue[] {
  const definition = definitionOf(input);
  const own = registryIssues(input);
  return definition === undefined ? own : [...extendsIssues(definition.input), ...own];
}

/** Outcome of the first-use check of each defined registry: `true`, or what it threw. */
const checked = new WeakMap<object, unknown>();

/**
 * The development-time check of a registry from `defineErrors`, run the first time an error
 * client or problem factory is made from it (the result is kept, so a registry is read once).
 * Nothing in production, for a registry defined with `validate: false` and for one that did not
 * come from `defineErrors`.
 *
 * @param registry - The registry an error client or problem factory is made from.
 */
export function checkDefined(registry: unknown): void {
  // The guard reads `process.env.NODE_ENV` literally, so bundlers fold it to `false` in
  // production builds and drop the validator.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    const definition = definitionOf(registry);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `definition` exists only for an object.
    const key = registry as object;
    if (definition?.validate !== true) return;
    if (!checked.has(key)) {
      try {
        assertValidRegistry(registry);
        checked.set(key, true);
      } catch (error) {
        checked.set(key, error);
      }
    }
    const result = checked.get(key);
    if (result !== true) throw result;
  }
}

/**
 * Throw a `TypeError` listing every issue when `input` is not a valid registry.
 *
 * @param input - A registry object.
 */
export function assertValidRegistry(input: unknown): void {
  throwIfInvalid(input, validateRegistry(input));
}

/**
 * Throw a `TypeError` listing `issues` (of the registry `input`) unless there are none.
 *
 * @param input - The registry the issues belong to (its `name` heads the message).
 * @param issues - Issues found.
 */
export function throwIfInvalid(input: unknown, issues: readonly RegistryIssue[]): void {
  if (issues.length === 0) return;
  const name = isObj(input) && typeof input["name"] === "string" ? input["name"] : "registry";
  const lines = issues.map((issue) => `  - ${issue.path}: ${issue.message}`);
  throw new TypeError(`[typedintl] Invalid error registry "${name}":\n${lines.join("\n")}`);
}
