import { toRegistryJson } from "@typedintl/core/errors";
import { isVendorKey } from "@typedintl/core/internal";
import { isObj } from "@typedintl/shared";

/**
 * Compatibility class of one registry change, from safest to never allowed; `"client"` for a
 * change to the client's context params, which are never on the wire and need no version bump.
 */
export type ChangeClass = "client" | "patch" | "minor" | "major" | "forbidden";

/** One classified difference between two registries. */
export interface RegistryChange {
  /** Compatibility class. */
  readonly class: ChangeClass;
  /** Dotted location, e.g. `codes.auth.email_taken.params.email`. */
  readonly path: string;
  /** What changed. */
  readonly message: string;
}

/** Version bump between two semver versions. */
export type VersionBump = "major" | "minor" | "patch" | "none" | "downgrade" | "invalid";

/** Result of {@link diffRegistries}. */
export interface RegistryDiff {
  /** Every change, in registry order. */
  readonly changes: readonly RegistryChange[];
  /** Strictest class of `changes` (`"client"` changes aside), or `"none"`. */
  readonly level: Exclude<ChangeClass, "client"> | "none";
  /** `version` of the old registry. */
  readonly fromVersion: string;
  /** `version` of the new registry. */
  readonly toVersion: string;
  /** Bump from `fromVersion` to `toVersion`. */
  readonly bump: VersionBump;
  /**
   * `true` when the bump covers `level`. Before 1.0.0 a minor bump counts as major and a patch
   * bump as minor. A forbidden change is never covered.
   */
  readonly bumpOk: boolean;
}

type Json = Record<string, unknown>;
type Add = (change: RegistryChange) => void;

const RANK: Readonly<Record<ChangeClass | "none", number>> = {
  client: 0,
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
  forbidden: 4,
};
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)/u;
/** Code fields compared one by one; the rest are compared as a whole (patch). */
const CODE_FIELDS = new Set([
  "status",
  "origin",
  "surface",
  "retryable",
  "safeDetails",
  "title",
  "description",
  "since",
  "visibility",
  "deprecated",
  "params",
]);

const obj = (value: unknown): Json => (isObj(value) ? value : {});
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] =>
  list(value).filter((item): item is string => typeof item === "string");
const show = (value: unknown): string => JSON.stringify(value) ?? "undefined";

function diffHeader(before: Json, after: Json, add: Add): void {
  for (const field of ["name", "typeBase"]) {
    if (!same(before[field], after[field])) {
      add({
        class: "major",
        path: field,
        message: `${field} changed from ${show(before[field])} to ${show(after[field])}`,
      });
    }
  }
  diffJson("extensions", before["extensions"], after["extensions"], add);
}

const isMap = (value: unknown): value is Json => isObj(value) && !Array.isArray(value);

/** Keys of two maps, in code-unit order (never localeCompare: no dependence on the host locale). */
const keysOf = (before: Json, after: Json): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted((left, right) =>
    left < right ? -1 : 1,
  );

/**
 * Vendor fields, never interpreted: one patch change per added, removed or changed leaf (lists
 * compare whole; an added or removed map is walked, so each of its codes gets a line), e.g.
 * `extensions.x-code-list.legacyNumericCodes.team.denied: changed from [3000] to [3002]`.
 */
function diffJson(path: string, before: unknown, after: unknown, add: Add): void {
  if (same(before, after)) return;
  const old = isMap(before) ? before : {};
  const next = isMap(after) ? after : {};
  const keys = keysOf(old, next);
  const walk = (isMap(before) || before === undefined) && (isMap(after) || after === undefined);
  if (walk && keys.length > 0) {
    for (const key of keys) {
      diffJson(
        `${path}.${key}`,
        Object.hasOwn(old, key) ? old[key] : undefined,
        Object.hasOwn(next, key) ? next[key] : undefined,
        add,
      );
    }
  } else if (before === undefined) {
    add({ class: "patch", path, message: `added ${show(after)}` });
  } else if (after === undefined) {
    add({ class: "patch", path, message: `removed (was ${show(before)})` });
  } else {
    add({ class: "patch", path, message: `changed from ${show(before)} to ${show(after)}` });
  }
}

function diffSet(
  path: string,
  what: { readonly before: readonly string[]; readonly after: readonly string[] },
  add: Add,
): void {
  for (const value of what.after) {
    if (!what.before.includes(value)) add({ class: "minor", path, message: `added "${value}"` });
  }
  for (const value of what.before) {
    if (!what.after.includes(value)) add({ class: "major", path, message: `removed "${value}"` });
  }
}

function domainMap(raw: unknown): Map<string, Json> {
  const out = new Map<string, Json>();
  for (const entry of list(raw)) {
    if (isObj(entry) && typeof entry["id"] === "string") out.set(entry["id"], entry);
  }
  return out;
}

function diffDomains(before: Json, after: Json, add: Add): void {
  const old = domainMap(before["domains"]);
  const next = domainMap(after["domains"]);
  diffSet("domains", { before: [...old.keys()], after: [...next.keys()] }, add);
  for (const [id, domain] of next) {
    const previous = old.get(id);
    if (previous !== undefined && !same(previous, domain)) {
      add({ class: "patch", path: `domains.${id}`, message: "owner or description changed" });
    }
  }
}

function diffEnums(before: Json, after: Json, add: Add): void {
  const old = obj(before["enums"]);
  const next = obj(after["enums"]);
  for (const name of Object.keys(next)) {
    if (Object.hasOwn(old, name)) {
      diffSet(`enums.${name}`, { before: strings(old[name]), after: strings(next[name]) }, add);
    } else {
      add({ class: "minor", path: `enums.${name}`, message: "added enum" });
    }
  }
  for (const name of Object.keys(old)) {
    if (!Object.hasOwn(next, name)) {
      add({ class: "major", path: `enums.${name}`, message: "removed enum" });
    }
  }
}

/**
 * Context params: the client's own, never on the wire, so their changes are `"client"` changes,
 * listed but outside the bump check (a client registry that wraps a server's keeps its version).
 * A removed or retyped one breaks the catalog messages that use it, which `typedintl check`
 * reports.
 */
function diffContext(before: Json, after: Json, add: Add): void {
  const old = obj(before["context"]);
  const next = obj(after["context"]);
  for (const [name, def] of Object.entries(next)) {
    const path = `context.${name}`;
    if (!Object.hasOwn(old, name)) {
      add({ class: "client", path, message: "added context param" });
    } else if (!same(paramShape(old[name]), paramShape(def))) {
      add({ class: "client", path, message: "context param type changed" });
    } else if (!same(old[name], def)) {
      add({ class: "client", path, message: "context param description changed" });
    }
  }
  for (const name of Object.keys(old)) {
    if (!Object.hasOwn(next, name)) {
      add({ class: "client", path: `context.${name}`, message: "removed context param" });
    }
  }
}

/** Retired entries by code. */
function retiredMap(raw: unknown): Map<string, Json> {
  const out = new Map<string, Json>();
  for (const entry of list(raw)) {
    if (isObj(entry) && typeof entry["code"] === "string") out.set(entry["code"], entry);
  }
  return out;
}

const retiredCodes = (raw: unknown): Set<string> => new Set(retiredMap(raw).keys());

/** `since` or `reason` edits of codes retired in both registries: documentation (patch). */
function diffRetiredNotes(before: unknown, after: unknown, add: Add): void {
  const old = retiredMap(before);
  for (const [code, entry] of retiredMap(after)) {
    const previous = old.get(code);
    if (previous === undefined) continue;
    for (const field of ["since", "reason"]) {
      if (!same(previous[field], entry[field])) {
        add({
          class: "patch",
          path: `retired.${code}`,
          message: `${field} changed from ${show(previous[field])} to ${show(entry[field])}`,
        });
      }
    }
  }
}

/**
 * Param definition without documentation and optionality, at every depth (as `registryHash`
 * strips it): what decides its wire shape. Object item fields are left out: they are diffed one
 * by one, like params.
 */
function paramShape(def: unknown): unknown {
  if (!isObj(def)) return def;
  const { optional: _optional, description: _description, ...shape } = def;
  if (isObj(shape["of"])) {
    const { description: _item, fields: _fields, ...item } = shape["of"];
    shape["of"] = item;
  }
  return shape;
}

const isOptional = (def: unknown): boolean => isObj(def) && def["optional"] === true;
const itemOf = (def: unknown): Json => obj(obj(def)["of"]);
const docOf = (def: unknown): unknown => obj(def)["description"];

function diffParam(
  path: string,
  defs: { readonly old: unknown; readonly next: unknown },
  add: Add,
) {
  const { old, next } = defs;
  if (!same(paramShape(old), paramShape(next))) {
    add({
      class: "major",
      path,
      message: `param type changed from ${show(paramShape(old))} to ${show(paramShape(next))}`,
    });
  }
  if (isOptional(old) && !isOptional(next)) {
    add({ class: "major", path, message: "optional param became required" });
  } else if (!isOptional(old) && isOptional(next)) {
    add({
      class: "major",
      path,
      message: "required param became optional (older clients degrade problems without it)",
    });
  }
  if (!same(docOf(old), docOf(next)) || !same(docOf(itemOf(old)), docOf(itemOf(next)))) {
    add({ class: "patch", path, message: "param description changed" });
  }
  const [oldItem, nextItem] = [itemOf(old), itemOf(next)];
  if (oldItem["type"] === "object" && nextItem["type"] === "object") {
    diffParams(`${path}.of.fields`, obj(oldItem["fields"]), obj(nextItem["fields"]), add);
  }
}

function diffParams(path: string, before: Json, after: Json, add: Add): void {
  for (const [name, def] of Object.entries(after)) {
    const at = `${path}.${name}`;
    if (Object.hasOwn(before, name)) {
      diffParam(at, { old: before[name], next: def }, add);
    } else {
      add(
        isOptional(def)
          ? { class: "minor", path: at, message: "added optional param" }
          : { class: "major", path: at, message: "added required param" },
      );
    }
  }
  for (const name of Object.keys(before)) {
    if (!Object.hasOwn(after, name)) {
      add({ class: "major", path: `${path}.${name}`, message: "removed param" });
    }
  }
}

function diffDeprecation(path: string, before: unknown, after: unknown, add: Add): void {
  if (before === undefined && after !== undefined) {
    add({ class: "minor", path, message: "deprecated" });
  } else if (before !== undefined && after === undefined) {
    add({ class: "minor", path, message: "no longer deprecated" });
  } else if (!same(before, after)) {
    add({ class: "patch", path, message: "deprecation notice changed" });
  }
}

function diffVisibility(path: string, before: unknown, after: unknown, add: Add): void {
  if (same(before, after)) return;
  add(
    after === "internal"
      ? { class: "major", path, message: "became internal (removed from the public projection)" }
      : { class: "minor", path, message: `visibility changed to ${show(after)}` },
  );
}

/** Field changes of a code present in both registries. */
function diffCode(code: string, before: Json, after: Json, add: Add): void {
  const path = `codes.${code}`;
  const changed = (field: string): boolean => !same(before[field], after[field]);
  const describe = (field: string): string =>
    `${field} changed from ${show(before[field])} to ${show(after[field])}`;
  for (const field of ["status", "origin"]) {
    if (changed(field)) add({ class: "major", path: `${path}.${field}`, message: describe(field) });
  }
  if (changed("surface")) {
    // Away from `field`, the generated Field* / field_* constructors disappear.
    add(
      before["surface"] === "field"
        ? {
            class: "major",
            path: `${path}.surface`,
            message: `${describe("surface")} (removes the field error constructors)`,
          }
        : { class: "minor", path: `${path}.surface`, message: describe("surface") },
    );
  }
  for (const field of ["retryable", "safeDetails", "title", "description", "since"]) {
    if (changed(field)) add({ class: "patch", path: `${path}.${field}`, message: describe(field) });
  }
  diffVisibility(`${path}.visibility`, before["visibility"], after["visibility"], add);
  diffDeprecation(`${path}.deprecated`, before["deprecated"], after["deprecated"], add);
  diffParams(`${path}.params`, obj(before["params"]), obj(after["params"]), add);
  // Vendor fields (`x-*`) are never interpreted: patch changes, leaf by leaf, like `extensions`.
  for (const key of keysOf(before, after).filter((name) => isVendorKey(name))) {
    diffJson(`${path}.${key}`, before[key], after[key], add);
  }
  const rest = (def: Json): Json =>
    Object.fromEntries(
      Object.entries(def).filter(([key]) => !CODE_FIELDS.has(key) && !isVendorKey(key)),
    );
  if (!same(rest(before), rest(after))) {
    add({ class: "patch", path, message: "other fields changed" });
  }
}

/** Param definition without descriptions at any depth. */
function withoutDocs(def: unknown): unknown {
  if (!isObj(def)) return def;
  const { description: _description, ...rest } = def;
  if (isObj(rest["of"])) rest["of"] = withoutDocs(rest["of"]);
  if (isObj(rest["fields"])) {
    rest["fields"] = Object.fromEntries(
      Object.entries(rest["fields"]).map(([name, field]) => [name, withoutDocs(field)]),
    );
  }
  return rest;
}

/** What identifies a code's contract for rename detection: everything but documentation and vendor fields. */
function codeShape(def: unknown): string {
  const { title: _t, description: _d, since: _s, deprecated: _p, ...all } = obj(def);
  const shape = Object.fromEntries(Object.entries(all).filter(([key]) => !isVendorKey(key)));
  shape["params"] = Object.fromEntries(
    Object.entries(obj(shape["params"])).map(([name, param]) => [name, withoutDocs(param)]),
  );
  return JSON.stringify(shape);
}

const lastSegment = (code: string): string => code.slice(code.lastIndexOf(".") + 1);

/**
 * Whether two codes of the same shape are one code renamed: the same last segment
 * (`auth.taken` -> `account.taken`), or the same non-empty params. A shared status alone (two
 * unrelated 400s, no params) is no evidence.
 */
function looksRenamed(code: string, other: string, def: unknown): boolean {
  return (
    lastSegment(code) === lastSegment(other) || Object.keys(obj(obj(def)["params"])).length > 0
  );
}

interface CodeSets {
  readonly old: Json;
  readonly next: Json;
  readonly oldRetired: ReadonlySet<string>;
  readonly newRetired: ReadonlySet<string>;
}

function diffRemovedCode(code: string, sets: CodeSets, added: readonly string[], add: Add): void {
  const path = `codes.${code}`;
  if (sets.newRetired.has(code)) {
    add({ class: "major", path, message: "retired" });
    return;
  }
  const shape = codeShape(sets.old[code]);
  const renamed = added.find(
    (other) => codeShape(sets.next[other]) === shape && looksRenamed(code, other, sets.old[code]),
  );
  add(
    renamed === undefined
      ? { class: "major", path, message: "removed without being retired (retire it instead)" }
      : {
          class: "forbidden",
          path,
          message: `renamed to "${renamed}"; codes are never renamed: retire "${code}" and add "${renamed}"`,
        },
  );
}

function diffCodes(before: Json, after: Json, add: Add): void {
  const sets: CodeSets = {
    old: obj(before["codes"]),
    next: obj(after["codes"]),
    oldRetired: retiredCodes(before["retired"]),
    newRetired: retiredCodes(after["retired"]),
  };
  const added = Object.keys(sets.next).filter((code) => !Object.hasOwn(sets.old, code));
  for (const code of Object.keys(sets.next)) {
    const path = `codes.${code}`;
    if (Object.hasOwn(sets.old, code)) {
      diffCode(code, obj(sets.old[code]), obj(sets.next[code]), add);
    } else if (sets.oldRetired.has(code)) {
      add({ class: "forbidden", path, message: "reuses a retired code" });
    } else {
      add({ class: "minor", path, message: "added code" });
    }
  }
  for (const code of Object.keys(sets.old)) {
    if (!Object.hasOwn(sets.next, code)) diffRemovedCode(code, sets, added, add);
  }
  for (const code of sets.oldRetired) {
    if (!sets.newRetired.has(code)) {
      add({ class: "forbidden", path: `retired.${code}`, message: "removed from retired" });
    }
  }
  diffRetiredNotes(before["retired"], after["retired"], add);
  for (const code of sets.newRetired) {
    if (!sets.oldRetired.has(code) && !Object.hasOwn(sets.old, code)) {
      add({
        class: "patch",
        path: `retired.${code}`,
        message: "retired a code that was not defined",
      });
    }
  }
}

/**
 * Bump between two semver versions (prerelease and build suffixes are ignored).
 *
 * @param from - Old version.
 * @param to - New version.
 * @returns The bump, `"downgrade"` when `to` is lower, `"invalid"` when either is not semver.
 */
export function versionBump(from: string, to: string): VersionBump {
  const left = SEMVER_RE.exec(from);
  const right = SEMVER_RE.exec(to);
  if (left === null || right === null) return "invalid";
  const kinds = ["major", "minor", "patch"] as const;
  for (const [index, kind] of kinds.entries()) {
    const before = Number(left[index + 1]);
    const after = Number(right[index + 1]);
    if (after > before) return kind;
    if (after < before) return "downgrade";
  }
  return "none";
}

/** Class a bump allows: pre-1.0, minor allows major and patch allows minor. */
function allowed(bump: VersionBump, from: string): ChangeClass | "none" {
  const preStable = SEMVER_RE.exec(from)?.[1] === "0";
  if (bump === "major") return "major";
  if (bump === "minor") return preStable ? "major" : "minor";
  if (bump === "patch") return preStable ? "minor" : "patch";
  return "none";
}

/**
 * Classify every change between two registries (canonical projections are compared, so defaults
 * and key order never count): add code / optional param or list-item field / enum value / surface
 * or domain, deprecate, change surface (except away from `field`) → minor; title, description (at
 * every depth), retryable, safeDetails, since, retired `since` / `reason` → patch; add a required
 * param or item field, flip optionality, change a param type, status or origin, change surface
 * away from `field` (its field error constructors disappear), remove a param, item field, code or
 * enum value, retire a code → major; rename a code, reuse a retired code or remove one from
 * `retired` → forbidden.
 *
 * @param before - Old registry (raw JSON or a `defineErrors` registry).
 * @param after - New registry.
 * @returns The classified changes, the strictest class and whether the version bump covers it.
 */
export function diffRegistries(before: unknown, after: unknown): RegistryDiff {
  const old = toRegistryJson(before);
  const next = toRegistryJson(after);
  const changes: RegistryChange[] = [];
  const add: Add = (change) => {
    changes.push(change);
  };
  diffHeader(old, next, add);
  diffSet("surfaces", { before: strings(old["surfaces"]), after: strings(next["surfaces"]) }, add);
  diffDomains(old, next, add);
  diffEnums(old, next, add);
  diffContext(old, next, add);
  diffCodes(old, next, add);
  let level: RegistryDiff["level"] = "none";
  for (const change of changes) {
    if (change.class !== "client" && RANK[change.class] > RANK[level]) level = change.class;
  }
  const fromVersion = typeof old["version"] === "string" ? old["version"] : "";
  const toVersion = typeof next["version"] === "string" ? next["version"] : "";
  const bump = versionBump(fromVersion, toVersion);
  const bumpOk = level !== "forbidden" && RANK[allowed(bump, fromVersion)] >= RANK[level];
  return { changes, level, fromVersion, toVersion, bump, bumpOk };
}
