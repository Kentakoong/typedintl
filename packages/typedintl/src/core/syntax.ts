import { isFn, own, primitiveStr } from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "./types.js";

const PLACEHOLDER_RE = /\{([^{}]+)\}/gu;

const interp = (s: string, p?: Record<string, unknown>): string =>
  p ? s.replaceAll(PLACEHOLDER_RE, (m, k: string) => primitiveStr(own(p, k)) ?? m) : s;

const fin = (a: unknown[]): string | unknown[] =>
  a.some((v) => typeof v !== "string") ? a : a.join("");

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

/** Linear-time O(N) tag scanner for formatted strings/elements. */
const walk = (s: string, p: Record<string, unknown> | undefined): unknown[] => {
  const root: unknown[] = [];
  const stack: TagFrame[] = [];
  const push = (item: unknown): void => {
    const top = stack.at(-1);
    (top ? top.children : root).push(item);
  };
  const pushText = (seg: string): void => {
    if (seg.length > 0) push(interp(seg, p));
  };

  let pos = 0;
  while (pos < s.length) {
    const lt = s.indexOf("<", pos);
    if (lt === -1) {
      pushText(s.slice(pos));
      break;
    }
    pushText(s.slice(pos, lt));
    const tail = s.slice(lt);
    const selfMatch = SELF_CLOSE_RE.exec(tail);
    if (selfMatch?.[1] !== undefined) {
      const fn = own(p, selfMatch[1]);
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
      const inner = fin(top.children);
      const fn = own(p, top.name);
      if (isFn(fn)) {
        push(fn(inner));
      } else if (Array.isArray(inner)) {
        for (const item of inner) push(item);
      } else if (typeof inner === "string" ? inner.length > 0 : inner != null) {
        push(inner);
      }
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

/** Linear-time O(N) tag scanner emitting structured MessagePart nodes. */
const walkToParts = (s: string, p: Record<string, unknown> | undefined): MessagePart[] => {
  const root: MessagePart[] = [];
  const stack: PartFrame[] = [];
  const push = (item: MessagePart): void => {
    const top = stack.at(-1);
    (top ? top.children : root).push(item);
  };
  const pushText = (seg: string): void => {
    if (seg.length > 0) push({ type: "text", value: interp(seg, p) });
  };

  let pos = 0;
  while (pos < s.length) {
    const lt = s.indexOf("<", pos);
    if (lt === -1) {
      pushText(s.slice(pos));
      break;
    }
    pushText(s.slice(pos, lt));
    const tail = s.slice(lt);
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

export const simpleSyntax: SyntaxAdapter<"simple"> = {
  id: "simple",
  format: (t, p) => (t.includes("<") ? fin(walk(t, p)) : interp(t, p)),
  formatToParts: (t, p) => walkToParts(t, p),
};
