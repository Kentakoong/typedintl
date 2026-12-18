import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AppBuild,
  buildApp,
  coreDist,
  wordsChunkProblems,
  filesMatching,
  filesWith,
  fixtureCopy,
  isRender,
  loadVite,
  runBuilt,
  wordsChunkRe,
} from "../helpers/namespace-build.js";

// The words grouping on the Rollup majors (installed as `vite6` and `vite7`; the default suite
// builds with the newest, where it is a Rolldown chunk group): there it is `manualChunks`. A scale
// test because Vite 6 and 7 spawn esbuild, which needs memory a loaded test worker of the default
// run does not always have: here each file runs alone, in its own process.

const MAJORS = ["vite6", "vite7"] as const;
const TIMEOUT = 120_000;

/** The German words of each namespace of the fixture. */
const GERMAN = ["Eckladen", "Zur Kasse gehen", "Dein Konto"];

/** A copy of the namespace app per build (its own namespace ids, so its bundle can run here). */
const appCopy = (): string => fixtureCopy("vite-ns-app");

function expectGrouped(run: AppBuild): void {
  expect(filesMatching(run, wordsChunkRe("de"))).toHaveLength(3);
  expect(filesMatching(run, wordsChunkRe("en"))).toHaveLength(3);
  for (const words of GERMAN) expect(filesWith(run, words)).toHaveLength(1);
  for (const words of GERMAN) expect(filesWith(run, words)[0]).toMatch(wordsChunkRe("de"));
}

describe.skipIf(!existsSync(coreDist))("typedintl() namespaces on Rollup (Vite 6 and 7)", () => {
  it.each(MAJORS)(
    "%s: groups words with manualChunks, and the app renders German",
    async (vite) => {
      expect((await loadVite(vite)).version.startsWith(vite.slice(4))).toBe(true);
      const run = await buildApp(appCopy(), { name: "client", vite });
      expect(run.warnings).toEqual([]);
      expectGrouped(run);
      // manualChunks pulls a named module's unclaimed imports into its chunk: the runtime the
      // catalog modules import must not end up in (and load with) the first words chunk.
      expect(wordsChunkProblems(run)).toEqual([]);
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
      await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: wraps an app's manualChunks function, whose chunk is still made",
    async (vite) => {
      const run = await buildApp(appCopy(), {
        name: "manual",
        vite,
        output: {
          manualChunks: (id: string) => (id.endsWith("/src/util.ts") ? "shared-util" : undefined),
        },
      });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /^assets\/shared-util-[\w-]+\.js$/u)).toHaveLength(1);
      expectGrouped(run);
      expect(wordsChunkProblems(run)).toEqual([]);
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: leaves an object manualChunks alone, with a warning, and builds",
    async (vite) => {
      const root = appCopy();
      const run = await buildApp(root, {
        name: "object",
        vite,
        output: { manualChunks: { "shared-util": [path.join(root, "src/util.ts")] } },
      });
      expect(run.warnings.join("\n")).toContain("output.manualChunks is an object");
      expect(filesMatching(run, /^assets\/shared-util-[\w-]+\.js$/u)).toHaveLength(1);
      expect(filesMatching(run, /typedintl-/u)).toEqual([]);
      // Ungrouped, the words are still out of the entry: a chunk per catalog module.
      for (const words of GERMAN) expect(filesWith(run, words)).not.toContain("main.js");
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: builds a library without grouping",
    async (vite) => {
      const run = await buildApp(appCopy(), { name: "lib", vite, lib: true });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /typedintl-/u)).toEqual([]);
      for (const words of GERMAN) expect(filesWith(run, words)).not.toContain("main.js");
    },
    TIMEOUT,
  );
});
