import { isArr, isObj } from "@typedintl/shared";
import { ICU_COMPILED_VERSION, type ICUCompiledMessages } from "./compiled.js";
import type { IRMessage } from "./ir.js";
import { decodePacked, ICU_PACKED_VERSION, type ICUPackedMessages } from "./packed.js";

/**
 * Realm-global key, so every copy of this module (duplicated across chunks, or loaded twice by a
 * bundler) shares one registry. Buckets are per format version: decoded IR under
 * `ICU_COMPILED_VERSION`, packed messages (decoded on first lookup) under `p` + `ICU_PACKED_VERSION`.
 * Two typedintl versions in one realm never read each other's data.
 */
const REGISTRY_KEY: unique symbol = Symbol.for("typedintl.icu.compiled");

/**
 * `globalThis` seen through the registry slot. Reads go through ordinary property access: V8
 * inline-caches `globalThis[symbol]` (well under 1 ns), while `Reflect.get(globalThis, symbol)`
 * is a ~25 ns runtime call on every lookup, which made precompiled `t()` slower than parsing.
 */
interface RegistryRealm {
  [REGISTRY_KEY]?: unknown;
}
const realm: typeof globalThis & RegistryRealm = globalThis;
const IR_BUCKET = `${ICU_COMPILED_VERSION}`;
const PACKED_BUCKET = `p${ICU_PACKED_VERSION}`;

type Buckets = Record<string, Map<string, unknown> | undefined>;

function isBuckets(val: unknown): val is Buckets {
  return typeof val === "object" && val !== null;
}

/** Only `registerCompiled` of the same IR version writes the IR bucket. */
function isIR(val: unknown): val is IRMessage {
  return isObj(val);
}

/** One bucket of the realm-global registry, created on first use. */
function bucket(name: string): Map<string, unknown> {
  const found = realm[REGISTRY_KEY];
  const store: Buckets = isBuckets(found) ? found : {};
  if (store !== found) realm[REGISTRY_KEY] = store;
  store[name] ??= new Map();
  return store[name];
}

function checkVersion(found: number, expected: number, format: string): void {
  if (found !== expected) {
    throw new Error(
      `[typedintl] Precompiled ICU messages have ${format} version ${String(found)}, but this typedintl runtime expects ${expected}: they were compiled with a different typedintl version than the app uses. Install matching versions of typedintl and @typedintl/cli and rebuild.`,
    );
  }
}

/**
 * Register precompiled ICU messages in the realm-global registry read by
 * `@typedintl/core/syntax/icu/precompiled`. Called by code the typedintl build plugin appends to each
 * catalog module; safe to call repeatedly (later entries for the same template replace earlier ones).
 *
 * Accepts either verbose IR (`{ template: IR }`, as in `ICUCompiledMessages["messages"]`, with
 * `ICU_COMPILED_VERSION`) or the packed array written by `packCompiled` from
 * `@typedintl/core/syntax/icu/build` (with its `ICU_PACKED_VERSION`). Packed messages are decoded on
 * their first lookup; a malformed one makes that lookup throw, which `t()` reports as a
 * `"format-error"`.
 *
 * @param messages - Template string to IR, or a packed `[template, message, …]` array.
 * @param version - Version the messages were written with.
 * @throws Error when `version` does not match this runtime's version for that shape.
 * @example
 * ```ts
 * registerCompiled({ "Hi {name}!": ir }, ICU_COMPILED_VERSION);
 * registerCompiled(["Hi {name}!", [0, ["name"], 9]], 2); // packed, from packCompiled()
 * ```
 */
export function registerCompiled(
  messages: ICUCompiledMessages["messages"] | ICUPackedMessages,
  version: number,
): void {
  const ir = bucket(IR_BUCKET);
  const packed = bucket(PACKED_BUCKET);
  if (isArr(messages)) {
    checkVersion(version, ICU_PACKED_VERSION, "packed format");
    for (let idx = 0; idx + 1 < messages.length; idx += 2) {
      const template = messages[idx];
      if (typeof template === "string") {
        packed.set(template, messages[idx + 1]);
        ir.delete(template);
      }
    }
    return;
  }
  checkVersion(version, ICU_COMPILED_VERSION, "IR");
  for (const template of Object.keys(messages)) {
    const entry = messages[template];
    if (entry !== undefined) {
      ir.set(template, entry);
      packed.delete(template);
    }
  }
}

/**
 * Whether `template` has IR in the realm-global registry (for tests and diagnostics).
 *
 * @param template - Template string.
 * @returns `true` when registered (decoded or still packed).
 */
export function hasCompiled(template: string): boolean {
  return bucket(IR_BUCKET).has(template) || bucket(PACKED_BUCKET).has(template);
}

/**
 * IR registered for `template`, if any. A packed entry is decoded once and cached.
 *
 * @param template - Template string.
 * @returns The IR, or `undefined`.
 * @throws Error for a malformed packed entry.
 */
export function getCompiled(template: string): IRMessage | undefined {
  // Hot path: read the IR bucket straight off the realm's store (no cached copy that a replaced
  // store or bucket could leave stale).
  const store = realm[REGISTRY_KEY];
  const ir = (isBuckets(store) ? store[IR_BUCKET] : undefined) ?? bucket(IR_BUCKET);
  const known = ir.get(template);
  if (isIR(known)) return known;
  const packed = bucket(PACKED_BUCKET);
  if (!packed.has(template)) return undefined;
  const decoded = decodePacked(template, packed.get(template));
  ir.set(template, decoded);
  packed.delete(template);
  return decoded;
}
