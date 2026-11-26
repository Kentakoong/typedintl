export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export function mergeObj(
  t: Record<string, unknown>,
  s: Record<string, unknown>,
): Record<string, unknown> {
  for (const k in s) {
    t[k] = isObj(s[k]) && isObj(t[k]) ? mergeObj({ ...t[k] }, s[k]) : s[k];
  }
  return t;
}
