import { isObj } from "@typedintl/shared";
import { TRANSPORT_CODES } from "./transport.js";

/** One problem found by {@link validateRegistry}. */
export interface RegistryIssue {
  /** Dotted location inside the registry, e.g. `codes.auth.email_taken.params.email`. */
  readonly path: string;
  /** What is wrong. */
  readonly message: string;
}

/** Code naming rule: 2 to 4 lowercase segments. */
export const CODE_RE = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,3}$/u;
const SEGMENT_RE = /^[a-z][a-z0-9_]*$/u;
const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const ENUM_VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9_]*$/u;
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
/** Surfaces used when a registry declares none. */
export const DEFAULT_SURFACES: readonly string[] = ["toast", "field", "form", "screen"];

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

type Report = (path: string, message: string) => void;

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
    if (typeof id !== "string" || !SEGMENT_RE.test(id)) {
      report(`domains.${index}`, "domain id must match ^[a-z][a-z0-9_]*$");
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
  return new Set<string>(raw.filter((item) => typeof item === "string"));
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
    if (!SEGMENT_RE.test(name)) report(`enums.${name}`, "enum name must match ^[a-z][a-z0-9_]*$");
    else if (UNSAFE_NAMES.has(name)) report(`enums.${name}`, UNSAFE_MESSAGE);
    if (!Array.isArray(values) || values.length === 0) {
      report(`enums.${name}`, "must be a non-empty array of values");
      continue;
    }
    const seen = new Set<unknown>();
    for (const value of values) {
      if (typeof value !== "string" || !ENUM_VALUE_RE.test(value)) {
        report(
          `enums.${name}`,
          `value ${JSON.stringify(value)} must match ^[A-Za-z0-9][A-Za-z0-9_]*$`,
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
    const code = isObj(entry) ? entry["code"] : undefined;
    if (typeof code === "string") codes.add(code);
    else report(`retired.${index}`, "must be an object with a string `code`");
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
    if (!PARAM_NAME_RE.test(name)) ctx.report(`${path}.fields.${name}`, "invalid field name");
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
      ctx.report(`${path}.${name}`, "param names must match ^[A-Za-z_][A-Za-z0-9_]*$");
    } else if (UNSAFE_NAMES.has(name)) {
      ctx.report(`${path}.${name}`, UNSAFE_MESSAGE);
    }
    checkParam(`${path}.${name}`, def, ctx, false);
  }
}

/** Naming rules of one code: pattern, declared domain, reserved segments, retired reuse. */
function checkCodeName(code: string, ctx: CodeContext): void {
  const path = `codes.${code}`;
  if (!CODE_RE.test(code)) {
    ctx.report(
      path,
      "code must match ^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*){1,3}$ (2 to 4 segments)",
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

function checkCodeDef(code: string, def: unknown, ctx: CodeContext): void {
  const path = `codes.${code}`;
  if (!isObj(def)) {
    ctx.report(path, "must be an object");
    return;
  }
  checkStatus(path, def, ctx);
  checkFlags(path, def, ctx);
  checkParams(`${path}.params`, def["params"], ctx);
  const deprecated = def["deprecated"];
  const replacedBy = isObj(deprecated) ? deprecated["replacedBy"] : undefined;
  if (typeof replacedBy === "string" && !Object.hasOwn(ctx.codes, replacedBy)) {
    ctx.report(`${path}.deprecated.replacedBy`, `"${replacedBy}" is not a code of this registry`);
  }
  const params = def["params"];
  if (Object.hasOwn(TRANSPORT_CODES, code) && isObj(params) && Object.keys(params).length > 0) {
    ctx.report(`${path}.params`, "transport codes cannot declare params");
  }
}

function checkHeader(input: Record<string, unknown>, report: Report): void {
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

/**
 * Validate a registry against the `typedintl/errors-registry@1` rules: shape, code naming
 * (2 to 4 segments, declared domain first, reserved sections), the no-prefix rule, retired reuse,
 * param types and enum references. `defineErrors` runs it in development; the CLI runs it on JSON
 * registries.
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
  if (!isObj(codes)) {
    report("codes", "must be an object of code definitions");
    return issues;
  }
  for (const [code, def] of Object.entries(codes)) {
    checkCodeName(code, ctx);
    checkCodeDef(code, def, ctx);
  }
  return issues;
}

/**
 * Throw a `TypeError` listing every issue when `input` is not a valid registry.
 *
 * @param input - A registry object.
 */
export function assertValidRegistry(input: unknown): void {
  const issues = validateRegistry(input);
  if (issues.length === 0) return;
  const name = isObj(input) && typeof input["name"] === "string" ? input["name"] : "registry";
  const lines = issues.map((issue) => `  - ${issue.path}: ${issue.message}`);
  throw new TypeError(`[typedintl] Invalid error registry "${name}":\n${lines.join("\n")}`);
}
