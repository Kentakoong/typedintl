import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { toReportPath } from "../../src/check/formatters.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import { parseWorkspaceYaml } from "../../src/check/workspace.js";
import { nameWords } from "../../src/codegen/model.js";
import { migrateCatalogObject } from "../../src/convert/migrate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import { stripHashComment, trimEndOf } from "../../src/terminal-text.js";
import { catalogModule } from "../helpers/catalog-module.js";

/** Milliseconds `run` takes. */
async function timed(run: () => unknown): Promise<number> {
  const started = performance.now();
  await run();
  return performance.now() - started;
}

// Inputs that made overlapping quantifiers backtrack quadratically or cubically.
describe("regular expressions scan hostile text in linear time", () => {
  it("migrate: an unclosed i18next interpolation with a long format", async () => {
    const value = `{{a,${" ".repeat(3000)}`;
    let out: Record<string, unknown> = {};
    expect(
      await timed(() => {
        out = migrateCatalogObject({ k: value, ok: "{{ n , number }}" }, "i18next", new Set());
      }),
    ).toBeLessThan(1000);
    expect(out["ok"]).toBe("{n, number}");
  });

  it("migrate: a long run of unclosed $t( nestings", async () => {
    const notes = new Set<string>();
    expect(
      await timed(() => {
        migrateCatalogObject(
          { k: "$t(".repeat(40_000), ok: "See $t(common.help)" },
          "i18next",
          notes,
        );
      }),
    ).toBeLessThan(1000);
    expect([...notes].some((note) => note.includes('"$t(common.help)"'))).toBe(true);
  });

  it("codegen: a long upper-case registry name splits into words", async () => {
    let words: string[] = [];
    expect(
      await timed(() => {
        words = nameWords("A".repeat(40_000));
      }),
    ).toBeLessThan(1000);
    expect(words).toHaveLength(1);
    expect(nameWords("HTTPServerURLError")).toEqual(["HTTP", "Server", "URL", "Error"]);
    expect(nameWords("resetsAtUTC")).toEqual(["resets", "At", "UTC"]);
  });

  it("check: an unclosed i18next placeholder with long whitespace", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ k: `{{${" ".repeat(150_000)}`, ok: "{{ - name }}" }),
      "src/a.ts": 't("k"); t("ok", { name: 1 });',
    });
    let errors = -1;
    expect(
      await timed(async () => {
        errors = (await checkProject(sources, { syntax: "i18next", workers: false })).errors;
      }),
    ).toBeLessThan(1000);
    expect(errors).toBe(0);
  });

  it("scanner: a long capitalised word in UI text", async () => {
    const word = `a${"A".repeat(150_000)}!`;
    let found = 0;
    expect(
      await timed(() => {
        found = scanSourceFile("src/a.tsx", `export const A = () => <p>${word}</p>;`).hardcodedTexts
          .length;
      }),
    ).toBeLessThan(1000);
    expect(found).toBe(1);
  });
  it("workspace: long whitespace and slash runs in pnpm-workspace.yaml", async () => {
    const spaces = " ".repeat(150_000);
    const slashes = "/".repeat(150_000);
    const yaml = `packages:\n  - "apps/*"${spaces}x\n  - pkg${slashes}a${slashes}\n  - lib # note\n`;
    let globs: string[] = [];
    expect(
      await timed(() => {
        globs = parseWorkspaceYaml(yaml);
      }),
    ).toBeLessThan(1000);
    expect(globs).toHaveLength(3);
    expect(globs[2]).toBe("lib");
    expect(parseWorkspaceYaml(`packages: ["a"${spaces}x]\n`)).toHaveLength(1);
  });

  it("formatters: a path prefix with a long inner slash run", async () => {
    const prefix = `a${"/".repeat(150_000)}b`;
    let out = "";
    expect(
      await timed(() => {
        out = toReportPath("x.ts", `./${prefix}//`);
      }),
    ).toBeLessThan(1000);
    expect(out).toBe(`${prefix}/x.ts`);
    expect(toReportPath("x.ts", "././apps/web/")).toBe("apps/web/x.ts");
    expect(toReportPath("x.ts", "//apps/web//")).toBe("apps/web/x.ts");
  });

  it("trim helpers (compile output, Vite catalog bases, CLI paths): long inner runs", async () => {
    const newlines = `a${"\n".repeat(150_000)}b\n\n`;
    const slashes = `a${"/".repeat(150_000)}b//`;
    const comment = `a${" ".repeat(150_000)}b  # c`;
    expect(
      await timed(() => {
        expect(trimEndOf(newlines, "\n")).toBe(newlines.slice(0, -2));
        expect(trimEndOf(slashes, "/")).toBe(slashes.slice(0, -2));
        expect(stripHashComment(comment)).toBe(comment.slice(0, -5));
      }),
    ).toBeLessThan(1000);
    expect(trimEndOf("///", "/")).toBe("");
    expect(stripHashComment("a#b # c")).toBe("a#b");
    expect(stripHashComment("# top")).toBe("# top");
  });
});
