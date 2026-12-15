import type * as Oxc from "oxc-parser";
import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ parses: 0 }));

vi.mock("oxc-parser", async (importOriginal) => {
  const original = await importOriginal<typeof Oxc>();
  return {
    ...original,
    parseSync: (...args: Parameters<typeof original.parseSync>) => {
      calls.parses++;
      return original.parseSync(...args);
    },
  };
});

const { scanSourceFile } = await import("../../src/check/scanner.js");

describe("scanner: one parse per file", () => {
  it("finds keys, hardcoded text, zod messages and escaped translators from one parse", () => {
    const result = scanSourceFile(
      "src/page.tsx",
      [
        'const t = useTranslations("auth");',
        't("title");',
        "export const el = <p>Hello there</p>;",
        'export const schema = z.string().min(1, "Required");',
        "render(t);",
      ].join("\n"),
    );
    expect(calls.parses).toBe(1);
    expect(result.references.map((ref) => ref.key)).toEqual(["auth.title"]);
    expect(result.hardcodedTexts).toHaveLength(1);
    expect(result.zodMessages).toHaveLength(1);
    expect(result.translatorEscapes).toHaveLength(1);
  });
});
