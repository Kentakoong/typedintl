import type { MessagePart, SyntaxAdapter } from "./types.js";

const interp = (s: string, p?: Record<string, unknown>): string =>
  p ? s.replace(/\{([^{}]+)\}/g, (m, k: string) => (p[k] as string | undefined) ?? m) : s;

const fin = (a: unknown[]): string | unknown[] =>
  a.some((v) => typeof v !== "string") ? a : a.join("");

const walk = (s: string, p: Record<string, unknown> | undefined, raw: boolean): unknown[] => {
  const a = s.split(/<([\w-]+)(?:\/>|>([\s\S]*?)<\/\1>)/);
  const out: unknown[] = [];
  for (let i = 0; i < a.length; i += 3) {
    if (a[i]) out.push(raw ? { type: "text", value: interp(a[i]!, p) } : interp(a[i]!, p));
    const tag = a[i + 1];
    if (tag) {
      const ch = a[i + 2] ? walk(a[i + 2]!, p, raw) : [];
      if (raw) out.push({ type: "tag", name: tag, children: ch });
      else {
        const inner = fin(ch);
        const fn = p?.[tag];
        if (typeof fn === "function") out.push((fn as (v: unknown) => unknown)(inner));
        else if (Array.isArray(inner)) out.push(...inner);
        else if (inner) out.push(inner);
      }
    }
  }
  return out;
};

export const simpleSyntax: SyntaxAdapter<"simple"> = {
  id: "simple",
  format: (t, p) => (t.includes("<") ? fin(walk(t, p, false)) : interp(t, p)),
  formatToParts: (t, p) => walk(t, p, true) as MessagePart[],
};
