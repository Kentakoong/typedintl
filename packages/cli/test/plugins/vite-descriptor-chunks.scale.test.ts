import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coreDist, type ViteName } from "../helpers/namespace-build.js";
import {
  expectAdvancedChunks,
  expectOwnHelper,
  expectPreloadedApp,
  expectRoutedBuild,
  expectSmallApp,
  expectStartupWords,
  expectTangledApp,
  foreignWordsWarnings,
  initialChunk,
} from "../helpers/routed-app.js";

// The routed app's descriptors on the other majors: Rollup (Vite 6 and 7) keeps them with the entry,
// and Rolldown 1.2 (Vite 8.3, which an app on an older Vite 8 has) gets the one startup chunk of
// the default run's Vite 8. A scale test for the same reason as the words files on Rollup: Vite 6
// and 7 spawn esbuild, which needs memory a loaded test worker does not always have.

const MAJORS: readonly ViteName[] = ["vite6", "vite7", "vite83"];

describe.skipIf(!existsSync(coreDist))("typedintl() descriptors on the other Vite majors", () => {
  it.each(MAJORS)(
    "%s: builds the routed app, and every page renders in both languages",
    async (vite) => {
      const startup = await expectRoutedBuild(vite);
      expect(startup.files).toBeLessThan(12);
    },
    120_000,
  );

  // An entry that imports its namespaces itself (no chunk to share the runtime with), and one
  // with lazy pages: both run in Node, in both languages, with any number of namespaces.
  it.each(
    MAJORS.flatMap((vite) => [
      [vite, 2, 0] as const,
      [vite, 60, 0] as const,
      [vite, 3, 60] as const,
    ]),
  )(
    "%s: a small app with %i entry namespaces and %i lazy pages runs",
    async (vite, statics, lazy) => {
      const { descriptors } = await expectSmallApp(vite, statics, lazy);
      expect(descriptors).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  // Catalogs that import a module reading the i18n instance when it loads: no chunk of ours may hold it.
  it.each(MAJORS.flatMap((vite) => [[vite, 24, 0] as const, [vite, 3, 60] as const]))(
    "%s: an app with a module the catalogs import (%i entry namespaces, %i lazy pages) runs",
    async (vite, statics, lazy) => {
      const { descriptors } = await expectSmallApp(vite, statics, lazy, undefined, true);
      expect(descriptors).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  // A bundled namespace whose words import another words file or a module of the app.
  it.each(
    (["words", "app"] as const).flatMap((kind) => [
      ["vite83", 25, kind] as const,
      ["vite83", 60, kind] as const,
    ]),
  )(
    "%s: a bundled namespace in an app with %i entry namespaces runs, its words importing %s",
    async (vite, statics, kind) => {
      const { descriptors } = await expectSmallApp(vite, statics, 0, undefined, false, kind);
      expect(descriptors).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  // A browser build with module preload on (Vite's default), a bundled namespace, and an app
  // that keeps every module its entry reaches in one chunk (a `manualChunks` function on Rollup,
  // a group of the `$initial` modules on Rolldown), which takes Vite's preload helper along.
  it.each(MAJORS.flatMap((vite) => [[vite, false] as const, [vite, true] as const]))(
    "%s: an app that chunks its entry's modules together builds without an import cycle, and runs (100 namespaces more: %s)",
    async (vite, named) => {
      const { descriptors } = await expectPreloadedApp(vite, { initial: true, named });
      expect(descriptors).toBe(vite === "vite83" ? 1 : 0);
    },
    120_000,
  );

  // The chain of catalogs with and without an app's own chunk of every module its entry reaches
  // (a `manualChunks` function on Rollup, a group of the `$initial` modules on Rolldown), in a
  // small and in a larger app: no chunk imports a chunk that imports it back.
  it.each(
    MAJORS.flatMap((vite) =>
      [false, true].flatMap((initial) => [
        [vite, 3, 0, initial] as const,
        [vite, 30, 30, initial] as const,
      ]),
    ),
  )(
    "%s: catalogs that import each other in a chain (%i entry namespaces, %i lazy pages, the app's own chunk of the entry's modules: %s) build without an import cycle, and run",
    async (vite, statics, lazy, initial) => {
      const output = initial ? initialChunk(vite === "vite83") : undefined;
      const built = await expectSmallApp(vite, statics, lazy, output, false, "chain");
      expect(built.descriptors).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  it.each(MAJORS)(
    "%s: words the entry imports go with an app's own chunk of the entry's modules: no import cycle",
    async (vite) => {
      expect((await expectStartupWords(vite)).cycles).toEqual([]);
    },
    120_000,
  );

  // On Rollup such a module is in the chunk of what the words import (`typedintl-runtime`); on
  // Rolldown, in the words' own.
  it.each(MAJORS)(
    "%s: a module only one namespace's words import is in their chunk, with no import cycle",
    async (vite) => {
      const holders = await expectOwnHelper(vite);
      // One chunk per language's words, or the one chunk of what the words import.
      expect(holders).toHaveLength(vite === "vite83" ? 2 : 1);
      const chunk = vite === "vite83" ? /^assets\/typedintl-(?:en|de)-/u : /^assets\/typedintl-/u;
      for (const file of holders) expect(file).toMatch(chunk);
    },
    120_000,
  );

  it("vite83: carries an app's advancedChunks groups into the build: they make their chunks, with no import cycle", async () => {
    expect((await expectAdvancedChunks("vite83")).length).toBeGreaterThan(0);
  }, 120_000);

  // The bundlers print the app's path in the warning: a space in it changes nothing.
  it.each(MAJORS)(
    "%s: says nothing of typedintl's own imports for an app in a folder whose name has a space",
    async (vite) => {
      const { cycles } = await expectStartupWords(vite, undefined, true);
      expect(cycles).toEqual([]);
    },
    120_000,
  );

  // The app's own mistake stays visible: only the warning about typedintl's own imports is dropped.
  it.each(MAJORS)(
    "%s: keeps the bundler's warning when the app's entry imports another language's words statically",
    async (vite) => {
      const warnings = await foreignWordsWarnings(vite);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/de\/page3\.ts\?typedintl-words is dynamically imported by/u);
      expect(warnings[0]).toMatch(/statically imported by .*src\/main\.ts/u);
    },
    120_000,
  );

  // Thousands of modules that import each other: the plugin reads no module's importers by
  // recursion, so the depth of an app's import chains does not matter.
  it.each(["vite", "vite83"] as const)(
    "%s: an app with 6,000 modules that import each other in long chains builds, and runs",
    async (vite) => {
      expect(await expectTangledApp(vite, 6000)).toBeGreaterThan(0);
    },
    300_000,
  );

  // Three catalogs in a chain: a bundled namespace's words import another namespace's catalog,
  // and a third catalog imports the bundled one.
  it.each(["vite6", "vite7"] as const)(
    "%s: a bundled namespace in a chain of catalog imports runs in both languages",
    async (vite) => {
      expect((await expectSmallApp(vite, 3, 0, undefined, false, "chain")).descriptors).toBe(0);
    },
    120_000,
  );
});
