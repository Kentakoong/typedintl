import type { JsonValue, ParamType, RegistryJson } from "@typedintl/core/errors";
import { registryHash } from "../contract/registry-hash.js";

/**
 * Shared model and naming helpers of the Go and Python error emitters: a typed view of the
 * canonical registry JSON, identifier conversion with collision-safe allocation, and escaping
 * for string literals and line comments. Every registry string reaches generated code through
 * {@link quoteString} or {@link commentText}.
 */

/** One param (or object field) of a code. Lists carry `of`, objects carry `fields`. */
export interface ParamModel {
  /** Wire name (camelCase or whatever the registry declares). */
  readonly name: string;
  /** Declared type. */
  readonly type: ParamType;
  /** `true` for optional params. */
  readonly optional: boolean;
  /** Enum name for `enum` params. */
  readonly enumName: string | undefined;
  /** Item definition of a `list` (its `name` is empty). */
  readonly of: ParamModel | undefined;
  /** Fields of an `object` list item. */
  readonly fields: readonly ParamModel[];
  /** Documentation only. */
  readonly description: string | undefined;
}

/** Deprecation notice of a code. */
export interface DeprecationModel {
  /** Contract version that deprecated the code. */
  readonly since: string | undefined;
  /** Code to use instead. */
  readonly replacedBy: string | undefined;
  /** Why it was deprecated. */
  readonly reason: string | undefined;
}

/** A vendor field (`x-*`) of a code. */
export interface ExtensionModel {
  /** Field name, e.g. `x-acme`. */
  readonly name: string;
  /** Its value, as the canonical registry has it. */
  readonly value: JsonValue;
  /** Its value as compact JSON text (keys sorted, as in the canonical registry). */
  readonly json: string;
}

/** One code of the registry, defaults filled in. */
export interface CodeModel {
  /** Dotted code, e.g. `auth.email_taken`. */
  readonly code: string;
  /** `server`, `client` or `both`. */
  readonly origin: string;
  /** HTTP status; absent for client-only codes. */
  readonly status: number | undefined;
  /** Surface. */
  readonly surface: string;
  /** Whether a retry may succeed. */
  readonly retryable: boolean;
  /** Whether `detail` may carry server text. */
  readonly safeDetails: boolean;
  /** Developer-facing title. */
  readonly title: string | undefined;
  /** Documentation only. */
  readonly description: string | undefined;
  /** Deprecation notice. */
  readonly deprecated: DeprecationModel | undefined;
  /** Params, required ones first, each group in wire-name order. */
  readonly params: readonly ParamModel[];
  /** Vendor fields (`x-*`), by name. */
  readonly extensions: readonly ExtensionModel[];
}

/** A typed view of the canonical registry JSON. */
export interface RegistryModel {
  /** Contract id. */
  readonly name: string;
  /** Contract version. */
  readonly version: string;
  /** Problem `type` prefix (`urn:typedintl:` when the registry has none). */
  readonly typeBase: string;
  /** {@link registryHash} of the registry: the contract hash the lock records too. */
  readonly sha256: string;
  /** Enums, sorted by name. */
  readonly enums: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** Codes, sorted. */
  readonly codes: readonly CodeModel[];
}

type JsonObject = { readonly [key: string]: JsonValue };

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const asObject = (value: JsonValue | undefined): JsonObject => (isJsonObject(value) ? value : {});

const asString = (value: JsonValue | undefined): string | undefined =>
  typeof value === "string" ? value : undefined;

const PARAM_TYPES: ReadonlySet<string> = new Set<ParamType>([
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

function isParamType(value: string | undefined): value is ParamType {
  return value !== undefined && PARAM_TYPES.has(value);
}

function paramModel(name: string, raw: JsonValue | undefined): ParamModel {
  const def = asObject(raw);
  const type = asString(def["type"]);
  const of = def["of"];
  return {
    name,
    type: isParamType(type) ? type : "string",
    optional: def["optional"] === true,
    enumName: asString(def["enum"]),
    of: of === undefined ? undefined : paramModel("", of),
    fields: paramList(def["fields"]),
    description: asString(def["description"]),
  };
}

/** Params of a definition: required first, then optional, each group in wire-name order. */
function paramList(raw: JsonValue | undefined): ParamModel[] {
  const params = Object.entries(asObject(raw)).map(([name, def]) => paramModel(name, def));
  const byName = (left: ParamModel, right: ParamModel): number =>
    left.name < right.name ? -1 : Number(left.name > right.name);
  return [
    ...params.filter((param) => !param.optional).toSorted(byName),
    ...params.filter((param) => param.optional).toSorted(byName),
  ];
}

function deprecationModel(raw: JsonValue | undefined): DeprecationModel | undefined {
  if (raw === undefined) return undefined;
  const def = asObject(raw);
  return {
    since: asString(def["since"]),
    replacedBy: asString(def["replacedBy"]),
    reason: asString(def["reason"]),
  };
}

function codeModel(code: string, raw: JsonValue | undefined): CodeModel {
  const def = asObject(raw);
  const status = def["status"];
  return {
    code,
    origin: asString(def["origin"]) ?? "server",
    status: typeof status === "number" ? status : undefined,
    surface: asString(def["surface"]) ?? "toast",
    retryable: def["retryable"] === true,
    safeDetails: def["safeDetails"] === true,
    title: asString(def["title"]),
    description: asString(def["description"]),
    deprecated: deprecationModel(def["deprecated"]),
    params: paramList(def["params"]),
    extensions: Object.keys(def)
      .filter((name) => name.startsWith("x-") && name.length > 2)
      .toSorted()
      .map((name) => ({
        name,
        value: def[name] ?? null,
        json: JSON.stringify(def[name] ?? null),
      })),
  };
}

/**
 * Build the emitter model from a validated canonical registry.
 *
 * @param json - Output of `toRegistryJson` (already validated).
 * @returns The typed model, with the registry's contract hash.
 */
export function registryModel(json: RegistryJson): RegistryModel {
  const enums = Object.entries(asObject(json["enums"])).map(([name, values]) => ({
    name,
    values: Array.isArray(values) ? values.filter((value) => typeof value === "string") : [],
  }));
  return {
    name: asString(json["name"]) ?? "",
    version: asString(json["version"]) ?? "",
    typeBase: asString(json["typeBase"]) ?? "urn:typedintl:",
    sha256: registryHash(json),
    enums: enums.toSorted((left, right) => (left.name < right.name ? -1 : 1)),
    codes: Object.entries(asObject(json["codes"])).map(([code, def]) => codeModel(code, def)),
  };
}

/** `true` when the server may send the code (origin `server` or `both`). */
export const isServerCode = (code: CodeModel): boolean => code.origin !== "client";

/** Printable ASCII without spaces, as a header value must be. */
const HEADER_VALUE_RE = /^[!-~]+$/u;

/**
 * `name@version` for the `Typedintl-Contract` header, or `""` when it is not header-safe.
 *
 * @param model - Registry model.
 * @returns The header value.
 */
export function contractHeader(model: RegistryModel): string {
  const value = `${model.name}@${model.version}`;
  return HEADER_VALUE_RE.test(value) ? value : "";
}

// ---------------------------------------------------------------------------------------------
// Escaping

const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;
const MAX_BMP = 0xff_ff;
const SURROGATE_MIN = 0xd8_00;
const SURROGATE_MAX = 0xdf_ff;
const HEX = 16;

function escapeCodePoint(char: string): string {
  const point = char.codePointAt(0) ?? 0;
  if (char === '"' || char === "\\") return `\\${char}`;
  if (point >= FIRST_PRINTABLE && point <= LAST_PRINTABLE) return char;
  if (point >= SURROGATE_MIN && point <= SURROGATE_MAX) return "\\ufffd";
  if (point <= MAX_BMP) return `\\u${point.toString(HEX).padStart(4, "0")}`;
  return `\\U${point.toString(HEX).padStart(8, "0")}`;
}

/**
 * A double-quoted string literal valid in both Go and Python: printable ASCII as is, `"` and `\`
 * escaped, everything else as `\uXXXX` / `\UXXXXXXXX` (lone surrogates become U+FFFD). The
 * result is pure printable ASCII, so no registry value can end the literal or the line.
 *
 * @param value - Any string.
 * @returns The quoted literal.
 */
export function quoteString(value: string): string {
  let out = '"';
  for (const char of value) out += escapeCodePoint(char);
  return `${out}"`;
}

/** Control, format (bidi overrides, BOM), line/paragraph separators and lone surrogates. */
const UNSAFE_COMMENT_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu;
const SPACES_RE = /\s+/gu;

/**
 * Text for a single-line `//` (Go) or `#` (Python) comment: control and format characters
 * (including every line terminator and bidi override) become spaces, runs of whitespace collapse.
 *
 * @param value - Any value; non-strings give `""`.
 * @returns Comment-safe text.
 */
export function commentText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replaceAll(UNSAFE_COMMENT_RE, " ").replaceAll(SPACES_RE, " ").trim();
}

// ---------------------------------------------------------------------------------------------
// Names

const WORD_SPLIT_RE = /[._]+/u;
const LOWER_UPPER_RE = /([a-z0-9])([A-Z])/gu;
/** The last capital of an acronym before a word (`HTTPServer`); a lookahead, so linear. */
const ACRONYM_RE = /([A-Z])(?=[A-Z][a-z])/gu;
const DIGIT_START_RE = /^\d/u;

/**
 * Words of a dotted, snake_case or camelCase name: `auth.email_taken` gives
 * `["auth", "email", "taken"]`, `resetsAtUTC` gives `["resets", "At", "UTC"]`.
 *
 * @param name - Code, enum, enum value or param name.
 * @returns Non-empty words.
 */
export function nameWords(name: string): string[] {
  return name
    .replaceAll(LOWER_UPPER_RE, "$1_$2")
    .replaceAll(ACRONYM_RE, "$1_")
    .split(WORD_SPLIT_RE)
    .filter((word) => word.length > 0);
}

/**
 * Go initialisms kept upper case (`id` gives `ID`, `otp` gives `OTP`): the lists of the Go code
 * review comments and staticcheck (ST1003), plus common API words (AI, CSV, CVC, FX, MFA, OS, OTP,
 * PDF, QR, SMS, TOTP, VAT).
 */
const GO_INITIALISMS: ReadonlySet<string> = new Set([
  "ACL",
  "AI",
  "AMQP",
  "API",
  "ASCII",
  "CPU",
  "CSS",
  "CSV",
  "CVC",
  "DB",
  "DNS",
  "EOF",
  "FX",
  "GID",
  "GUID",
  "HTML",
  "HTTP",
  "HTTPS",
  "ID",
  "IP",
  "JSON",
  "LHS",
  "MFA",
  "OS",
  "OTP",
  "PDF",
  "QPS",
  "QR",
  "RAM",
  "RHS",
  "RPC",
  "RTP",
  "SIP",
  "SKU",
  "SLA",
  "SMS",
  "SMTP",
  "SQL",
  "SSH",
  "TCP",
  "TLS",
  "TOTP",
  "TS",
  "TTL",
  "UDP",
  "UI",
  "UID",
  "URI",
  "URL",
  "UTF8",
  "UUID",
  "VAT",
  "VM",
  "XML",
  "XMPP",
  "XSRF",
  "XSS",
]);

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A word of a Go name: an initialism in upper case (`id` gives `ID`), the plural of one as the
 * initialism and a lower-case `s` (`ids` gives `IDs`, `Urls` gives `URLs`; a word that is an
 * initialism itself, such as `os` or `ts`, stays one), else capitalized.
 */
function goWord(word: string): string {
  const upper = word.toUpperCase();
  if (GO_INITIALISMS.has(upper)) return upper;
  const single = upper.slice(0, -1);
  return word.endsWith("s") && GO_INITIALISMS.has(single) ? `${single}s` : capitalize(word);
}

/** Prefix for names that would otherwise be empty or start with a digit. */
function guardStart(name: string, prefix: string): string {
  return name.length === 0 || DIGIT_START_RE.test(name) ? `${prefix}${name}` : name;
}

/**
 * Exported Go name: `auth.email_taken` gives `AuthEmailTaken`, `userId` gives `UserID`,
 * `user_ids` gives `UserIDs`.
 *
 * @param name - Registry name.
 * @returns A Go identifier starting with an upper-case letter.
 */
export function goName(name: string): string {
  const pascal = nameWords(name)
    .map((word) => goWord(word))
    .join("");
  return guardStart(pascal, "P");
}

/**
 * Python class name: `auth.email_taken` gives `AuthEmailTaken`.
 *
 * @param name - Registry name.
 * @returns A PascalCase identifier.
 */
export function pyClassName(name: string): string {
  return guardStart(
    nameWords(name)
      .map((word) => capitalize(word))
      .join(""),
    "P",
  );
}

/**
 * Python function or argument name: `auth.email_taken` gives `auth_email_taken`, `resetsAt`
 * gives `resets_at`. Never starts with `_` (so it cannot shadow the private helpers).
 *
 * @param name - Registry name.
 * @returns A snake_case identifier.
 */
export function pySnakeName(name: string): string {
  const snake = nameWords(name)
    .map((word) => word.toLowerCase())
    .join("_");
  return guardStart(snake, "p_");
}

/** Allocates unique identifiers: a taken name gets the first free numeric suffix. */
export class NameAllocator {
  readonly #used = new Set<string>();
  readonly #separator: string;

  /**
   * @param reserved - Names that are never handed out.
   * @param separator - Between a name and its numeric suffix (`""` for Go, `"_"` for snake_case).
   */
  constructor(reserved: Iterable<string>, separator = "") {
    for (const name of reserved) this.#used.add(name);
    this.#separator = separator;
  }

  /**
   * Reserve `base`, or `base2`, `base3`, ... when it is taken.
   *
   * @param base - Preferred name.
   * @returns The allocated name.
   */
  take(base: string): string {
    let name = base;
    for (let index = 2; this.#used.has(name); index += 1) {
      name = `${base}${this.#separator}${index}`;
    }
    this.#used.add(name);
    return name;
  }
}

/**
 * Align rows into columns the way `gofmt` does: each cell but the last is padded to the widest
 * cell of its column plus one space. Callers pass only rows gofmt aligns together (consecutive
 * lines without comments between them).
 *
 * @param rows - Cells per row (ASCII).
 * @returns One line per row, without indentation.
 */
export function alignColumns(rows: readonly (readonly string[])[]): string[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, index) => {
      if (index < row.length - 1) widths[index] = Math.max(widths[index] ?? 0, cell.length);
    });
  }
  return rows.map((row) =>
    row
      .map((cell, index) => (index < row.length - 1 ? cell.padEnd(widths[index] ?? 0) : cell))
      .join(" "),
  );
}
