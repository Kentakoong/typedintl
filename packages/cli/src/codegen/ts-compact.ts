import { toRegistryJson, type RegistryJson } from "@typedintl/core/errors";
import { isObj } from "@typedintl/shared";

/** Surfaces a registry has without a `surfaces` list (the runtime default, so never emitted). */
const DEFAULT_SURFACES = ["field", "form", "screen", "toast"];

/** Fields of a code that only document it; no runtime or type reads them. */
const DOC_FIELDS = new Set(["description", "since", "deprecated"]);

/** What the runtime reads when a code field is missing, so a field equal to it is not emitted. */
const CODE_DEFAULTS: Readonly<Record<string, unknown>> = {
  origin: "server",
  retryable: false,
  safeDetails: false,
  surface: "toast",
  visibility: "public",
};

type Json = Record<string, unknown>;

/**
 * JSON text of a value. `"__proto__": {...}` in an object literal sets the prototype instead of
 * adding a key (the module would differ from the registry), so that key is never written.
 */
const text = (value: unknown): string =>
  JSON.stringify(value, (key, entry: unknown) => (key === "__proto__" ? undefined : entry));

const asRecord = (value: unknown): Json => (isObj(value) ? value : {});

/** A param definition without its documentation (recursively through list items and object fields). */
function compactParam(def: unknown): unknown {
  if (!isObj(def)) return def;
  const out: Json = {};
  for (const [key, value] of Object.entries(def)) {
    if (key === "description") continue;
    if (key === "of") out[key] = compactParam(value);
    else if (key === "fields") out[key] = compactParams(value);
    else out[key] = value;
  }
  return out;
}

function compactParams(params: unknown): Json {
  return Object.fromEntries(
    Object.entries(asRecord(params)).map(([name, def]) => [name, compactParam(def)]),
  );
}

/** A code definition reduced to what the runtime and the inferred types read. */
function compactCode(def: unknown, titles: boolean): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(asRecord(def))) {
    if (DOC_FIELDS.has(key) || (key === "title" && !titles)) continue;
    if (key in CODE_DEFAULTS && CODE_DEFAULTS[key] === value) continue;
    if (key === "params") {
      const params = compactParams(value);
      if (Object.keys(params).length > 0) out[key] = params;
    } else out[key] = value;
  }
  return out;
}

/** The registry `defineErrors` adds to every registry: its transport codes and domains. */
const builtins = (() => {
  const json = toRegistryJson({ name: "builtin", version: "1.0.0", domains: [], codes: {} });
  return { codes: asRecord(json["codes"]), domains: json["domains"] };
})();

/**
 * The data a `--lang ts` module passes to `defineErrors`, as `[key, value]` pairs in the order
 * they are written. It carries what the client and server runtimes read and the inferred types
 * need: status, non-default surface, origin, retryable, safeDetails and visibility, params, the
 * domains, enums, context, retired codes and extensions. Defaults, documentation (`description`,
 * `since`, `deprecated`, domain owners, retired reasons), the transport codes `defineErrors`
 * adds itself and (with `titles` false) the code titles are left out.
 *
 * @param json - The canonical registry projection.
 * @param titles - Keep each code's `title` (the fallback message of a code without a catalog entry); `false` leaves it out.
 * @returns The members of the registry object, with their JSON text.
 */
export function compactRegistry(
  json: RegistryJson,
  titles: boolean,
): { readonly head: readonly (readonly [string, string])[]; readonly codes: readonly string[] } {
  const data: Json = json;
  const builtinCodes = new Set(
    Object.entries(builtins.codes)
      .filter(([code, def]) => {
        const mine = asRecord(data["codes"])[code];
        return (
          mine !== undefined &&
          JSON.stringify(compactCode(mine, titles)) === JSON.stringify(compactCode(def, titles))
        );
      })
      .map(([code]) => code),
  );
  const builtinDomains = new Set(
    (Array.isArray(builtins.domains) ? builtins.domains : []).map(
      (domain) => asRecord(domain)["id"],
    ),
  );
  const head: [string, string][] = [];
  const add = (key: string, value: unknown): void => {
    head.push([key, text(value)]);
  };
  add("name", data["name"]);
  add("version", data["version"]);
  if (data["typeBase"] !== undefined) add("typeBase", data["typeBase"]);
  if (JSON.stringify(data["surfaces"]) !== JSON.stringify(DEFAULT_SURFACES)) {
    add("surfaces", data["surfaces"]);
  }
  const domains = (Array.isArray(data["domains"]) ? data["domains"] : [])
    .map((domain) => asRecord(domain)["id"])
    .filter((id) => !builtinDomains.has(id));
  add("domains", domains);
  if (Object.keys(asRecord(data["enums"])).length > 0) add("enums", data["enums"]);
  if (data["context"] !== undefined) add("context", compactParams(data["context"]));
  const retired = (Array.isArray(data["retired"]) ? data["retired"] : []).map((entry) => ({
    code: asRecord(entry)["code"],
  }));
  if (retired.length > 0) add("retired", retired);
  if (data["extensions"] !== undefined) add("extensions", data["extensions"]);
  const codes = Object.entries(asRecord(data["codes"]))
    .filter(([code]) => !builtinCodes.has(code))
    .map(([code, def]) => `${text(code)}:${text(compactCode(def, titles))}`);
  return { head, codes };
}
