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

/**
 * Whether `'` followed by `next` starts quoted text: as in formatjs (and ICU), before `'`, `{`,
 * `}`, `<` and `>`, and before `#` only inside a plural or selectordinal case.
 */
const isQuotedStart = (next: string | undefined, inPlural: boolean): boolean =>
  next === "'" ||
  next === "{" ||
  next === "}" ||
  next === "<" ||
  next === ">" ||
  (inPlural && next === "#");

/** What a `{` opened, for {@link checkBraceLimits}: an argument other than plural / selectordinal. */
const ARG = 0;
/** A plural or selectordinal argument. */
const PLURAL_ARG = 1;
/** A case of a non-plural argument (a select's cases, also inside a plural). */
const CASE = 2;
/** A case of a plural or selectordinal argument, where `#` is special. */
const PLURAL_CASE = 3;

/** After an argument's `{`: its name and a plural type (`count, plural,`). */
const PLURAL_ARG_RE = /\s*[^\s,{}]+\s*,\s*(?:plural|selectordinal)\s*,/uy;

/** The frame the `{` at `at` opens inside `top` (`undefined`: the message itself). */
function frameOf(source: string, at: number, top: number | undefined): number {
  if (top === ARG || top === PLURAL_ARG) return top === PLURAL_ARG ? PLURAL_CASE : CASE;
  PLURAL_ARG_RE.lastIndex = at + 1;
  return PLURAL_ARG_RE.test(source) ? PLURAL_ARG : ARG;
}

/**
 * After a `<`: an opening tag's name and `>` (group 1 is `/` for a self-closing tag, which does
 * not nest). The name is scanned up to the next delimiter, so every `<` is read once.
 */
const TAG_OPEN_RE = /[A-Za-z][^\s<>{}'/]*\s*(\/?)>/uy;

/** Whether the `<` at `at` opens a tag that nests (`<b>`, not `<br/>` or `</b>`). */
function opensTag(source: string, at: number): boolean {
  TAG_OPEN_RE.lastIndex = at + 1;
  return TAG_OPEN_RE.exec(source)?.[1] === "";
}

/** Tag nesting after the `<` at `at`: `</…` closes a tag, `<name>` opens one (within the cap). */
function tagDepthAfter(source: string, at: number, tagDepth: number, braceDepth: number): number {
  if (source[at + 1] === "/") return Math.max(0, tagDepth - 1);
  if (!opensTag(source, at)) return tagDepth;
  if (braceDepth + tagDepth >= MAX_DEPTH) {
    throw new ICUSyntaxError(`Maximum ICU nesting depth (${MAX_DEPTH}) exceeded`, source, at);
  }
  return tagDepth + 1;
}

/**
 * Pre-validate `{…}` plus tag nesting depth <= 32 and reject stray top-level `}` in O(N), so a
 * deeply nested template never reaches the recursive parser.
 */
function checkBraceLimits(source: string): void {
  const frames: number[] = [];
  let tagDepth = 0;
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
    const top = frames.at(-1);
    if (ch === "'") {
      if (source[i + 1] === "'") i++;
      else if (isQuotedStart(source[i + 1], top === PLURAL_CASE)) quoted = true;
    } else if (ch === "{") {
      if (frames.length + tagDepth >= MAX_DEPTH) {
        throw new ICUSyntaxError(`Maximum ICU nesting depth (${MAX_DEPTH}) exceeded`, source, i);
      }
      frames.push(frameOf(source, i, top));
    } else if (ch === "<") {
      tagDepth = tagDepthAfter(source, i, tagDepth, frames.length);
    } else if (ch === "}" && frames.pop() === undefined) {
      throw new ICUSyntaxError("Unexpected '}'", source, i);
    }
  }
}

/**
 * The tag name when `el` is a self-closing tag (`<br/>`, `<br />`). formatjs reports one as a
 * literal with the value normalised to `<br/>`, so the source span is what tells it from the quoted
 * text `'<br/>'`.
 */
function isUnquotedSelfClosingTag(el: LiteralElement, source: string): string | undefined {
  if (el.rawValue !== undefined) return undefined;
  const span = el.location
    ? source.slice(el.location.start.offset, el.location.end.offset)
    : el.value;
  return SELF_CLOSING_TAG_RE.exec(span)?.[1];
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

/**
 * A flat copy of `text`. Strings built a character at a time (here, and in the formatjs parser) are
 * trees of cons strings, one 32-byte node per append, and the IR keeps them for the life of the
 * template cache: ~1.6 KB per message. Concatenating and slicing flattens once.
 */
const flat = (text: string): string => (text.length < 13 ? text : `${text} `.slice(0, -1));

/** A literal's text: its slice of the (flat) template when equal, else a flat copy. */
function literalText(source: string, el: LiteralElement): string {
  const { location } = el;
  if (location !== undefined) {
    const slice = source.slice(location.start.offset, location.end.offset);
    if (slice === el.value) return slice;
  }
  return flat(el.value);
}

/**
 * A plural branch's literal text, split at `#`, with ICU quoting resolved. Each text is built from
 * slices of `raw` (joined when quoting splits it), so it is flat: appending a character at a time
 * would make a tree of cons strings that the IR keeps.
 */
function pushPluralLiteral(raw: string, out: IRPart[]): void {
  let parts: string[] = [];
  /** Start of the run of `raw` not yet taken into `parts`. */
  let start = 0;
  let quoted = false;
  const take = (end: number, next: number): void => {
    if (end > start) parts.push(raw.slice(start, end));
    start = next;
  };
  const flush = (end: number): void => {
    take(end, end + 1);
    if (parts.length > 0) {
      out.push({ type: "text", value: parts.length === 1 ? (parts[0] ?? "") : parts.join("") });
      parts = [];
    }
  };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && raw[i + 1] === "'") {
      // `''` is one apostrophe, quoted or not: keep the first, skip the second.
      take(i + 1, i + 2);
      i++;
    } else if (quoted) {
      if (ch === "'") {
        take(i, i + 1);
        quoted = false;
      }
    } else if (ch === "'") {
      if (isQuotedStart(raw[i + 1], true)) {
        take(i, i + 1);
        quoted = true;
      }
    } else if (ch === "#") {
      flush(i);
      out.push({ type: "pound" });
    }
  }
  flush(raw.length);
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
  const selfTag = isUnquotedSelfClosingTag(el, ctx.source);
  if (selfTag !== undefined) {
    ctx.hasMarkup = true;
    ctx.tags.add(selfTag);
    out.push({ type: "tag", name: selfTag, selfClosing: true, children: [] });
  } else if (inPlural && (el.rawValue ?? el.value).includes("#")) {
    pushPluralLiteral(el.rawValue ?? el.value, out);
  } else if (el.value.length > 0) {
    out.push({ type: "text", value: literalText(ctx.source, el) });
  }
}

function convertMatch(ctx: ConvertContext, el: MatchElement, depth: number): IRMatch {
  ctx.params.add(el.value);
  const plural = isPluralElement(el);
  const cases: Record<string, readonly IRPart[]> = {};
  for (const [key, option] of Object.entries(el.options)) {
    // `#` is the number only directly in a plural's cases (and tags there), not in a nested
    // select's: there it is text, as in formatjs.
    if (!isSafeKey(key)) {
      // Such a case could never be selected (lookups skip these keys): dropping it would silently
      // send its value to `other`.
      throw new ICUSyntaxError(
        `"${key}" cannot be used as a ${plural ? "plural" : "select"} case`,
        ctx.source,
        option.location?.start.offset ?? el.location?.start.offset ?? 0,
      );
    }
    cases[key] = convertElements(ctx, option.value, depth + 1, plural);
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
        out.push(convertMatch(ctx, el, depth));
        break;
      case TYPE.tag:
        out.push(convertTag(ctx, el, depth, inPlural));
        break;
    }
  }
  // An array grown by `push` keeps 17+ slots; the cached IR keeps an exact-size copy.
  return out.slice();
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
