import { gzipSync } from "node:zlib";
import { expect } from "vitest";
import {
  type AppBuild,
  buildApp,
  filesMatching,
  isRender,
  loadVite,
  ROUTED_PAGES,
  routedApp,
  runBuilt,
  startupClosure,
  type ViteName,
} from "./namespace-build.js";

/** The one chunk of the namespace descriptors the entry reaches (Rolldown). */
export const DESCRIPTORS_RE = /^assets\/typedintl-descriptors-[\w-]+\.js$/u;
/** A descriptor: a namespace id and the stem of its words files. */
const DESCRIPTOR_RE = /typedintl-\*-[\da-f]{8}/u;
/** A chunk of words that stay code (`typedintl-<locale>-<group>-<hash>.js`). */
const WORDS_CHUNK_RE = /typedintl-[a-zA-Z-]+-[\da-f]{6}-/u;

/** The startup closure of the routed app: its files, the chunk count and the gzip size. */
export function startupOf(run: AppBuild): { files: string[]; gzip: number } {
  const files = [...startupClosure(run.files, "main.js")];
  return { files, gzip: files.reduce((sum, file) => sum + gzipSize(run.files.get(file) ?? ""), 0) };
}

const gzipSize = (code: string): number => gzipSync(code).length;

/**
 * Every page of the routed app renders the words of its language, from the built files. Each page
 * joins the titles of the namespaces it reads, `"<name> <locale>"`, after the layout's.
 */
export async function expectRoutedPages(run: AppBuild): Promise<void> {
  const render = await runBuilt(run, "main.js", "renderPage");
  if (!isRender(render)) throw new TypeError("no renderer");
  await expectPages(render);
}

/** The same check against any renderer (a built bundle, a dev server's module). */
export async function expectPages(
  render: (locale: "en" | "de", page: string) => Promise<string>,
): Promise<void> {
  for (const locale of ["en", "de"] as const) {
    const other = locale === "en" ? "de" : "en";
    for (const page of ROUTED_PAGES) {
      // oxlint-disable-next-line no-await-in-loop -- Each render sets the language of the next.
      const text = await render(locale, page);
      expect(text, `${page} in ${locale}`).toMatch(
        new RegExp(String.raw`^layout ${locale} \| ns\d+ ${locale}( \+ ns\d+ ${locale})*$`, "u"),
      );
      expect(text).not.toContain(` ${other}`);
    }
  }
}

/**
 * Builds the routed app and checks what the descriptors of its namespaces did to the startup:
 * on Rolldown the descriptors the entry reaches share one chunk (and nothing else of the app is a
 * chunk of a few bytes of descriptor), on Rollup they stay with the entry; no lazy words are
 * loaded at startup; every page renders in both languages.
 */
export async function expectRoutedBuild(vite: ViteName): Promise<{ files: number; gzip: number }> {
  const rolldown = (await loadVite(vite)).version.startsWith("8.");
  const run = await buildApp(routedApp(), { name: `routed-${vite}`, vite, minify: true });
  // The words that stay code cannot be precompiled: the one warning there is.
  expect(run.warnings.filter((warning) => !warning.includes("cannot be precompiled"))).toEqual([]);
  const startup = startupOf(run);
  const descriptors = filesMatching(run, DESCRIPTORS_RE);
  const loneDescriptors = startup.files.filter((file) => {
    const code = run.files.get(file) ?? "";
    return code.length < 600 && DESCRIPTOR_RE.test(code) && !DESCRIPTORS_RE.test(file);
  });
  expect(loneDescriptors).toEqual([]);
  if (rolldown) {
    expect(descriptors).toHaveLength(1);
    expect(startup.files).toContain(descriptors[0]);
    // Descriptors only: each of its modules is the namespace's id and the stem of its words.
    const chunk = run.files.get(descriptors[0] ?? "") ?? "";
    expect(chunk.match(new RegExp(DESCRIPTOR_RE, "gu"))?.length ?? 0).toBeGreaterThanOrEqual(2);
  } else {
    expect(descriptors).toEqual([]);
  }
  // No page's words are loaded with the entry.
  expect(startup.files.filter((file) => WORDS_CHUNK_RE.test(file))).toEqual([]);
  await expectRoutedPages(run);
  return { files: startup.files.length, gzip: startup.gzip };
}
