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

/** The quickest of `times` runs of `run`. */
async function quickest(run: () => unknown, times: number): Promise<number> {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < times; index++) {
    // oxlint-disable-next-line no-await-in-loop -- runs one after the other, to time each
    best = Math.min(best, await timed(run));
  }
  return best;
}

/**
 * Fails when `hostile` takes far longer than `plain`: the same call on text of the same length with
 * nothing the expressions look for. A linear scan takes about as long on both; one that backtracks
 * takes seconds to minutes at these lengths. Both are timed in this process, one after the other,
 * so a loaded or slow runner slows both alike (a fixed wall-clock cap failed on one). The hostile
 * run gets three tries, so one stall of the runner does not fail it.
 */
async function expectLinear(plain: () => unknown, hostile: () => unknown): Promise<void> {
  const base = await quickest(plain, 3);
  const budget = base * 10 + 50;
  let took = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3 && took >= budget; attempt++) {
    // oxlint-disable-next-line no-await-in-loop -- a retry only after a slow run
    took = await timed(hostile);
  }
  expect(took, `${took.toFixed(0)} ms, against ${base.toFixed(0)} ms on plain text`).toBeLessThan(
    budget,
  );
}

/** The catalog `migrate` makes of the i18next message `value`, beside one it reads. */
const migrateInterpolation = (value: string): Record<string, unknown> =>
  migrateCatalogObject({ k: value, ok: "{{ n , number }}" }, "i18next", new Set());

/** The errors `check` reports on an i18next catalog whose read message `k` is `k`. */
async function checkPlaceholder(k: string): Promise<number> {
  const sources = createMemorySourceProvider({
    "locales/en.ts": catalogModule({ k, ok: "{{ - name }}" }),
    "src/a.ts": 't("k"); t("ok", { name: 1 });',
  });
  return (await checkProject(sources, { syntax: "i18next", workers: false })).errors;
}

/** How many hard-coded texts the scanner finds in a paragraph of `word`. */
const hardcodedTexts = (word: string): number =>
  scanSourceFile("src/a.tsx", `export const A = () => <p>${word}</p>;`).hardcodedTexts.length;

/** A pnpm-workspace.yaml with `spaces` after one glob and `slashes` twice inside another. */
const workspaceYaml = (spaces: string, slashes: string): string =>
  `packages:\n  - "apps/*"${spaces}x\n  - pkg${slashes}a${slashes}\n  - lib # note\n`;

/** Trims runs of newlines, slashes and spaces, each `fill(char)` long, and checks the results. */
function trims(fill: (char: string) => string): void {
  const newlines = `a${fill("\n")}b\n\n`;
  const slashes = `a${fill("/")}b//`;
  const comment = `a${fill(" ")}b  # c`;
  expect(trimEndOf(newlines, "\n")).toBe(newlines.slice(0, -2));
  expect(trimEndOf(slashes, "/")).toBe(slashes.slice(0, -2));
  expect(stripHashComment(comment)).toBe(comment.slice(0, -5));
}

// Inputs that made overlapping quantifiers backtrack quadratically or cubically.
describe("regular expressions scan hostile text in linear time", () => {
  it("migrate: an unclosed i18next interpolation with a long format", async () => {
    let out: Record<string, unknown> = {};
    await expectLinear(
      () => migrateInterpolation("a".repeat(3004)),
      () => {
        out = migrateInterpolation(`{{a,${" ".repeat(3000)}`);
      },
    );
    expect(out["ok"]).toBe("{n, number}");
  });

  it("migrate: a long run of unclosed $t( nestings", async () => {
    let notes = new Set<string>();
    const migrate = (value: string) => {
      notes = new Set();
      migrateCatalogObject({ k: value, ok: "See $t(common.help)" }, "i18next", notes);
    };
    await expectLinear(
      () => {
        migrate("a".repeat(160_000));
      },
      () => {
        migrate("$t(".repeat(40_000));
      },
    );
    expect([...notes].some((note) => note.includes('"$t(common.help)"'))).toBe(true);
  });

  it("codegen: a long upper-case registry name splits into words", async () => {
    let words: string[] = [];
    await expectLinear(
      () => nameWords("a".repeat(40_000)),
      () => {
        words = nameWords("A".repeat(40_000));
      },
    );
    expect(words).toHaveLength(1);
    expect(nameWords("HTTPServerURLError")).toEqual(["HTTP", "Server", "URL", "Error"]);
    expect(nameWords("resetsAtUTC")).toEqual(["resets", "At", "UTC"]);
  });

  it("check: an unclosed i18next placeholder with long whitespace", async () => {
    let errors = -1;
    await expectLinear(
      () => checkPlaceholder("a".repeat(150_002)),
      async () => {
        errors = await checkPlaceholder(`{{${" ".repeat(150_000)}`);
      },
    );
    expect(errors).toBe(0);
  });

  it("scanner: a long capitalised word in UI text", async () => {
    let found = 0;
    await expectLinear(
      () => hardcodedTexts(`a${"a".repeat(150_000)}!`),
      () => {
        found = hardcodedTexts(`a${"A".repeat(150_000)}!`);
      },
    );
    expect(found).toBe(1);
  });

  it("workspace: long whitespace and slash runs in pnpm-workspace.yaml", async () => {
    const plain = "a".repeat(150_000);
    let globs: string[] = [];
    await expectLinear(
      () => parseWorkspaceYaml(workspaceYaml(plain, plain)),
      () => {
        globs = parseWorkspaceYaml(workspaceYaml(" ".repeat(150_000), "/".repeat(150_000)));
      },
    );
    expect(globs).toHaveLength(3);
    expect(globs[2]).toBe("lib");
    expect(parseWorkspaceYaml(`packages: ["a"${" ".repeat(150_000)}x]\n`)).toHaveLength(1);
  });

  it("formatters: a path prefix with a long inner slash run", async () => {
    const prefix = `a${"/".repeat(150_000)}b`;
    let out = "";
    await expectLinear(
      () => toReportPath("x.ts", `./a${"a".repeat(150_000)}b//`),
      () => {
        out = toReportPath("x.ts", `./${prefix}//`);
      },
    );
    expect(out).toBe(`${prefix}/x.ts`);
    expect(toReportPath("x.ts", "././apps/web/")).toBe("apps/web/x.ts");
    expect(toReportPath("x.ts", "//apps/web//")).toBe("apps/web/x.ts");
  });

  it("trim helpers (compile output, Vite catalog bases, CLI paths): long inner runs", async () => {
    await expectLinear(
      () => {
        trims(() => "a".repeat(150_000));
      },
      () => {
        trims((char) => char.repeat(150_000));
      },
    );
    expect(trimEndOf("///", "/")).toBe("");
    expect(stripHashComment("a#b # c")).toBe("a#b");
    expect(stripHashComment("# top")).toBe("# top");
  });
});
