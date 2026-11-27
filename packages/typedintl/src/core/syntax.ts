import { own } from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "./types.js";

const interp = (s: string, p?: Record<string, unknown>): string =>
  p
    ? s.replace(/\{([^{}]+)\}/g, (m, k: string) => {
        const v = own(p, k);
        return v == null ? m : String(v);
      })
    : s;

const fin = (a: unknown[]): string | unknown[] =>
  a.some((v) => typeof v !== "string") ? a : a.join("");

interface TagFrame {
  readonly name: string;
  readonly children: unknown[];
}

const SELF_CLOSE_RE = /^<([\w-]+)\s*\/>/;
const OPEN_TAG_RE = /^<([\w-]+)>/;
const CLOSE_TAG_RE = /^<\/([\w-]+)\s*>/;

/** Linear-time O(N) tag scanner (avoids catastrophic backtracking on `<tag>...`). */
const walk = (s: string, p: Record<string, unknown> | undefined, raw: boolean): unknown[] => {
  const root: unknown[] = [];
  const stack: TagFrame[] = [];
  const push = (item: unknown): void => {
    (stack.length ? stack[stack.length - 1]!.children : root).push(item);
  };
  const pushText = (seg: string): void => {
    if (!seg) return;
    push(raw ? { type: "text", value: interp(seg, p) } : interp(seg, p));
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
    if (selfMatch) {
      const tag = selfMatch[1]!;
      if (raw) push({ type: "tag", name: tag, children: [] });
      else {
        const fn = own(p, tag);
        if (typeof fn === "function") push((fn as (v: unknown) => unknown)(""));
      }
      pos = lt + selfMatch[0].length;
      continue;
    }
    const openMatch = OPEN_TAG_RE.exec(tail);
    if (openMatch) {
      stack.push({ name: openMatch[1]!, children: [] });
      pos = lt + openMatch[0].length;
      continue;
    }
    const closeMatch = CLOSE_TAG_RE.exec(tail);
    if (closeMatch && stack.length && stack[stack.length - 1]!.name === closeMatch[1]) {
      const frame = stack.pop()!;
      if (raw) {
        push({ type: "tag", name: frame.name, children: frame.children });
      } else {
        const inner = fin(frame.children);
        const fn = own(p, frame.name);
        if (typeof fn === "function") push((fn as (v: unknown) => unknown)(inner));
        else if (Array.isArray(inner)) {
          for (const item of inner) push(item);
        } else if (inner) push(inner);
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

export const simpleSyntax: SyntaxAdapter<"simple"> = {
  id: "simple",
  format: (t, p) => (t.includes("<") ? fin(walk(t, p, false)) : interp(t, p)),
  formatToParts: (t, p) => walk(t, p, true) as MessagePart[],
};
