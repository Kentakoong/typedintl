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
import type { IRMatch, IRMessage, IRPart } from "./ir.js";

const MAX_DEPTH = 32;
const SELF_CLOSING_TAG_RE = /^<([A-Za-z_][\w-]*)\s*\/>$/u;

/** Structured ICU 1.0 syntax error with source offset, 1-based line, and column. */
export class ICUSyntaxError extends SyntaxError {
  readonly offset: number;
  readonly line: number;
  readonly column: number;

  constructor(message: string, source: string, offset: number) {
    let line = 1;
    let column = 1;
    for (let i = 0; i < offset && i < source.length; i++) {
      if (source.codePointAt(i) === 10) {
        line++;
        column = 1;
      } else {
        column++;
      }
    }
    super(`${message} (at ${line}:${column})`);
    this.name = "ICUSyntaxError";
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}

export interface ParseICUResult {
  readonly ir: IRMessage;
  readonly params: readonly string[];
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
  const m = SELF_CLOSING_TAG_RE.exec(el.value);
  if (!m) return undefined;
  if (el.location && el.location.end.offset - el.location.start.offset !== el.value.length) {
    return undefined;
  }
  return m[1];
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

/** Parse an ICU MessageFormat 1.0 template using `@formatjs/icu-messageformat-parser`. */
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

  const params = new Set<string>();
  const tags = new Set<string>();
  let hasMarkup = false;

  const convert = (
    elements: readonly MessageFormatElement[],
    depth: number,
    inPlural: boolean,
  ): IRPart[] => {
    if (depth > MAX_DEPTH) {
      throw new ICUSyntaxError(`Maximum ICU nesting depth (${MAX_DEPTH}) exceeded`, source, 0);
    }
    const out: IRPart[] = [];
    for (const el of elements) {
      switch (el.type) {
        case TYPE.literal: {
          const selfTag = isUnquotedSelfClosingTag(el);
          if (selfTag !== undefined) {
            hasMarkup = true;
            tags.add(selfTag);
            out.push({ type: "tag", name: selfTag, selfClosing: true, children: [] });
          } else if (inPlural && (el.rawValue ?? el.value).includes("#")) {
            pushPluralLiteral(el.rawValue ?? el.value, out);
          } else if (el.value.length > 0) {
            out.push({ type: "text", value: el.value });
          }
          break;
        }
        case TYPE.argument: {
          params.add(el.value);
          out.push({ type: "var", name: el.value });
          break;
        }
        case TYPE.pound: {
          out.push({ type: "pound" });
          break;
        }
        case TYPE.number:
        case TYPE.date:
        case TYPE.time: {
          params.add(el.value);
          out.push(convertFormat(el));
          break;
        }
        case TYPE.select:
        case TYPE.plural: {
          params.add(el.value);
          const plural = isPluralElement(el);
          const childInPlural = plural ? true : inPlural;
          const cases: Record<string, readonly IRPart[]> = {};
          for (const [key, opt] of Object.entries(el.options)) {
            if (!isSafeKey(key)) continue;
            cases[key] = convert(opt.value, depth + 1, childInPlural);
          }
          const matchPart: IRMatch = {
            type: "match",
            kind: plural ? (el.pluralType === "ordinal" ? "selectordinal" : "plural") : "select",
            name: el.value,
            offset: plural && el.offset !== 0 ? el.offset : undefined,
            cases,
          };
          out.push(matchPart);
          break;
        }
        case TYPE.tag: {
          hasMarkup = true;
          tags.add(el.value);
          out.push({
            type: "tag",
            name: el.value,
            children: convert(el.children, depth + 1, inPlural),
          });
          break;
        }
      }
    }
    return out;
  };

  return {
    ir: { parts: convert(ast, 0, false), meta: { hasMarkup } },
    params: [...params],
    tags: [...tags],
  };
}
