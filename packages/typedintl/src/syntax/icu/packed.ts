import { isArr, isSafeKey } from "@typedintl/shared";
import type { IRMatch, IRMessage, IRPart } from "./ir.js";

/**
 * Format version of `ICUCompiledMessages` (the verbose IR of `typedintl compile`). Bumped whenever
 * the IR shape changes, so a stale `typedintl compile` output is rejected instead of misformatting.
 */
export const ICU_COMPILED_VERSION = 1;

/**
 * Version of the packed format that `packCompiled` (`@typedintl/core/syntax/icu/build`) writes and
 * `registerCompiled` decodes. Independent of `ICU_COMPILED_VERSION`, which versions the verbose IR
 * of `typedintl compile`; bumped whenever the packed encoding changes.
 */
export const ICU_PACKED_VERSION = 2;

/**
 * Precompiled messages in the packed format: a flat `[template, message, template, message, …]`
 * array whose message encodings are opaque. Written by `packCompiled`, read by `registerCompiled`.
 */
export type ICUPackedMessages = readonly unknown[];

// Packed message format (version 2). A message is a part list; a part list is an array of:
//   n (integer >= 0)       text: template.slice(n, implicitEnd(template, n))
//   n, -len                text: template.slice(n, n + len)
//   "…" (non-empty)        text, verbatim (when it is not a substring of the template)
//   ""                     `#`
//   [name]                 `{name}`
//   [op, name, …]          the node for `op` (below); `hasMarkup` is derived from tag nodes.
// `options` is a flat `[key, value, key, value, …]` list of primitives.
export const OP_PLURAL = 1; // [op, name, offset?, key, list, key, list, …]
export const OP_SELECT = 2; // same, without offset
export const OP_ORDINAL = 3; // same as plural
export const OP_NUMBER = 4; // [op, name, style?]
export const OP_SKELETON = 5; // [op, name, options, percent (0 | 1)?, scale?]; scale defaults to 1
export const OP_DATE = 6; // [op, name, style?, options?]
export const OP_TIME = 7; // same as date
export const OP_TAG = 8; // [op, name, ...children]
export const OP_SELF_CLOSING = 9; // [op, name]
/** The `#` token. */
export const POUND = "";

const MATCH_KINDS: readonly IRMatch["kind"][] = ["plural", "select", "selectordinal"];
/** Above the parser's nesting cap (32), so valid payloads always fit; bounds recursion. */
const MAX_DEPTH = 64;

/**
 * End of the implicit text starting at `start`: the next `{`, `}`, `<` or `#`, or the end.
 *
 * @param template - Template string.
 * @param start - Text start.
 * @returns Exclusive end offset.
 */
export function implicitEnd(template: string, start: number): number {
  // Integer index bounded by the length, so the loop always terminates (even for NaN input).
  for (let end = Math.max(0, Math.trunc(start) || 0); end < template.length; end++) {
    if ("{}<#".includes(template.charAt(end))) return end;
  }
  return template.length;
}

function check(ok: boolean): asserts ok {
  if (!ok) {
    throw new Error(
      "[typedintl] Malformed precompiled ICU message: rebuild with matching typedintl and @typedintl/cli versions.",
    );
  }
}

interface DecodeState {
  readonly template: string;
  hasMarkup: boolean;
  /**
   * Lists and parts left to decode. Every valid part or list spans at least one template
   * character, so `2 * length + 16` never rejects real output, while shared or cyclic arrays in
   * a hand-made payload cannot make decoding exponential.
   */
  budget: number;
}

function decodeOptions(data: unknown): Record<string, unknown> {
  check(isArr(data));
  const out: Record<string, unknown> = {};
  for (let idx = 0; idx < data.length; idx += 2) {
    const key = data[idx];
    const val = data[idx + 1];
    check(typeof key === "string" && typeof val !== "object");
    if (isSafeKey(key)) out[key] = val;
  }
  return out;
}

const optString = (val: unknown): string | undefined => {
  check(val === undefined || typeof val === "string");
  return val;
};

/** `[op, name, offset?, key, list, key, list, …]`. */
function decodeMatch(st: DecodeState, node: readonly unknown[], depth: number): IRMatch {
  const [op, name, maybeOffset] = node;
  const kind = typeof op === "number" ? MATCH_KINDS[op - 1] : undefined;
  check(kind !== undefined && typeof name === "string");
  let idx = 2;
  let offset: number | undefined;
  if (typeof maybeOffset === "number") {
    check(Number.isFinite(maybeOffset));
    offset = maybeOffset;
    idx = 3;
  }
  const cases: Record<string, readonly IRPart[]> = {};
  for (; idx < node.length; idx += 2) {
    const key = node[idx];
    check(typeof key === "string");
    const list = decodeList(st, node[idx + 1], depth + 1);
    if (isSafeKey(key)) cases[key] = list;
  }
  return { type: "match", kind, name, offset, cases };
}

/**
 * Parts with nothing but a name are shared by every decoded message: a catalog repeats a few param
 * names and `#` thousands of times. Frozen, so code that reaches the IR (through the registry)
 * cannot change one message by editing another's shared part.
 */
const POUND_PART: IRPart = /* @__PURE__ */ Object.freeze({ type: "pound" });
const VAR_PARTS = new Map<string, IRPart>();
const META_MARKUP = /* @__PURE__ */ Object.freeze({ hasMarkup: true } as const);
const META_PLAIN = /* @__PURE__ */ Object.freeze({ hasMarkup: false } as const);

const varPart = (name: string): IRPart => {
  let part = VAR_PARTS.get(name);
  if (part === undefined) {
    if (VAR_PARTS.size >= 4096) VAR_PARTS.clear();
    VAR_PARTS.set(name, (part = Object.freeze({ type: "var", name })));
  }
  return part;
};

function decodeNode(st: DecodeState, node: unknown, depth: number): IRPart {
  check(isArr(node));
  const [op, name, third, fourth] = node;
  if (typeof op === "string") return varPart(op);
  check(typeof name === "string");
  if (op === OP_NUMBER) return { type: "format", name, kind: "number", style: optString(third) };
  if (op === OP_SKELETON) {
    check(fourth === undefined || fourth === 0 || fourth === 1);
    const scale = node[4];
    return {
      type: "format",
      name,
      kind: "number",
      parsedOptions: decodeOptions(third),
      skeletonPercent: fourth === 1,
      skeletonScale: typeof scale === "number" ? scale : 1,
    };
  }
  if (op === OP_DATE || op === OP_TIME) {
    const part = { type: "format", name, kind: op === OP_DATE ? "date" : "time" } as const;
    const style = optString(third);
    if (node.length < 4) return { ...part, style };
    return { ...part, style, parsedOptions: decodeOptions(fourth) };
  }
  if (op === OP_TAG || op === OP_SELF_CLOSING) {
    st.hasMarkup = true;
    if (op === OP_SELF_CLOSING) return { type: "tag", name, selfClosing: true, children: [] };
    return { type: "tag", name, children: decodeList(st, node.slice(2), depth + 1) };
  }
  return decodeMatch(st, node, depth);
}

function decodeList(st: DecodeState, data: unknown, depth: number): IRPart[] {
  const { template } = st;
  st.budget -= 1;
  check(isArr(data) && depth <= MAX_DEPTH && st.budget >= data.length);
  const out: IRPart[] = [];
  for (let idx = 0; idx < data.length; idx++) {
    st.budget -= 1;
    const item = data[idx];
    const next = data[idx + 1];
    if (typeof item === "number") {
      // `start, -length`, or `start` alone (up to the next syntax character).
      const sized = typeof next === "number" && next < 0;
      const end = sized ? item - next : implicitEnd(template, item);
      check(Number.isInteger(item) && item >= 0 && item <= end && Number.isInteger(end));
      check(end <= template.length);
      out.push({ type: "text", value: template.slice(item, end) });
      if (sized) idx++;
    } else if (typeof item === "string") {
      out.push(item === POUND ? POUND_PART : { type: "text", value: item });
    } else {
      out.push(decodeNode(st, item, depth));
    }
  }
  // An array grown by `push` keeps 17+ slots; the registry keeps an exact-size copy.
  return out.slice();
}

/**
 * Decode one packed message against its template.
 *
 * @param template - The template the message was packed from (its literal text is sliced from it).
 * @param data - The packed message.
 * @returns The IR, equal to `parseICU(template).ir`.
 * @throws Error `[typedintl] Malformed precompiled ICU message: …` for an invalid payload.
 */
export function decodePacked(template: string, data: unknown): IRMessage {
  const st: DecodeState = { template, hasMarkup: false, budget: 2 * template.length + 16 };
  const parts = decodeList(st, data, 0);
  return { parts, meta: st.hasMarkup ? META_MARKUP : META_PLAIN };
}
