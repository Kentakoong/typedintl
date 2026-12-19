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
// bytes). `ENTRY_CEILING` keeps the whole at or under 0.3.1's, plus the runtime features 0.3.1
// did not pay for: the memo that lets a namespace's `t` find a message with one lookup, and bundled
// namespaces.

const TIMEOUT = 300_000;

/** 0.3.1's numbers (see above). */
const V031 = { rootFiles: 1, tablesGzip: 3190 };
/**
 * The entry's gzip size may reach 0.3.1's on each Vite major plus the scoped-key memo (a namespace's
 * `t` at a whole catalog's speed per call: ~+140 B on Vite 8, ~+120 on Vite 6, ~+145 on Vite 7),
 * and no more. Measured now: 13524 to 13547 on Vite 8, 14021 to 14028 on Vite 6, 13773 to 13788 on
 * Vite 7 (13395, 13902 and 13637 without the memo); the same build varies by up to ~25 B, so each
 * ceiling keeps ~25 B over the largest reading.
 *
 * 0.4.1: plus what every app carries for bundled namespaces (`defineMessages(words, { bundled: true })`),
 * the call that joins their words to an instance and the check that nothing waits for them: +43 B on
 * Vite 8, +53 on Vite 6 and +45 on Vite 7, the same app built with both cores. Measured now: 13577 to
 * 13593, 14083 to 14121 and 13828 to 13847. The rest of their code ships only with an app that has one.
 */
const ENTRY_CEILING: Readonly<Record<ViteName, number>> = {
  vite: 13_429 + 145 + 45,
  vite6: 13_936 + 120 + 80,
  vite7: 13_729 + 85 + 50,
};

const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/** Writes the app (next to the fixtures, so it resolves the workspace's packages). */
function writeApp(): string {
  const root = mkdtempSync(path.join(fixtures, ".vite-size-"));
  created.push(root);
  writeSizeApp(root);
  return root;
}

interface Measured {
  readonly rootFiles: string[];
  readonly entry: string;
}

const builds = new Map<ViteName, Promise<Measured>>();

/** The app built once per Vite major (see `build`). */
function measure(vite: ViteName): Promise<Measured> {
  let found = builds.get(vite);
  if (found === undefined) builds.set(vite, (found = build(vite)));
  return found;
}

/** A production client build of the app: its entry, and the files the entry imports statically. */
async function build(vite: ViteName): Promise<Measured> {
  const root = writeApp();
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
  return { rootFiles, entry };
}

const gzip = (code: string): number => gzipSync(code).length;

/**
 * The entry without its namespace definitions (minified `defineNamespace("<id>:nNN", { ... })`, its
 * loaders wrapped or not).
 */
const withoutTables = (entry: string): string =>
  entry.replaceAll(/[\w$]+\((?:`[^`]*:n\d\d`|"[^"]*:n\d\d"),(?:[\w$]+\()?\{[^{}]*\}\)?\)/gu, "0");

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
    "%s: the entry stays at or under 0.3.1's, plus the scoped-key memo",
    async (vite) => {
      const { entry } = await measure(vite);
      expect(gzip(entry)).toBeLessThanOrEqual(ENTRY_CEILING[vite]);
    },
    TIMEOUT,
  );

  it(
    "vite: the loader tables cost no more than 0.3.1's map",
    async () => {
      const { entry } = await measure("vite");
      const tables = gzip(entry) - gzip(withoutTables(entry));
      // All 20 definitions were found and removed.
      expect(/:n\d\d[`"]/u.test(withoutTables(entry))).toBe(false);
      expect(tables).toBeGreaterThan(0);
      expect(tables).toBeLessThanOrEqual(V031.tablesGzip);
    },
    TIMEOUT,
  );
});
