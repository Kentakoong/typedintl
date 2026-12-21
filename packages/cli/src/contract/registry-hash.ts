import { createHash } from "node:crypto";
import { toRegistryJson } from "@typedintl/core/errors";
import { isVendorKey } from "@typedintl/core/internal";
import { isObj } from "@typedintl/shared";

/**
 * The one canonical contract hash, shared by the lock (`contract pull`), the headers of generated
 * Go, Python and TypeScript files, and `contract check --against`.
 */

type Json = Record<string, unknown>;

const obj = (value: unknown): Json => (isObj(value) ? value : {});

const omit = (value: unknown, keys: readonly string[]): Json =>
  Object.fromEntries(
    Object.entries(isObj(value) ? value : {}).filter(([key]) => !keys.includes(key)),
  );

function stripParam(def: unknown): unknown {
  if (!isObj(def)) return def;
  const out = omit(def, ["description"]);
  if (isObj(def["of"])) out["of"] = stripParam(def["of"]);
  if (isObj(def["fields"])) {
    out["fields"] = Object.fromEntries(
      Object.entries(def["fields"]).map(([name, field]) => [name, stripParam(field)]),
    );
  }
  return out;
}

/**
 * The part of a registry its hash covers: the canonical projection without documentation
 * (`title`, `description`, domain `owner`), vendor fields (`extensions`, a code's `x-*` fields)
 * and the client's context params. Edits to those do not change it.
 */
function hashProjection(raw: unknown): Json {
  const json = toRegistryJson(raw);
  const codes = isObj(json["codes"]) ? json["codes"] : {};
  return {
    // Context params are the client's: never on the wire, so not part of the contract.
    ...omit(json, ["extensions", "context"]),
    domains: (Array.isArray(json["domains"]) ? json["domains"] : []).map((domain) =>
      omit(domain, ["owner", "description"]),
    ),
    codes: Object.fromEntries(
      Object.entries(codes).map(([code, def]) => {
        const params = isObj(def) && isObj(def["params"]) ? def["params"] : {};
        return [
          code,
          {
            ...omit(def, [
              "title",
              "description",
              ...Object.keys(obj(def)).filter((key) => isVendorKey(key)),
            ]),
            params: Object.fromEntries(
              Object.entries(params).map(([name, param]) => [name, stripParam(param)]),
            ),
          },
        ];
      }),
    ),
  };
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const CRLF_RE = /\r\n/gu;

/** `text` with CRLF line endings turned into LF. */
export const normalizeEol = (text: string): string => text.replaceAll(CRLF_RE, "\n");

/** `sha256:<hex>` of a generated file's content (line endings normalized). */
export const fileHash = (content: string): string => `sha256:${sha256(normalizeEol(content))}`;

/**
 * SHA-256 (hex) of a file's text as is: what `sha256sum` prints for it. The lock's `sourceSha256`
 * (the source as fetched) and, with line endings normalized, its `fileSha256` (the vendored file).
 *
 * @param text - The file's text.
 * @returns The hex digest.
 */
export const textSha256 = (text: string): string => sha256(text);

/** The version a derived version is hashed as (see {@link isVersionDerived}). */
export const DERIVED_VERSION_HASH_BASE = "1.0.0";

/**
 * `extensions["x-code-list"].versionDerived` of a registry: the version `contract pull` derived
 * for it, when it is a mark at all.
 *
 * @param raw - A registry.
 * @returns The mark, as is.
 */
export function derivedVersionMark(raw: unknown): unknown {
  const extensions = isObj(raw) ? raw["extensions"] : undefined;
  const codeList = isObj(extensions) ? extensions["x-code-list"] : undefined;
  return isObj(codeList) ? codeList["versionDerived"] : undefined;
}

/**
 * Whether a registry's `version` was derived by `contract pull` (a code list without a contract
 * version of its own): `extensions["x-code-list"].versionDerived` names that same version. Such a
 * version depends on the vendored copy it replaced, so {@link registryHash} leaves it out. A mark
 * that names another version, or no version, means the version is explicit: a version-only
 * change then moves the hash.
 *
 * @param raw - A registry.
 * @returns `true` when the version is derived.
 */
export function isVersionDerived(raw: unknown): boolean {
  const mark = derivedVersionMark(raw);
  return typeof mark === "string" && isObj(raw) && raw["version"] === mark;
}

/**
 * SHA-256 (hex) of a registry's canonical JSON (sorted keys, defaults filled in) without
 * documentation and vendor fields (`title`, `description`, domain `owner`, `extensions`, a code's
 * `x-*` fields): two registries hash
 * the same exactly when their wire contract is the same. A derived version
 * ({@link isVersionDerived}) is hashed as `1.0.0`, so the lock, the headers of generated files and
 * `--expect-sha256` agree on one value that depends on the source alone.
 *
 * @param raw - A registry (raw JSON or a `defineErrors` registry).
 * @returns The hex digest.
 */
export function registryHash(raw: unknown): string {
  const hashed =
    isVersionDerived(raw) && isObj(raw) ? { ...raw, version: DERIVED_VERSION_HASH_BASE } : raw;
  return sha256(JSON.stringify(hashProjection(hashed)));
}
