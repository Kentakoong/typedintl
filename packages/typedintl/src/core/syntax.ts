import { isFn, own, primitiveStr } from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "./types.js";

const PLACEHOLDER_RE = /\{([^{}]+)\}/gu;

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

interface TagFrame {
  readonly name: string;
  readonly children: unknown[];
}

interface PartFrame {
  readonly name: string;
  readonly children: MessagePart[];
}

const SELF_CLOSE_RE = /^<([\w-]+)\s*\/>/u;
const OPEN_TAG_RE = /^<([\w-]+)>/u;
const CLOSE_TAG_RE = /^<\/([\w-]+)\s*>/u;

/**
 * Renders `<tag>` markup through renderer params. Scans left to right with `indexOf("<")` and
 * anchored regexes on the tail instead of one global regex, so pathological inputs (unbalanced or
 * deeply nested tags) stay linear in the template length rather than backtracking.
 */
/** Emits a closed tag's content: via its renderer, spread if a list, else as-is unless empty. */
const pushClosedTag = (push: (item: unknown) => void, fn: unknown, inner: unknown): void => {
  if (isFn(fn)) {
    push(fn(inner));
  } else if (Array.isArray(inner)) {
    for (const item of inner) push(item);
  } else if (typeof inner === "string" ? inner.length > 0 : inner != null) {
    push(inner);
  }
};

const renderTags = (template: string, params: Record<string, unknown> | undefined): unknown[] => {
  const root: unknown[] = [];
  const stack: TagFrame[] = [];
  const push = (item: unknown): void => {
    const top = stack.at(-1);
    (top ? top.children : root).push(item);
  };
  const pushText = (seg: string): void => {
    if (seg.length > 0) push(interpolate(seg, params));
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
      const fn = own(params, selfMatch[1]);
      if (isFn(fn)) push(fn(""));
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
      const inner = finalizeParts(top.children);
      const fn = own(params, top.name);
      pushClosedTag(push, fn, inner);
      pos = lt + closeMatch[0].length;
      continue;
    }
    pushText("<");
    pos = lt + 1;
  }

  for (const frame of stack) {
    pushText(`<${frame.name}>`);
    for (const child of frame.children) root.push(child);
  }
  return root;
};

/** Same linear scan as `renderTags`, emitting structured `MessagePart` nodes instead. */
const renderTagParts = (
  template: string,
  params: Record<string, unknown> | undefined,
): MessagePart[] => {
  const root: MessagePart[] = [];
  const stack: PartFrame[] = [];
  const push = (item: MessagePart): void => {
    const top = stack.at(-1);
    (top ? top.children : root).push(item);
  };
  const pushText = (seg: string): void => {
    if (seg.length > 0) push({ type: "text", value: interpolate(seg, params) });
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
      push({ type: "tag", name: selfMatch[1], children: [] });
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
      push({ type: "tag", name: top.name, children: top.children });
      pos = lt + closeMatch[0].length;
      continue;
    }
    pushText("<");
    pos = lt + 1;
  }

  for (const frame of stack) {
    push({ type: "text", value: `<${frame.name}>` });
    for (const child of frame.children) root.push(child);
  }
  return root;
};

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
