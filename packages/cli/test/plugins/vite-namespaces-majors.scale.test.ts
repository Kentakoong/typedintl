import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AppBuild,
  buildApp,
  coreDist,
  filesMatching,
  filesWith,
  fixtureCopy,
  isRender,
  loadVite,
  manyNamespaces,
  PAGES,
  runBuilt,
  startupClosure,
  wordsChunkRe,
  wordsFileProblems,
  wordsFileRe,
} from "../helpers/namespace-build.js";

// The words files on the Rollup majors (installed as `vite6` and `vite7`; the default suite builds
// with the newest, on Rolldown), and the grouping of the words that stay code: there it is
// `manualChunks`. A scale test because Vite 6 and 7 spawn esbuild, which needs memory a loaded test worker of the default
// run does not always have: here each file runs alone, in its own process.

const MAJORS = ["vite6", "vite7"] as const;
const TIMEOUT = 120_000;

/** The German words of each namespace of the fixture. */
const GERMAN = ["Eckladen", "Zur Kasse gehen", "Dein Konto"];

/** A copy of the namespace app per build (its own namespace ids, so its bundle can run here). */
const appCopy = (): string => fixtureCopy("vite-ns-app");

function expectGrouped(run: AppBuild): void {
  expect(filesMatching(run, wordsFileRe("de"))).toHaveLength(3);
  expect(filesMatching(run, wordsFileRe("en"))).toHaveLength(3);
  for (const words of GERMAN) expect(filesWith(run, words)).toHaveLength(1);
  for (const words of GERMAN) expect(filesWith(run, words)[0]).toMatch(wordsFileRe("de"));
}

/** The app with a German file that is more than plain data: its words stay code. */
function withCodeWords(): string {
  const root = appCopy();
  const file = path.join(root, "src/locales/de/checkout.ts");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("payment:", "later: undefined,\n  payment:"),
  );
  return root;
}

describe.skipIf(!existsSync(coreDist))("typedintl() namespaces on Rollup (Vite 6 and 7)", () => {
  it.each(MAJORS)(
    "%s: writes the words into files by page, and the app renders German",
    async (vite) => {
      expect((await loadVite(vite)).version.startsWith(vite.slice(4))).toBe(true);
      const run = await buildApp(appCopy(), { name: "client", vite });
      expect(run.warnings).toEqual([]);
      expectGrouped(run);
      expect(wordsFileProblems(run)).toEqual([]);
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
      expect(wordsFileProblems(run)).toEqual([]);
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: an object manualChunks changes nothing for words that are files",
    async (vite) => {
      const root = appCopy();
      const run = await buildApp(root, {
        name: "object",
        vite,
        output: { manualChunks: { "shared-util": [path.join(root, "src/util.ts")] } },
      });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /^assets\/shared-util-[\w-]+\.js$/u)).toHaveLength(1);
      expectGrouped(run);
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: groups the words that stay code with manualChunks, the runtime out of their chunk",
    async (vite) => {
      const run = await buildApp(withCodeWords(), { name: "code", vite });
      // The value that keeps the file code is also one the build cannot precompile: it says so.
      expect(run.warnings).toHaveLength(1);
      expect(run.warnings[0]).toContain("cannot be precompiled statically");
      const german = filesWith(run, "Zur Kasse gehen");
      expect(german).toHaveLength(1);
      expect(german[0]).toMatch(wordsChunkRe("de"));
      // manualChunks pulls a named module's unclaimed imports into its chunk: the runtime the
      // catalog modules import must not end up in (and load with) the words chunk.
      const chunk = run.files.get(german[0] ?? "") ?? "";
      expect(chunk).not.toContain("typedintl.namespace");
      expect(chunk.length).toBeLessThan(2000);
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: words that stay code share chunks between small pages, and stay lazy",
    async (vite) => {
      const run = await buildApp(manyNamespaces(), { name: "many", vite, minify: true });
      for (const locale of ["en", "de"]) {
        const chunks = filesMatching(run, wordsChunkRe(locale));
        expect(chunks.length).toBeGreaterThanOrEqual(2);
        expect(chunks.length).toBeLessThanOrEqual(PAGES / 4);
      }
      const closure = startupClosure(run.files, "main.js");
      expect([...closure].filter((file) => /typedintl-[a-zA-Z-]+-[\da-f]{6}-/u.test(file))).toEqual(
        [],
      );
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "page7")).resolves.toBe("boot0 de,boot1 de,boot2 de | page7 de");
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: leaves an object manualChunks alone for words that stay code, with a warning",
    async (vite) => {
      const root = withCodeWords();
      const run = await buildApp(root, {
        name: "object-code",
        vite,
        output: { manualChunks: { "shared-util": [path.join(root, "src/util.ts")] } },
      });
      expect(run.warnings.join("\n")).toContain("output.manualChunks is an object");
      expect(filesMatching(run, /typedintl-.*\.js$/u)).toEqual([]);
      // Ungrouped, the words are still out of the entry: a chunk of their own.
      expect(filesWith(run, "Zur Kasse gehen")).not.toContain("main.js");
    },
    TIMEOUT,
  );

  it.each(MAJORS)(
    "%s: builds a library with its words as code, not grouped",
    async (vite) => {
      const run = await buildApp(appCopy(), { name: "lib", vite, lib: true });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /typedintl-/u)).toEqual([]);
      for (const words of GERMAN) expect(filesWith(run, words)).not.toContain("main.js");
    },
    TIMEOUT,
  );
});
