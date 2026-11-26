import type { IRMatch, IRMessage, IRPart } from "./ir.js";

/** Structured ICU 1.0 syntax error with source offset, 1-based line, and column. */
export class ICUSyntaxError extends SyntaxError {
  readonly offset: number;
  readonly line: number;
  readonly column: number;

  constructor(message: string, source: string, offset: number) {
    let line = 1;
    let column = 1;
    for (let i = 0; i < offset && i < source.length; i++) {
      if (source.charCodeAt(i) === 10) {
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

const TAG_OPEN_RE = /^<([A-Za-z_][\w-]*)\s*(\/?)>/;
const TAG_CLOSE_RE = /^<\/([A-Za-z_][\w-]*)\s*>/;
const WS_RE = /\s/;

/** Parse an ICU MessageFormat 1.0 template into a unified IR, parameter list, and tag list. */
export function parseICU(source: string): ParseICUResult {
  let pos = 0;
  const len = source.length;
  const params = new Set<string>();
  const tags = new Set<string>();

  const err = (msg: string, at = pos): never => {
    throw new ICUSyntaxError(msg, source, at);
  };

  const skipWs = (): void => {
    while (pos < len && WS_RE.test(source[pos]!)) pos++;
  };

  const readIdent = (): string => {
    const start = pos;
    while (pos < len && !/[\s{},]/.test(source[pos]!)) pos++;
    return source.slice(start, pos);
  };

  const readStyle = (): string => {
    const start = pos;
    let quoted = false;
    while (pos < len) {
      const ch = source[pos]!;
      if (quoted) {
        if (ch === "'") {
          if (source[pos + 1] === "'") pos++;
          else quoted = false;
        }
        pos++;
      } else if (ch === "'") {
        if (source[pos + 1] === "'") pos += 2;
        else {
          quoted = true;
          pos++;
        }
      } else if (ch === "}") {
        break;
      } else if (ch === "{") {
        err("Unexpected '{' in format style");
      } else {
        pos++;
      }
    }
    if (pos >= len) err("Unclosed '{'");
    const raw = source.slice(start, pos).trim();
    if (!raw) err("Empty format style");
    return raw;
  };

  const parseArg = (inPlural: boolean): IRPart => {
    const argStart = pos++;
    skipWs();
    const name = readIdent();
    if (!name) err("Expected argument name", argStart);
    params.add(name);
    skipWs();

    if (source[pos] === "}") {
      pos++;
      return { type: "var", name };
    }
    if (source[pos] !== ",") err("Expected ',' or '}' in argument");
    pos++;
    skipWs();

    const kind = readIdent();
    if (!kind) err("Expected argument type");
    skipWs();

    if (kind === "number" || kind === "date" || kind === "time") {
      if (source[pos] === "}") {
        pos++;
        return { type: "format", name, kind };
      }
      if (source[pos] !== ",") err(`Expected ',' or '}' after '${kind}'`);
      pos++;
      skipWs();
      const style = readStyle();
      pos++; // consume '}'
      return { type: "format", name, kind, style };
    }

    if (kind === "plural" || kind === "selectordinal" || kind === "select") {
      if (source[pos] !== ",") err(`Expected ',' after '${kind}'`);
      pos++;
      skipWs();

      let offset: number | undefined;
      if (kind !== "select" && source.startsWith("offset:", pos)) {
        pos += 7;
        skipWs();
        const numStart = pos;
        while (pos < len && source[pos]! >= "0" && source[pos]! <= "9") pos++;
        if (pos === numStart) err("Expected non-negative integer after 'offset:'");
        offset = Number(source.slice(numStart, pos));
        skipWs();
      }

      const cases: Record<string, readonly IRPart[]> = {};
      while (pos < len) {
        skipWs();
        if (source[pos] === "}") {
          pos++;
          if (!Object.hasOwn(cases, "other")) err(`Missing 'other' branch in '${kind}'`, argStart);
          const match: IRMatch =
            offset !== undefined
              ? { type: "match", kind, name, offset, cases }
              : { type: "match", kind, name, cases };
          return match;
        }
        const keyAt = pos;
        const key = readIdent();
        if (!key) err("Expected case selector", keyAt);
        skipWs();
        if (source[pos] !== "{") err(`Expected '{' after selector '${key}'`);
        pos++;
        cases[key] = parsePattern(true, kind !== "select" || inPlural);
      }
      return err(`Unclosed '${kind}' argument`, argStart);
    }

    return err(`Unknown argument type '${kind}'`);
  };

  const parsePattern = (stopAtBrace: boolean, inPlural: boolean, openTag?: string): IRPart[] => {
    const parts: IRPart[] = [];
    let buf = "";
    let quoted = false;

    const flush = (): void => {
      if (buf) {
        parts.push({ type: "text", value: buf });
        buf = "";
      }
    };

    while (pos < len) {
      const ch = source[pos]!;

      if (quoted) {
        if (ch === "'") {
          if (source[pos + 1] === "'") {
            buf += "'";
            pos += 2;
          } else {
            quoted = false;
            pos++;
          }
        } else {
          buf += ch;
          pos++;
        }
        continue;
      }

      if (ch === "'") {
        const next = source[pos + 1];
        if (next === "'") {
          buf += "'";
          pos += 2;
        } else if (next === "{" || next === "}" || next === "<" || (inPlural && next === "#")) {
          quoted = true;
          pos++;
        } else {
          buf += "'";
          pos++;
        }
        continue;
      }

      if (ch === "{") {
        flush();
        parts.push(parseArg(inPlural));
        continue;
      }

      if (ch === "}") {
        if (!stopAtBrace) err("Unmatched '}'");
        if (openTag) err(`Unclosed tag <${openTag}>`);
        flush();
        pos++;
        return parts;
      }

      if (inPlural && ch === "#") {
        flush();
        parts.push({ type: "pound" });
        pos++;
        continue;
      }

      if (ch === "<") {
        const slice = source.slice(pos);
        const closeM = TAG_CLOSE_RE.exec(slice);
        if (closeM) {
          const closeName = closeM[1]!;
          if (closeName !== openTag) err(`Unexpected closing tag </${closeName}>`);
          flush();
          pos += closeM[0].length;
          return parts;
        }
        const openM = TAG_OPEN_RE.exec(slice);
        if (openM) {
          const tagName = openM[1]!;
          const selfClosing = openM[2] === "/";
          tags.add(tagName);
          flush();
          pos += openM[0].length;
          if (selfClosing) {
            parts.push({ type: "tag", name: tagName, selfClosing: true, children: [] });
          } else {
            const children = parsePattern(stopAtBrace, inPlural, tagName);
            parts.push({ type: "tag", name: tagName, children });
          }
          continue;
        }
      }

      buf += ch;
      pos++;
    }

    if (openTag) err(`Unclosed tag <${openTag}>`);
    if (stopAtBrace) err("Unclosed '{'");
    flush();
    return parts;
  };

  const parts = parsePattern(false, false);
  return {
    ir: { parts, meta: { hasMarkup: tags.size > 0 } },
    params: [...params],
    tags: [...tags],
  };
}
