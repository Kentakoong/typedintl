import {
  isDateTimeSkeleton,
  isNumberSkeleton,
  isPluralElement,
  parse,
  TYPE,
  type ExtendedNumberFormatOptions,
  type LiteralElement,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";
import { isObj, isSafeKey } from "@typedintl/shared";
import { ICUSyntaxError } from "./errors.js";
import type { IRMatch, IRMessage, IRPart } from "./ir.js";

/**
 * Maximum `{…}` / tag nesting. Real messages rarely nest beyond 3-4 levels; the cap bounds parser
 * and evaluator recursion so hostile catalogs cannot overflow the stack.
 */
const MAX_DEPTH = 32;
const SELF_CLOSING_TAG_RE = /^<([A-Za-z_][\w-]*)\s*\/>$/u;

/** Result of `parseICU`. */
export interface ParseICUResult {
  /** Compiled intermediate representation evaluated by the ICU adapter. */
  readonly ir: IRMessage;
  /** Argument names in first-use order. */
  readonly params: readonly string[];
  /** Tag names in first-use order. */
  readonly tags: readonly string[];
}

const isQuotedStart = (next: string | undefined): boolean =>
  next === "'" || next === "{" || next === "}" || next === "<" || next === "#";

/** Pre-validate brace nesting depth <= 32 and reject stray top-level `}` in O(N). */
function checkBraceLimits(source: string): void {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === "'") {
        if (source[i + 1] === "'") i++;
        else quoted = false;
      }
      continue;
    }
    if (ch === "'") {
      if (source[i + 1] === "'") i++;
      else if (isQuotedStart(source[i + 1])) quoted = true;
      continue;
    }
    if (ch === "{") {
      depth++;
      if (depth > MAX_DEPTH) {
        throw new ICUSyntaxError(`Maximum ICU nesting depth (${MAX_DEPTH}) exceeded`, source, i);
      }
    } else if (ch === "}") {
      depth--;
      if (depth < 0) {
        throw new ICUSyntaxError("Unexpected '}'", source, i);
      }
    }
  }
}

function isUnquotedSelfClosingTag(el: LiteralElement): string | undefined {
  if (el.rawValue !== undefined) return undefined;
  const match = SELF_CLOSING_TAG_RE.exec(el.value);
  if (!match) return undefined;
  if (el.location && el.location.end.offset - el.location.start.offset !== el.value.length) {
    return undefined;
  }
  return match[1];
}

function toNumberFormatOptions(opts: ExtendedNumberFormatOptions): Intl.NumberFormatOptions {
  const { scale: _scale, ...rest } = opts;
  return { ...rest };
}

function convertFormat(
  el: Extract<MessageFormatElement, { type: TYPE.number | TYPE.date | TYPE.time }>,
): Extract<IRPart, { type: "format" }> {
  const { style } = el;
  if (el.type === TYPE.number) {
    if (style == null || typeof style === "string") {
      return { type: "format", name: el.value, kind: "number", style: style ?? undefined };
    }
    if (isNumberSkeleton(style)) {
      const skeletonPercent = style.tokens.some((t) => t.stem === "percent");
      const skeletonScale =
        typeof style.parsedOptions.scale === "number" ? style.parsedOptions.scale : 1;
      return {
        type: "format",
        name: el.value,
        kind: "number",
        parsedOptions: toNumberFormatOptions(style.parsedOptions),
        skeletonPercent,
        skeletonScale,
      };
    }
    return { type: "format", name: el.value, kind: "number" };
  }

  const kind = el.type === TYPE.date ? "date" : "time";
  if (style == null || typeof style === "string") {
    return { type: "format", name: el.value, kind, style: style ?? undefined };
  }
  if (isDateTimeSkeleton(style)) {
    return {
      type: "format",
      name: el.value,
      kind,
      style: `::${style.pattern}`,
      parsedOptions: style.parsedOptions,
    };
  }
  return { type: "format", name: el.value, kind };
}

function pushPluralLiteral(raw: string, out: IRPart[]): void {
  let buf = "";
  let quoted = false;
  const flush = (): void => {
    if (buf.length > 0) {
      out.push({ type: "text", value: buf });
      buf = "";
    }
  };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] ?? "";
    if (quoted) {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          buf += "'";
          i++;
        } else {
          quoted = false;
        }
      } else {
        buf += ch;
      }
      continue;
    }
    if (ch === "'") {
      if (raw[i + 1] === "'") {
        buf += "'";
        i++;
      } else if (isQuotedStart(raw[i + 1])) {
        quoted = true;
      } else {
        buf += "'";
      }
    } else if (ch === "#") {
      flush();
      out.push({ type: "pound" });
    } else {
      buf += ch;
    }
  }
  flush();
}

function getErrorOffset(err: unknown): number {
  if (!isObj(err)) return 0;
  const loc = err["location"];
  if (!isObj(loc)) return 0;
  const start = loc["start"];
  if (!isObj(start)) return 0;
  const offset = start["offset"];
  return typeof offset === "number" ? offset : 0;
}

/** Mutable state shared by the per-node converters of one `parseICU` call. */
interface ConvertContext {
  readonly source: string;
  readonly params: Set<string>;
  readonly tags: Set<string>;
  hasMarkup: boolean;
}

type MatchElement = Extract<MessageFormatElement, { type: TYPE.select | TYPE.plural }>;
type TagElement = Extract<MessageFormatElement, { type: TYPE.tag }>;

function convertLiteral(
  ctx: ConvertContext,
  el: LiteralElement,
  inPlural: boolean,
  out: IRPart[],
): void {
  const selfTag = isUnquotedSelfClosingTag(el);
  if (selfTag !== undefined) {
    ctx.hasMarkup = true;
    ctx.tags.add(selfTag);
    out.push({ type: "tag", name: selfTag, selfClosing: true, children: [] });
  } else if (inPlural && (el.rawValue ?? el.value).includes("#")) {
    pushPluralLiteral(el.rawValue ?? el.value, out);
  } else if (el.value.length > 0) {
    out.push({ type: "text", value: el.value });
  }
}

function convertMatch(
  ctx: ConvertContext,
  el: MatchElement,
  depth: number,
  inPlural: boolean,
): IRMatch {
  ctx.params.add(el.value);
  const plural = isPluralElement(el);
  const cases: Record<string, readonly IRPart[]> = {};
  for (const [key, option] of Object.entries(el.options)) {
    if (isSafeKey(key))
      cases[key] = convertElements(ctx, option.value, depth + 1, plural || inPlural);
  }
  let kind: IRMatch["kind"] = "select";
  if (plural) kind = el.pluralType === "ordinal" ? "selectordinal" : "plural";
  return {
    type: "match",
    kind,
    name: el.value,
    offset: plural && el.offset !== 0 ? el.offset : undefined,
    cases,
  };
}

function convertTag(ctx: ConvertContext, el: TagElement, depth: number, inPlural: boolean): IRPart {
  ctx.hasMarkup = true;
  ctx.tags.add(el.value);
  return {
    type: "tag",
    name: el.value,
    children: convertElements(ctx, el.children, depth + 1, inPlural),
  };
}

function convertElements(
  ctx: ConvertContext,
  elements: readonly MessageFormatElement[],
  depth: number,
  inPlural: boolean,
): IRPart[] {
  if (depth > MAX_DEPTH) {
    throw new ICUSyntaxError(`Maximum ICU nesting depth (${MAX_DEPTH}) exceeded`, ctx.source, 0);
  }
  const out: IRPart[] = [];
  for (const el of elements) {
    switch (el.type) {
      case TYPE.literal:
        convertLiteral(ctx, el, inPlural, out);
        break;
      case TYPE.argument:
        ctx.params.add(el.value);
        out.push({ type: "var", name: el.value });
        break;
      case TYPE.pound:
        out.push({ type: "pound" });
        break;
      case TYPE.number:
      case TYPE.date:
      case TYPE.time:
        ctx.params.add(el.value);
        out.push(convertFormat(el));
        break;
      case TYPE.select:
      case TYPE.plural:
        out.push(convertMatch(ctx, el, depth, inPlural));
        break;
      case TYPE.tag:
        out.push(convertTag(ctx, el, depth, inPlural));
        break;
    }
  }
  return out;
}

/**
 * Parse an ICU MessageFormat 1.0 template using `@formatjs/icu-messageformat-parser`.
 *
 * @param source - ICU template.
 * @returns The compiled IR plus argument and tag names.
 * @throws ICUSyntaxError for malformed templates, a missing `other` case, unsupported argument
 * types (e.g. `spellout`), or nesting deeper than 32 levels.
 * @example
 * ```ts
 * parseICU("{n, plural, one {# item} other {# items}}").params; // ["n"]
 * ```
 */
export function parseICU(source: string): ParseICUResult {
  checkBraceLimits(source);

  let ast: MessageFormatElement[];
  try {
    ast = parse(source, {
      requiresOtherClause: true,
      shouldParseSkeletons: true,
      captureLocation: true,
      captureEscapes: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ICUSyntaxError(msg, source, getErrorOffset(err));
  }

  const ctx: ConvertContext = { source, params: new Set(), tags: new Set(), hasMarkup: false };
  const parts = convertElements(ctx, ast, 0, false);
  return {
    ir: { parts, meta: { hasMarkup: ctx.hasMarkup } },
    params: [...ctx.params],
    tags: [...ctx.tags],
  };
}
