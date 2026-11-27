import { isFn, own, PLACEHOLDER_RE, primitiveStr } from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "./types.js";

/** Replaces `{name}` with primitive params; unknown or non-primitive params stay verbatim. */
const interpolate = (text: string, params?: Record<string, unknown>): string =>
  params
    ? text.replaceAll(
        PLACEHOLDER_RE,
        (placeholder, name: string) => primitiveStr(own(params, name)) ?? placeholder,
      )
    : text;

/** Joins an all-string part list; keeps the list when a tag renderer returned a non-string. */
const finalizeParts = (parts: unknown[]): string | unknown[] =>
  parts.some((part) => typeof part !== "string") ? parts : parts.join("");

interface TagFrame<TItem> {
  readonly name: string;
  readonly children: TItem[];
}

const SELF_CLOSE_RE = /^<([\w-]+)\s*\/>/u;
const OPEN_TAG_RE = /^<([\w-]+)>/u;
const CLOSE_TAG_RE = /^<\/([\w-]+)\s*>/u;

/** How {@link scanTags} turns text runs and tags into output items. */
interface TagSink<TItem> {
  readonly text: (segment: string) => TItem;
  /** A `<tag/>`; `undefined` emits nothing. */
  readonly selfClosing: (name: string) => TItem | undefined;
  /** A closed `<tag>…</tag>`: push its rendered form (zero or more items). */
  readonly closed: (name: string, children: TItem[], push: (item: TItem) => void) => void;
}

/**
 * Splits `<tag>` markup into output items. Scans left to right with `indexOf("<")` and anchored
 * regexes on the tail instead of one global regex, so pathological inputs (unbalanced or deeply
 * nested tags) stay linear in the template length rather than backtracking. Stray `<` and unclosed
 * tags stay literal text, in their original position.
 */
const scanTags = <TItem>(template: string, sink: TagSink<TItem>): TItem[] => {
  const root: TItem[] = [];
  const stack: TagFrame<TItem>[] = [];
  const push = (item: TItem): void => {
    (stack.at(-1)?.children ?? root).push(item);
  };
  const pushText = (segment: string): void => {
    if (segment.length > 0) push(sink.text(segment));
  };

  let pos = 0;
  while (pos < template.length) {
    const lt = template.indexOf("<", pos);
    if (lt === -1) {
      pushText(template.slice(pos));
      break;
    }
    pushText(template.slice(pos, lt));
    const tail = template.slice(lt);
    const selfMatch = SELF_CLOSE_RE.exec(tail);
    if (selfMatch?.[1] !== undefined) {
      const item = sink.selfClosing(selfMatch[1]);
      if (item !== undefined) push(item);
      pos = lt + selfMatch[0].length;
      continue;
    }
    const openMatch = OPEN_TAG_RE.exec(tail);
    if (openMatch?.[1] !== undefined) {
      stack.push({ name: openMatch[1], children: [] });
      pos = lt + openMatch[0].length;
      continue;
    }
    const closeMatch = CLOSE_TAG_RE.exec(tail);
    const top = stack.at(-1);
    if (closeMatch?.[1] !== undefined && top?.name === closeMatch[1]) {
      stack.pop();
      sink.closed(top.name, top.children, push);
      pos = lt + closeMatch[0].length;
      continue;
    }
    pushText("<");
    pos = lt + 1;
  }

  // Unclosed tags, innermost first: flush the literal `<tag>` and its children into the parent.
  for (let frame = stack.pop(); frame; frame = stack.pop()) {
    push(sink.text(`<${frame.name}>`));
    for (const child of frame.children) push(child);
  }
  return root;
};

const renderTags = (template: string, params: Record<string, unknown> | undefined): unknown[] =>
  scanTags<unknown>(template, {
    text: (segment) => interpolate(segment, params),
    selfClosing: (name) => {
      const fn = own(params, name);
      return isFn(fn) ? fn("") : undefined;
    },
    // A closed tag renders via its renderer, spreads if a list, else stays as-is unless empty.
    closed: (name, children, push) => {
      const inner = finalizeParts(children);
      const fn = own(params, name);
      if (isFn(fn)) push(fn(inner));
      else if (Array.isArray(inner)) for (const item of inner) push(item);
      else if (typeof inner === "string" ? inner.length > 0 : inner != null) push(inner);
    },
  });

const renderTagParts = (
  template: string,
  params: Record<string, unknown> | undefined,
): MessagePart[] =>
  scanTags<MessagePart>(template, {
    text: (segment) => ({ type: "text", value: interpolate(segment, params) }),
    selfClosing: (name) => ({ type: "tag", name, children: [] }),
    closed: (name, children, push) => {
      push({ type: "tag", name, children });
    },
  });

/**
 * Default syntax: `{name}` placeholders and `<tag>…</tag>` / `<tag/>` rich-text renderers.
 * Never throws; unknown placeholders and tags are left as text.
 *
 * @example
 * ```ts
 * simpleSyntax.format("Hi <b>{name}</b>", { name: "Ada", b: (c) => `*${c}*` }, "en"); // "Hi *Ada*"
 * ```
 */
export const simpleSyntax: SyntaxAdapter<"simple"> = {
  id: "simple",
  format: (template, params) =>
    template.includes("<")
      ? finalizeParts(renderTags(template, params))
      : interpolate(template, params),
  formatToParts: (template, params) => renderTagParts(template, params),
};
