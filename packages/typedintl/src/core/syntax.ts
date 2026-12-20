import { isFn, isSafeKey, own, primitiveStr } from "@typedintl/shared";
import { withPlain } from "./plain.js";
import type { MessagePart, ParamKind, SyntaxAdapter } from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** The name of the placeholder `text[start - 1 .. end]`, spaces trimmed (`{ name }`) as the types do. */
const paramName = (text: string, start: number, end: number): string => {
  let from = start;
  let to = end;
  while (from < to && text[from] === " ") from++;
  while (to > from && text[to - 1] === " ") to--;
  return text.slice(from, to);
};

/**
 * A template's placeholders, found once: `[text, name, raw, text, name, raw, …, text]`, where
 * `raw` is the placeholder as written (`{ name }`), kept when its param is unknown or not a
 * primitive. A name is the same string on every call, so V8 looks it up as a known key (a fresh
 * slice per call cost more than the rest of the call).
 *
 * Same matches as `/\{([^{}]+)\}/gu` (a brace pair with a non-empty, brace-free name), found with
 * `indexOf`. `open` and `close` only move forward, so the scan stays linear.
 */
const placeholders = (text: string): readonly string[] => {
  const parts: string[] = [];
  let copied = 0;
  let open = text.indexOf("{");
  let close = text.indexOf("}");
  while (open !== -1 && close !== -1) {
    if (close < open) {
      close = text.indexOf("}", open);
      continue;
    }
    const next = text.indexOf("{", open + 1);
    if (next !== -1 && next < close) {
      open = next;
      continue;
    }
    if (close > open + 1) {
      // Left to right: the text before reads `copied` before the placeholder moves it.
      parts.push(
        text.slice(copied, open),
        paramName(text, open + 1, close),
        text.slice(open, (copied = close + 1)),
      );
    }
    open = next;
    close = text.indexOf("}", close + 1);
  }
  parts.push(text.slice(copied));
  return parts;
};

/** Templates' {@link placeholders}; emptied when full (templates are few: a catalog's). */
const found = new Map<string, readonly string[]>();

/** `parts` ({@link placeholders}) with each placeholder replaced by its primitive param. */
const fill = (parts: readonly string[], params: Record<string, unknown>): string => {
  let out = parts[0] ?? "";
  for (let at = 1; at < parts.length; at += 3) {
    out += (primitiveStr(own(params, parts[at] ?? "")) ?? parts[at + 1]) + (parts[at + 2] ?? "");
  }
  return out;
};

/** Replaces `{name}` (or `{ name }`) with primitive params; others stay as written. */
const interpolate = (text: string, params?: Record<string, unknown>): string => {
  if (!params || !text.includes("{")) return text;
  let parts = found.get(text);
  if (parts === undefined) {
    if (found.size >= 10_000) found.clear();
    found.set(text, (parts = placeholders(text)));
  }
  return fill(parts, params);
};

/** {@link interpolate} for a run of text between tags: a fresh slice each call, so not kept. */
const interpolateRun = (text: string, params?: Record<string, unknown>): string =>
  params && text.includes("{") ? fill(placeholders(text), params) : text;

/** Joins an all-string part list; keeps the list when a tag renderer returned a non-string. */
const finalizeParts = (parts: unknown[]): string | unknown[] =>
  parts.some((part) => typeof part !== "string") ? parts : parts.join("");

interface TagFrame<TItem> {
  readonly name: string;
  readonly children: TItem[];
}

/**
 * At a `<`: `<name/>` (group 1), `<name>` (group 2) or `</name>` (group 3), tried in that order.
 * Sticky, so `exec` runs at `lastIndex` without slicing the tail. Each alternative is linear.
 */
const TAG_RE = /<(?:([\w-]+)\s*\/|([\w-]+)|\/([\w-]+)\s*)>/uy;

/** How {@link scanTags} turns text runs and tags into output items. */
interface TagSink<TItem> {
  readonly text: (segment: string) => TItem;
  /** A `<tag/>`; `undefined` emits nothing. */
  readonly selfClosing: (name: string) => TItem | undefined;
  /** A closed `<tag>…</tag>`: push its rendered form (zero or more items). */
  readonly closed: (name: string, children: TItem[], push: (item: TItem) => void) => void;
}

/**
 * Splits `<tag>` markup into output items. Scans left to right with `indexOf("<")` and a sticky
 * regex anchored at each `<` instead of one global regex, so pathological inputs (unbalanced or deeply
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
    // Set right before `exec`: a renderer called below may re-enter `scanTags`.
    TAG_RE.lastIndex = lt;
    const [whole = "", selfName, openName, closeName] = TAG_RE.exec(template) ?? [];
    const top = stack.at(-1);
    pos = lt + whole.length;
    if (selfName !== undefined) {
      const item = sink.selfClosing(selfName);
      if (item !== undefined) push(item);
    } else if (openName !== undefined) {
      stack.push({ name: openName, children: [] });
    } else if (closeName !== undefined && top?.name === closeName) {
      stack.pop();
      sink.closed(top.name, top.children, push);
    } else {
      pushText("<");
      pos = lt + 1;
    }
  }

  // Unclosed tags stay literal: the frames left form one nested chain, and each frame's children
  // all precede the next frame's `<tag>`, so flattening outermost first into the root gives the
  // same order as folding each frame into its parent, without re-copying children per level
  // (quadratic for `"<b>".repeat(n)`).
  for (const frame of stack) {
    root.push(sink.text(`<${frame.name}>`));
    for (const child of frame.children) root.push(child);
  }
  return root;
};

const renderTags = (template: string, params: Record<string, unknown> | undefined): unknown[] =>
  scanTags<unknown>(template, {
    text: (segment) => interpolateRun(segment, params),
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
    text: (segment) => ({ type: "text", value: interpolateRun(segment, params) }),
    selfClosing: (name) => ({ type: "tag", name, children: [] }),
    closed: (name, children, push) => {
      push({ type: "tag", name, children });
    },
  });

const TAG_SCAN_RE = /<(?:([\w-]+)\s*\/|([\w-]+))>/gu;

/**
 * Development only (`SyntaxAdapter.paramKinds`): every `{name}` is text, every `<tag/>` and closed
 * `<tag>…</tag>` needs its renderer. A `<tag>` never closed stays text, so it needs nothing.
 */
function simpleParamKinds(template: string): Record<string, ParamKind> {
  const kinds: Record<string, ParamKind> = {};
  // As the types read placeholders: from each `{` to the next `}`; one holding a `{` (`{{name}}`)
  // or nothing names no param.
  let start = template.indexOf("{");
  while (start !== -1) {
    const end = template.indexOf("}", start + 1);
    if (end === -1) break;
    const raw = template.slice(start + 1, end);
    const name = raw.trim();
    if (name.length > 0 && !raw.includes("{") && isSafeKey(name)) kinds[name] = "text";
    start = template.indexOf("{", end + 1);
  }
  if (!template.includes("<")) return kinds;
  for (const match of template.matchAll(TAG_SCAN_RE)) {
    const [, selfClosing, open] = match;
    const name = selfClosing ?? open ?? "";
    const used =
      selfClosing !== undefined || template.includes(`</${name}>`, (match.index ?? 0) + 1);
    if (used && isSafeKey(name)) kinds[name] = "tag";
  }
  return kinds;
}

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
  format: /*#__PURE__*/ withPlain(
    (template: string, params?: Record<string, unknown>) =>
      template.includes("<")
        ? finalizeParts(renderTags(template, params))
        : interpolate(template, params),
    // Without `{` or `<` the template is the output.
    (template) => !template.includes("{") && !template.includes("<"),
  ),
  formatToParts: (template, params) => renderTagParts(template, params),
};
// Development only, added after: production builds drop the statement whole (with
// `simpleParamKinds`), and the object stays free of side effects, so a bundle that never uses the
// simple syntax drops it too. The guard is the one of `createEngine` (core/intl.ts).
if (
  ((typeof process === "object" && typeof Deno !== "object") ||
    typeof __TYPEDINTL_DEV__ === "boolean") &&
  process.env.NODE_ENV !== "production"
) {
  Object.assign(simpleSyntax, { paramKinds: simpleParamKinds });
}
