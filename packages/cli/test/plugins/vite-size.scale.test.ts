import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { typedintl } from "../../src/plugins/vite.js";
import { fixtures, loadVite, type ViteName } from "../helpers/namespace-build.js";
import { rootFilesOf, writeSizeApp } from "../helpers/size-app.js";

// What the namespace runtime costs a page, against 0.3.1's split runtime (`splitNamespaces` with
// `import.meta.glob`): an app of 20 namespaces in 12 locales, 6 lazy routes that share some, and an
// entry that uses two. Measured on 0.3.1 built from its tag, the same app written for that API
// (`lazyMessages`, `i18n.preload`, plain locale objects), built the way `build` builds this one:
//
// - the entry's static closure, the files a first load needs before anything runs: 1 (the entry);
// - the entry's gzip size: 13429 bytes on Vite 8, 13936 on Vite 6, 13729 on Vite 7; on Vite 8 its
//   namespace loader map is 3190 of them.
//
// The plugin must not add root files (each namespace's handle, or a runtime chunk the words split
// off, was one), nor make the loader tables cost more than 0.3.1's map, nor give a words import
// anything to preload but its own chunk: on Vite 8, a words chunk that groups several namespaces
// hands each over as a namespace object, built by a helper of Rolldown's runtime that lives in a
// chunk of its own unless the build copies it into the words chunk, and every import of that chunk
// then preloads the runtime too, from a table of the URLs in the entry (`__vite__mapDeps`, ~760
// bytes). Words that are plain data are no chunks at all now (words files, fetched as JSON), so
// the entry holds no table of them: `ENTRY_CEILING` keeps the whole about 2.2 KB under 0.3.1's.

const TIMEOUT = 300_000;

/** 0.3.1's numbers (see above). */
const V031 = { rootFiles: 1, tablesGzip: 3190 };
/**
 * The entry's gzip size on each Vite major. Up to 0.4.1 a definition held one `import()` per
 * locale (13577 to 13593 B on Vite 8, 14083 to 14121 on Vite 6, 13828 to 13847 on Vite 7, the
 * definitions 3190 B of it on 0.3.1). Words files: a definition is its id and one file name,
 * and the loader that fetches a file is in the entry once. Measured now: 11175 to 11186 on Vite 8,
 * 11666 on Vite 6, 11446 to 11447 on Vite 7; the same build varies by up to ~25 B, so each ceiling
 * keeps ~30 B over the largest reading. 0.6.0, +~145 B: the runtime contains a throwing
 * `onMissing` (logging each distinct error once) and leaves `then` out of `t.map` items. Measured
 * 11321 to 11324 on Vite 8, 11810 on Vite 6, 11589 on Vite 7. 0.6.0, +~110 B: the default
 * `missing` reads `NODE_ENV` at run time ("" in production), and `t.list()` items fall back along
 * the chain (the development param check leaves nothing). Measured on Linux 11439 on Vite 8, 11942
 * on Vite 6, 11716 on Vite 7. 0.6.0, +~335 B: `ready()` reads `zh-TW, zh` in Traditional Chinese,
 * and writes the `persist` cookie's attributes after checking them at setup as the server does.
 * Measured locally 11773 on Vite 8, 12312 on Vite 6, 12078 on Vite 7. 0.6.0, +~130 B: the store
 * loads a route's reads in the locale the route asks for and hands back a load that has yet to
 * settle, and a set tells its locales to them. Measured locally 11904 on Vite 8, 12445 on Vite 6,
 * 12204 on Vite 7. 0.6.0, +~85 B: `ready()` is told of each switch asked for while it starts
 * (the instance's and the runtime's switch hook), so a user's pick then is stored. Measured on Linux 11959 on Vite 8, 12566 on Vite 6, 12289 on Vite 7.
 * 0.6.0, +~570 B: `t()` keeps what it found per key for the last two locales, shared by the
 * views of a locale, and returns a message with nothing to format as written (5-7x faster), the
 * simple syntax finds a template's placeholders once, and `createIntl` reads `NODE_ENV` once for
 * the param check. Measured locally 12519 on Vite 8, 13143 on Vite 6, 12874 on Vite 7.
 * 0.6.0, +~40 B: `t()` keeps up to twice as many keys per scope (a second generation). Measured
 * locally 12559 on Vite 8, 13179 on Vite 6, 12918 on Vite 7.
 * A bundled namespace of a browser build: the store loads it as it loads any namespace, and what
 * holds its main language, takes a page's words and falls back when a file cannot be fetched
 * comes with the first such namespace (see `BUNDLED_CEILING`). Measured locally 12579 on Vite 8,
 * 13200 on Vite 6, 12928 on Vite 7. +~15 B, the one thing the store does for them: the browser
 * loads a bundled namespace's fallback locales with its locale (the app's `fallbackLocale`),
 * where it leaves any other namespace's to a missing key, which a namespace whose main language
 * is in the code never has. Measured locally 12594 to 12598 on Vite 8, 13217 to 13223 on Vite 6,
 * 12937 to 12946 on Vite 7.
 */
const ENTRY_CEILING: Readonly<Record<ViteName, number>> = {
  vite: 12_610,
  vite6: 13_235,
  vite7: 12_960,
  vite83: 12_610,
};
/**
 * What the same app's first load grows by, gzipped, with one bundled namespace of three short
 * messages in 12 locales that it reads as plain data: its definition and its main language's
 * words, an `import()` per other locale, `bundledWords`, and what loads the other locales, takes
 * a page's words for them, falls back when a file cannot be fetched, and starts their load in
 * each locale the app loads a namespace in. Measured locally 1549 B
 * on Vite 7. On Vite 8, 2336 B: Rolldown then puts what the entry and the lazy routes share in a
 * second file (as it does on any bundled namespace, one that holds every locale too), which
 * brings Vite's preload helper and the exports between the two. +~65 B: a file that failed is
 * reported once to the page's `onLoadError`, ends with no words of its own (its fallbacks'
 * show), and is asked for again with each later load in its locale. Measured locally 1615 to
 * 1629 B on Vite 7, 2399 to 2403 B on Vite 8.
 * +~145 B: a file that failed before a page gave an `onLoadError` waits for one (and leaves
 * the wait once it loads), and every failed file is asked for again as the app loads other
 * namespaces, whatever its locale, no more often than a wait that doubles from a second to a
 * minute. Measured locally 1766 B on Vite 7, 2547 B on Vite 8.
 */
const BUNDLED_CEILING = { vite: 2580, vite7: 1800 } as const;
/** The 20 definitions, gzipped in the entry: 282 to 292 B measured (0.3.1's map: 3190). */
const TABLES_CEILING = 320;
const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/** Writes the app (next to the fixtures, so it resolves the workspace's packages). */
function writeApp(bundled = false): string {
  const root = mkdtempSync(path.join(fixtures, ".vite-size-"));
  created.push(root);
  writeSizeApp(root, bundled);
  return root;
}

interface Measured {
  readonly rootFiles: string[];
  readonly entry: string;
  /** The gzip size of every root file together. */
  readonly rootGzip: number;
}

const builds = new Map<ViteName, Promise<Measured>>();

/** The app built once per Vite major (see `build`). */
function measure(vite: ViteName): Promise<Measured> {
  let found = builds.get(vite);
  if (found === undefined) builds.set(vite, (found = build(vite)));
  return found;
}

/** A production client build of the app: its entry, and the files the entry imports statically. */
async function build(vite: ViteName, bundled = false): Promise<Measured> {
  const root = writeApp(bundled);
  const outDir = path.join(root, ".out-size");
  await (
    await loadVite(vite)
  ).build({
    root,
    configFile: false,
    logLevel: "silent",
    // A production build, as an app's (Vitest sets NODE_ENV=test, which keeps development code).
    mode: "production",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [typedintl()],
    build: { outDir, emptyOutDir: true, manifest: true },
  });
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(outDir, ".vite/manifest.json"), "utf8"),
  );
  const rootFiles = rootFilesOf(manifest);
  const entry = readFileSync(path.join(outDir, rootFiles[0] ?? ""), "utf8");
  const rootGzip = rootFiles
    .map((file) => gzip(readFileSync(path.join(outDir, file), "utf8")))
    .reduce((sum, size) => sum + size, 0);
  return { rootFiles, entry, rootGzip };
}

function gzip(code: string): number {
  return gzipSync(code).length;
}

/**
 * The entry without its namespace definitions (minified `files("<id>:nNN", "typedintl-*-<hash>")`:
 * the id and the name of its group's words files).
 */
const withoutTables = (entry: string): string =>
  entry.replaceAll(
    /[\w$]+\((?:`[^`]*:n\d\d`|"[^"]*:n\d\d"),(?:`typedintl-\*-[\da-f]{8}`|"typedintl-\*-[\da-f]{8}")\)/gu,
    "0",
  );

describe("the namespace runtime's cost to a page (20 namespaces, 12 locales)", () => {
  it.each(["vite", "vite6", "vite7"] as const)(
    "%s: the first load needs the entry alone, as with 0.3.1",
    async (vite) => {
      const { rootFiles } = await measure(vite);
      expect(rootFiles).toHaveLength(V031.rootFiles);
    },
    TIMEOUT,
  );

  it.each(["vite", "vite6", "vite7"] as const)(
    "%s: a words import preloads nothing but its own chunk",
    async (vite) => {
      const { entry } = await measure(vite);
      expect(entry).not.toContain("__vite__mapDeps");
    },
    TIMEOUT,
  );

  it.each(["vite", "vite6", "vite7"] as const)(
    "%s: the entry stays under its ceiling, well below 0.3.1's",
    async (vite) => {
      const { entry } = await measure(vite);
      expect(gzip(entry)).toBeLessThanOrEqual(ENTRY_CEILING[vite]);
    },
    TIMEOUT,
  );

  it.each(["vite", "vite7"] as const)(
    "%s: one bundled namespace costs its own code, and the first load holds its main language alone",
    async (vite) => {
      const [plain, withOne] = await Promise.all([measure(vite), build(vite, true)]);
      // The main language's words are in the entry, another locale's are not.
      expect(withOne.entry).toContain("en broke");
      expect(withOne.entry).not.toContain("de broke");
      const cost = withOne.rootGzip - plain.rootGzip;
      expect(cost).toBeGreaterThan(0);
      expect(cost).toBeLessThanOrEqual(BUNDLED_CEILING[vite]);
    },
    TIMEOUT,
  );

  it(
    "vite: the definitions cost a tenth of 0.3.1's loader map",
    async () => {
      const { entry } = await measure("vite");
      const tables = gzip(entry) - gzip(withoutTables(entry));
      // All 20 definitions were found and removed.
      expect(/:n\d\d[`"]/u.test(withoutTables(entry))).toBe(false);
      expect(tables).toBeGreaterThan(0);
      expect(tables).toBeLessThanOrEqual(TABLES_CEILING);
      expect(TABLES_CEILING).toBeLessThan(V031.tablesGzip / 9);
    },
    TIMEOUT,
  );
});
