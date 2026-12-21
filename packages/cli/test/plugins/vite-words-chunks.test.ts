import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildApp,
  coreDist,
  filesMatching,
  isRender,
  manyNamespaces,
  PAGES,
  startupClosure,
  runBuilt,
  serveApp,
  wordsChunkRe,
} from "../helpers/namespace-build.js";

// An app with many namespaces whose words stay code (they import a helper): each page's words
// used to be a chunk of their own per locale, so a file-routed app ended up with two tiny chunks
// per page. The small groups now share chunks, in every locale, and the words stay lazy.

const TIMEOUT = 120_000;

describe.skipIf(!existsSync(coreDist))("words chunks of an app with many namespaces", () => {
  it(
    "shares chunks between the small pages, keeps the startup words apart, and every page renders",
    async () => {
      const run = await buildApp(manyNamespaces(), { name: "many", minify: true });
      const chunks = (locale: string): string[] => filesMatching(run, wordsChunkRe(locale));
      // 43 namespaces were 43 chunks per locale: now one for the entry's, a few for the pages.
      for (const locale of ["en", "de"]) {
        expect(chunks(locale).length).toBeGreaterThanOrEqual(2);
        expect(chunks(locale).length).toBeLessThanOrEqual(4);
      }
      // Each namespace's words are in exactly one chunk of their locale.
      for (let at = 0; at < PAGES; at += 1) {
        expect(
          chunks("de").filter((file) => (run.files.get(file) ?? "").includes(`page${at} de`)),
        ).toHaveLength(1);
      }
      // The words are lazy: nothing the app starts with imports a words chunk.
      const closure = startupClosure(run.files, "main.js");
      expect([...closure].filter((file) => /typedintl-[a-zA-Z-]+-[\da-f]{6}-/u.test(file))).toEqual(
        [],
      );
      // The entry's own words are not in the chunk of a lazy page's.
      const boot = chunks("de").find((file) => (run.files.get(file) ?? "").includes("boot0 de"));
      expect(boot).toBeDefined();
      expect(run.files.get(boot ?? "")).not.toContain("page0 de");
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      // One at a time: the locale is the app's.
      for (const locale of ["en", "de"] as const) {
        for (const at of [0, 17, PAGES - 1]) {
          // oxlint-disable-next-line no-await-in-loop -- Each render sets the locale it renders in.
          const text = await render(locale, `page${at}`);
          expect(text).toBe(
            `boot0 ${locale},boot1 ${locale},boot2 ${locale} | page${at} ${locale}`,
          );
        }
      }
    },
    TIMEOUT,
  );

  it(
    "packs the words the entry reads for its route loaders in a few chunks, none of a lazy language",
    async () => {
      const run = await buildApp(manyNamespaces({ routes: true }), {
        name: "routes",
        minify: true,
      });
      const closure = [...startupClosure(run.files, "main.js")];
      const english = closure.filter((file) => wordsChunkRe("en").test(file));
      // the 10 pages' source-language words are downloaded with the entry anyway: a few chunks.
      expect(english.length).toBeGreaterThanOrEqual(1);
      expect(english.length).toBeLessThanOrEqual(4);
      // The pages the entry does not read stay lazy: their words are in no chunk it imports.
      for (const file of english) expect(run.files.get(file)).not.toContain("page20 en");
      expect(
        filesMatching(run, wordsChunkRe("en")).some((file) =>
          (run.files.get(file) ?? "").includes("page20 en"),
        ),
      ).toBe(true);
      // Their other language is lazy: nothing of it comes with the entry.
      expect(closure.filter((file) => wordsChunkRe("de").test(file))).toEqual([]);
      expect(filesMatching(run, wordsChunkRe("en")).length).toBeLessThanOrEqual(6);
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "page9")).resolves.toBe("boot0 de,boot1 de,boot2 de | page9 de");
    },
    TIMEOUT,
  );

  it(
    "keeps a namespace the entry and every page share out of the pages' chunks",
    async () => {
      const run = await buildApp(manyNamespaces({ common: true }), {
        name: "common",
        minify: true,
      });
      const chunks = filesMatching(run, wordsChunkRe("de"));
      const common = chunks.filter((file) => (run.files.get(file) ?? "").includes("common de"));
      expect(common).toHaveLength(1);
      // Loaded with the entry: no page's words may come with it.
      expect(run.files.get(common[0] ?? "")).not.toContain("page0 de");
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "page3")).resolves.toBe("boot0 de,boot1 de,boot2 de | page3 de");
    },
    TIMEOUT,
  );

  it(
    "keeps a group of a few kilobytes in a chunk of its own",
    async () => {
      const run = await buildApp(manyNamespaces({ big: true }), { name: "big", minify: true });
      const big = filesMatching(run, wordsChunkRe("de")).filter((file) =>
        (run.files.get(file) ?? "").includes("page0 de"),
      );
      expect(big).toHaveLength(1);
      expect(run.files.get(big[0] ?? "")).not.toContain("page1 de");
    },
    TIMEOUT,
  );

  it(
    "serves the same app in development, every page loading its words",
    async () => {
      const server = await serveApp("vite", manyNamespaces());
      await server.ssrLoadModule("/src/main.ts");
      const render: unknown = Reflect.get(globalThis, "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "page5")).resolves.toBe("boot0 de,boot1 de,boot2 de | page5 de");
    },
    TIMEOUT,
  );
});
