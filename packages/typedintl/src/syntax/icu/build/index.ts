import { isDeepStrictEqual } from "node:util";
import type { IRMatch, IRMessage, IRPart } from "../ir.js";
import {
  decodePacked,
  ICU_PACKED_VERSION,
  implicitEnd,
  OP_DATE,
  OP_NUMBER,
  OP_ORDINAL,
  OP_PLURAL,
  OP_SELECT,
  OP_SELF_CLOSING,
  OP_SKELETON,
  OP_TAG,
  OP_TIME,
  POUND,
} from "../packed.js";
import { parseICU } from "../parser.js";

export { ICU_PACKED_VERSION, type ICUPackedMessages } from "../packed.js";

/** One template for {@link packCompiled}, with an optional source reference and parsed IR. */
export interface PackEntry {
  /** The template string. */
  readonly template: string;
  /**
   * A JavaScript expression that evaluates to `template` where the source is pasted, such as
   * `common.nav.home` or `messages["sign-up"][0]`, emitted instead of repeating the template.
   * Must be an identifier followed by `.name`, `[0]` or `["key"]` accessors.
   */
  readonly ref?: string | undefined;
  /** `parseICU(template).ir`, when the caller already has it. Parsed here otherwise. */
  readonly ir?: IRMessage | undefined;
}

/** Output of {@link packCompiled}. */
export interface PackedCompiled {
  /** A JavaScript array expression, to emit as `registerCompiled(<source>, <version>)`. */
  readonly source: string;
  /** The packed format version (`ICU_PACKED_VERSION`), the second `registerCompiled` argument. */
  readonly version: number;
  /** Number of templates packed (after de-duplication). */
  readonly count: number;
}

const REF_RE =
  /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\[(?:0|[1-9]\d*|"(?:[^"\\\n\r\u2028\u2029]|\\[^\n\r\u2028\u2029])*")\])*$/u;

type Tokens = unknown[];

/** The cheapest token(s) for a text part: an offset into the template, or the text itself. */
function encodeText(template: string, value: string, out: Tokens): void {
  const first = template.indexOf(value);
  if (first < 0 || value.length === 0) {
    out.push(value);
    return;
  }
  let offset: Tokens = [first, -value.length];
  for (let at = first; at >= 0; at = template.indexOf(value, at + 1)) {
    if (implicitEnd(template, at) === at + value.length) {
      offset = [at];
      break;
    }
  }
  const literal = JSON.stringify(value);
  if (literal.length <= offset.join(",").length) out.push(value);
  else out.push(...offset);
}

function encodeOptions(options: object): Tokens {
  return Object.entries(options).flat();
}

function encodeMatch(template: string, part: IRMatch): Tokens {
  const ops = { plural: OP_PLURAL, select: OP_SELECT, selectordinal: OP_ORDINAL } as const;
  const out: Tokens = [ops[part.kind], part.name];
  if (part.offset !== undefined) out.push(part.offset);
  for (const [key, list] of Object.entries(part.cases)) out.push(key, encodeList(template, list));
  return out;
}

function encodeFormat(part: Extract<IRPart, { type: "format" }>): Tokens {
  if (part.kind !== "number") {
    const out: Tokens = [part.kind === "date" ? OP_DATE : OP_TIME, part.name];
    if (part.style !== undefined || part.parsedOptions !== undefined) out.push(part.style);
    if (part.parsedOptions !== undefined) out.push(encodeOptions(part.parsedOptions));
    return out;
  }
  if (part.parsedOptions === undefined) {
    return part.style === undefined ? [OP_NUMBER, part.name] : [OP_NUMBER, part.name, part.style];
  }
  const out: Tokens = [OP_SKELETON, part.name, encodeOptions(part.parsedOptions)];
  const scale = part.skeletonScale ?? 1;
  if (part.skeletonPercent === true || scale !== 1) out.push(part.skeletonPercent === true ? 1 : 0);
  if (scale !== 1) out.push(scale);
  return out;
}

function encodePart(template: string, part: IRPart, out: Tokens): void {
  switch (part.type) {
    case "text":
      encodeText(template, part.value, out);
      break;
    case "pound":
      out.push(POUND);
      break;
    case "var":
      out.push([part.name]);
      break;
    case "format":
      out.push(encodeFormat(part));
      break;
    case "match":
      out.push(encodeMatch(template, part));
      break;
    case "tag":
      out.push(
        part.selfClosing === true
          ? [OP_SELF_CLOSING, part.name]
          : [OP_TAG, part.name, ...encodeList(template, part.children)],
      );
      break;
  }
}

function encodeList(template: string, parts: readonly IRPart[]): Tokens {
  const out: Tokens = [];
  for (const part of parts) encodePart(template, part, out);
  return out;
}

function decodes(template: string, tokens: Tokens): IRMessage | undefined {
  try {
    return decodePacked(template, JSON.parse(JSON.stringify(tokens)));
  } catch {
    return undefined;
  }
}

/** Pack one message, verifying that it decodes back to the same IR. */
function packMessage(template: string, ir: IRMessage): Tokens {
  const tokens = encodeList(template, ir.parts);
  if (!isDeepStrictEqual(decodes(template, tokens), ir)) {
    throw new Error(`[typedintl] Cannot pack the ICU message "${template}" losslessly.`);
  }
  return tokens;
}

/**
 * Encode precompiled ICU messages for the typedintl build plugins, in the compact packed format
 * that `registerCompiled` decodes lazily (on each template's first lookup). Node / build-time only:
 * it bundles the ICU parser.
 *
 * Literal text is stored as offsets into the template, so each template appears once, or not at
 * all when the entry has a `ref` to the catalog's own string.
 *
 * @param entries - Templates (or {@link PackEntry} objects), packed in iteration order; duplicates
 * are dropped. Templates without ICU syntax are packed too, though the runtime never looks them up.
 * @returns The `registerCompiled` source expression and version.
 * @throws ICUSyntaxError for an invalid template; TypeError for an invalid `ref`.
 * @example
 * ```ts
 * import { packCompiled } from "@typedintl/core/syntax/icu/build";
 *
 * const { source, version } = packCompiled(["Hi {name}!"]);
 * // source: '["Hi {name}!",[0,["name"],9]]', version: 2
 * code += `registerCompiled(${source}, ${version});`;
 * ```
 */
export function packCompiled(entries: Iterable<string | PackEntry>): PackedCompiled {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of entries) {
    const { template, ref, ir } = typeof entry === "string" ? { template: entry } : entry;
    if (seen.has(template)) continue;
    if (ref !== undefined && !REF_RE.test(ref)) {
      throw new TypeError(`[typedintl] Invalid packCompiled ref: ${JSON.stringify(ref)}`);
    }
    seen.add(template);
    const tokens = packMessage(template, ir ?? parseICU(template).ir);
    items.push(`${ref ?? JSON.stringify(template)},${JSON.stringify(tokens)}`);
  }
  return { source: `[${items.join(",")}]`, version: ICU_PACKED_VERSION, count: items.length };
}
