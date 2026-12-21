import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";
import { expect } from "vitest";
import {
  type AppBuild,
  buildApp,
  filesMatching,
  fixtureCopy,
  padNamespaces,
  staticCycles,
  isRender,
  loadVite,
  manyNamespaces,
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

/** The runtime chunks of a build: the registry, and what reads the words files. */
const runtimeFiles = (run: AppBuild): string[] =>
  filesMatching(run, /^assets\/(?:registry|typedintl-descriptor-runtime|words-files)-/u);

/**
 * The descriptors chunk holds names and ids, not the runtime: the runtime is a chunk of its own,
 * which an edit to a namespace's words does not rename (an app does not download it again for a
 * words edit). The descriptors chunk is renamed: it holds each words file's content hash.
 */
export async function expectStableRuntime(): Promise<{ runtime: string[]; descriptors: string[] }> {
  const root = routedApp();
  const before = await buildApp(root, { name: "stable-a", minify: true });
  const file = path.join(root, "src/locales/en/ns4.ts");
  writeFileSync(file, readFileSync(file, "utf8").replace("ns4 en", "ns4 en, edited"));
  const after = await buildApp(root, { name: "stable-b", minify: true });
  const runtime = runtimeFiles(before);
  const [registry] = filesMatching(before, /^assets\/(?:registry|typedintl-descriptor-runtime)-/u);
  const chunk = before.files.get(filesMatching(before, DESCRIPTORS_RE)[0] ?? "") ?? "";
  // The runtime's own code is not in the descriptors chunk, which only imports it.
  expect(chunk).not.toContain("typedintl.namespace");
  expect(chunk.length).toBeLessThan((before.files.get(registry ?? "") ?? "").length);
  expect(runtimeFiles(after)).toEqual(runtime);
  return { runtime, descriptors: filesMatching(after, DESCRIPTORS_RE) };
}

/** A bundle's chunks and the modules each holds (a plugin of the build collects them). */
function collector(): { plugin: Plugin; chunks: Map<string, readonly string[]> } {
  const chunks = new Map<string, readonly string[]>();
  const plugin: Plugin = {
    name: "test:chunk-modules",
    generateBundle(_options, bundle) {
      chunks.clear();
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === "chunk") chunks.set(name, file.moduleIds);
      }
    },
  };
  return { plugin, chunks };
}

/**
 * One build with words that stay code (a words group) and many descriptors (the descriptors
 * group): no module is in two chunks, both groups made their chunks, no words are in the startup,
 * and a second build names every chunk the same.
 */
export async function expectWordsAndDescriptors(): Promise<string[]> {
  const names: string[][] = [];
  // One copy of the app, built twice: its namespace ids carry the copy's name.
  const root = routedApp();
  for (const label of ["first", "second"]) {
    const seen = collector();
    // oxlint-disable-next-line no-await-in-loop -- Sequential on purpose.
    const run = await buildApp(root, {
      name: `groups-${label}`,
      minify: true,
      plugins: [seen.plugin],
    });
    const owners = new Map<string, string>();
    for (const [chunk, ids] of seen.chunks) {
      for (const id of ids) {
        expect(owners.get(id), `${id} is in ${owners.get(id)} and ${chunk}`).toBeUndefined();
        owners.set(id, chunk);
      }
    }
    expect(filesMatching(run, DESCRIPTORS_RE)).toHaveLength(1);
    expect(
      filesMatching(run, /^assets\/typedintl-[a-z-]+-[\da-f]{6}-[\w-]+\.js$/u).length,
    ).toBeGreaterThan(0);
    expect(startupOf(run).files.filter((file) => WORDS_CHUNK_RE.test(file))).toEqual([]);
    names.push([...run.files.keys()].filter((file) => file.endsWith(".js")).toSorted());
  }
  expect(names[1]).toEqual(names[0]);
  return names[0] ?? [];
}

/**
 * What the words of a bundled namespace import: another words file, or a module of the app; or
 * nothing (`plain`: each locale's words are plain data).
 */
export type BundledWords = "words" | "app" | "chain" | "plain";

/** The words of the bundled namespace `s0` of {@link smallApp}. */
function bundledWords(kind: BundledWords, locale: string): string {
  const head = 'import { defineMessages } from "@typedintl/core";';
  const tail = "{ bundled: true }";
  if (kind === "chain") {
    // Imports the catalog of the namespace `s1`; `s2` imports this one (see smallApp).
    return [
      head,
      `import base from "../${locale}/s1";`,
      `export default defineMessages({ ...base, title: "s0 ${locale}" }, ${tail});`,
    ].join("\n");
  }
  if (kind === "app") {
    return [
      head,
      'import { tag } from "../../shared";',
      `export default defineMessages({ title: "s0 ${locale}", tag }, ${tail});`,
    ].join("\n");
  }
  if (locale === "en" || kind === "plain")
    return `${head}\nexport default defineMessages({ title: "s0 ${locale}" }, ${tail});`;
  return [
    head,
    'import base from "../en/s0";',
    `export default defineMessages({ ...base, title: "s0 ${locale}" }, ${tail});`,
  ].join("\n");
}

/**
 * A small app: its entry imports `statics` namespaces itself (their descriptors are in its static
 * imports), and `lazy` pages each read a namespace of their own after an `import()`.
 */
export function smallApp(
  statics: number,
  lazy: number,
  helper = false,
  bundled?: BundledWords,
): string {
  const root = fixtureCopy("vite-ns-app");
  const src = path.join(root, "src");
  mkdirSync(path.join(src, "pages"), { recursive: true });
  const stat = Array.from({ length: statics }, (_, at) => `s${at}`);
  const pages = Array.from({ length: lazy }, (_, at) => `p${at}`);
  // A module of the app that reads the i18n instance when it loads, and that half the catalogs
  // import: it has to run after the instance, so no chunk of typedintl's may hold it.
  if (helper) {
    writeFileSync(
      path.join(src, "helper.ts"),
      [
        'import { i18n } from "./i18n";',
        "export const early = i18n.intl.locale;",
        'export const tag = "tag";',
      ].join("\n"),
    );
  }
  if (bundled === "app") writeFileSync(path.join(src, "shared.ts"), 'export const tag = "tag";\n');
  for (const locale of ["en", "de"]) {
    for (const [at, name] of [...stat, ...pages].entries()) {
      if (bundled !== undefined && name === "s0") {
        writeFileSync(
          path.join(src, "locales", locale, `${name}.ts`),
          bundledWords(bundled, locale),
        );
        continue;
      }
      if (bundled === "chain" && name === "s2") {
        writeFileSync(
          path.join(src, "locales", locale, `${name}.ts`),
          [
            'import { defineMessages } from "@typedintl/core";',
            `import base from "../${locale}/s0";`,
            `export default defineMessages({ ...base, title: "s2 ${locale}" });`,
          ].join("\n"),
        );
        continue;
      }
      const tagged = helper && at % 2 === 0;
      writeFileSync(
        path.join(src, "locales", locale, `${name}.ts`),
        [
          'import { defineMessages } from "@typedintl/core";',
          ...(tagged ? ['import { tag } from "../../helper";'] : []),
          `export default defineMessages({ title: "${name} ${locale}"${tagged ? ", tag" : ""} });`,
        ].join("\n"),
      );
    }
  }
  for (const name of pages) {
    writeFileSync(
      path.join(src, "pages", `${name}.ts`),
      [
        `import ns from "#locales/${name}";`,
        'import { i18n } from "../i18n";',
        "export async function render(): Promise<string> {",
        "  await i18n.intl.loadNamespace(ns);",
        '  return i18n.intl.t.scope(ns)("title");',
        "}",
      ].join("\n"),
    );
  }
  writeFileSync(
    path.join(src, "main.ts"),
    [
      ...(helper ? ['import "./helper";'] : []),
      ...stat.map((name) => `import ${name} from "#locales/${name}";`),
      'import { i18n } from "./i18n";',
      `const pages = { ${pages.map((name) => `${name}: () => import("./pages/${name}")`).join(", ")} };`,
      `const boot = [${stat.join(", ")}];`,
      "async function render(locale: 'en' | 'de'): Promise<string> {",
      "  await i18n.intl.setLocale(locale);",
      "  await Promise.all(boot.map((ns) => i18n.intl.loadNamespace(ns)));",
      "  const own = boot.map((ns) => i18n.intl.t.scope(ns)('title'));",
      "  const lazy = await Promise.all(Object.values(pages).map(async (load) => (await load()).render()));",
      "  return [...own, ...lazy].join(' | ');",
      "}",
      "globalThis.renderPage = render as never;",
    ].join("\n"),
  );
  return root;
}

/** Builds a small app, runs it in Node, and checks every namespace's words in both languages. */
export async function expectSmallApp(
  vite: ViteName,
  statics: number,
  lazy: number,
  output?: Record<string, unknown>,
  helper = false,
  bundled?: BundledWords,
): Promise<{ descriptors: number }> {
  const run = await buildApp(smallApp(statics, lazy, helper, bundled), {
    name: `small-${vite}-${statics}-${lazy}${helper ? "-helper" : ""}${bundled === undefined ? "" : `-bundled-${bundled}`}${output === undefined ? "" : "-output"}`,
    vite,
    minify: true,
    output,
  });
  // The words that import the app's own module cannot be precompiled: the one warning there is.
  expect(run.warnings.filter((warning) => !warning.includes("cannot be precompiled"))).toEqual([]);
  // No script imports a script that imports it back: one of the two would run too early.
  expect(staticCycles(run.files)).toEqual([]);
  const render = await runBuilt(run, "main.js", "renderPage");
  if (typeof render !== "function") throw new TypeError("no renderer");
  for (const locale of ["en", "de"] as const) {
    const other = locale === "en" ? "de" : "en";
    // oxlint-disable-next-line no-await-in-loop -- Each render sets the language of the next.
    const text: unknown = await Reflect.apply(render, undefined, [locale]);
    const expected = [
      ...Array.from({ length: statics }, (_, at) => `s${at} ${locale}`),
      ...Array.from({ length: lazy }, (_, at) => `p${at} ${locale}`),
    ].join(" | ");
    expect(text).toBe(expected);
    expect(text).not.toContain(` ${other}`);
  }
  return { descriptors: filesMatching(run, DESCRIPTORS_RE).length };
}

/** Whether an entry reaches a module through static imports alone. */
function isInitial(
  id: string,
  getModuleInfo: (id: string) => { isEntry: boolean; importers: readonly string[] } | null,
): boolean {
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length > 0) {
    const info = getModuleInfo(queue.pop() ?? "");
    if (info?.isEntry === true) return true;
    for (const importer of info?.importers ?? []) {
      if (!seen.has(importer)) queue.push(importer);
      seen.add(importer);
    }
  }
  return false;
}

/**
 * The `output` of an app that keeps every module its entry reaches statically in one chunk: a
 * Rolldown group of the `$initial` modules (Vite 8), a `manualChunks` that names them (Rollup).
 * Either moves Vite's preload helper, which every `import()` calls, into that chunk.
 */
export const initialChunk = (rolldown: boolean): Record<string, unknown> =>
  rolldown
    ? { codeSplitting: { groups: [{ name: "app", tags: ["$initial"] }] } }
    : {
        manualChunks: (id: string, meta: { getModuleInfo: Parameters<typeof isInitial>[1] }) =>
          isInitial(id, meta.getModuleInfo) ? "app" : undefined,
      };

/**
 * Builds a small app as a browser build is by default (module preload on: each `import()` calls
 * Vite's preload helper), with a bundled namespace whose other locale loads with an `import()`
 * of its own: no chunk statically imports a chunk that imports it back, whatever the app's own
 * chunking, and the app runs in both languages. With `named`, the app has the 100 namespaces from
 * which its entry names words files.
 */
export async function expectPreloadedApp(
  vite: ViteName,
  options: { readonly initial?: boolean; readonly named?: boolean } = {},
): Promise<{ descriptors: number; files: ReadonlyMap<string, string> }> {
  const rolldown = (await loadVite(vite)).version.startsWith("8.");
  const [statics, lazy] = [30, 30];
  const root = smallApp(statics, lazy, false, "plain");
  if (options.named === true) padNamespaces(root);
  const run = await buildApp(root, {
    name: `preloaded-${vite}${options.initial === true ? "-initial" : ""}${options.named === true ? "-named" : ""}`,
    vite,
    minify: true,
    modulePreload: true,
    output: options.initial === true ? initialChunk(rolldown) : undefined,
  });
  expect(run.warnings).toEqual([]);
  expect(staticCycles(run.files)).toEqual([]);
  // What Vite's preload helper asks of a page before an `import()`: no link is there yet, and
  // the ones it adds load nothing here.
  Reflect.set(globalThis, "document", {
    getElementsByTagName: () => [],
    querySelector: () => null,
    createElement: () => ({}),
    head: { appendChild: () => undefined },
  });
  try {
    const render = await runBuilt(run, "main.js", "renderPage");
    if (typeof render !== "function") throw new TypeError("no renderer");
    for (const locale of ["en", "de"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- Each render sets the language of the next.
      const text: unknown = await Reflect.apply(render, undefined, [locale]);
      expect(text).toBe(
        [
          ...Array.from({ length: statics }, (_, at) => `s${at} ${locale}`),
          ...Array.from({ length: lazy }, (_, at) => `p${at} ${locale}`),
        ].join(" | "),
      );
    }
  } finally {
    Reflect.deleteProperty(globalThis, "document");
  }
  return { descriptors: filesMatching(run, DESCRIPTORS_RE).length, files: run.files };
}

/**
 * Builds the app whose entry reads the source-language words of some pages itself (words that
 * stay code, statically imported), with the app's own chunking: by default every module its
 * entry reaches in one chunk. A page is rendered from the build when no script is in a cycle.
 *
 * @returns The scripts that import a script that imports them back (none), and the build.
 */
export async function expectStartupWords(
  vite: ViteName,
  output?: Record<string, unknown>,
  spaced = false,
): Promise<{ cycles: string[]; run: AppBuild }> {
  const rolldown = (await loadVite(vite)).version.startsWith("8.");
  const run = await buildApp(manyNamespaces({ routes: true, spaced }), {
    name: `startup-words-${vite}`,
    vite,
    minify: true,
    output: output ?? initialChunk(rolldown),
  });
  const cycles = staticCycles(run.files);
  // In a cycle with the entry, the words run before the runtime they call: nothing renders.
  if (cycles.length > 0) return { cycles, run };
  // The words that stay code say so, and the bundler says nothing of the definitions' imports.
  expect(run.warnings.filter((warning) => !warning.includes("cannot be precompiled"))).toEqual([]);
  const render = await runBuilt(run, "main.js", "renderPage");
  if (!isRender(render)) throw new TypeError("no renderer");
  await expect(render("de", "page7")).resolves.toBe("boot0 de,boot1 de,boot2 de | page7 de");
  return { cycles, run };
}

/**
 * The same app with its chunking under Rolldown's older `output.advancedChunks`: a group of one
 * of its modules, then one of every module its entry reaches. Both groups make their chunks (the
 * plugin carries the option into the `codeSplitting` it sets), nothing warns, and no chunk
 * imports a chunk that imports it back.
 */
export async function expectAdvancedChunks(vite: ViteName): Promise<string[]> {
  const { cycles, run } = await expectStartupWords(vite, {
    advancedChunks: {
      groups: [
        { name: "own-i18n", test: /[\\/]src[\\/]i18n\.ts$/u },
        { name: "app", tags: ["$initial"] },
      ],
    },
  });
  expect(cycles).toEqual([]);
  // The app's first group: its module is in a chunk of that name.
  expect(filesMatching(run, /^assets\/own-i18n-[\w-]+\.js$/u)).toHaveLength(1);
  // Its second: the entry and what it reaches are one chunk, with the first group's and
  // typedintl's own as the only other scripts the page starts with.
  const startup = startupOf(run).files.filter((file) => file !== "main.js");
  expect(startup.filter((file) => !/^assets\/(?:own-i18n|typedintl)-/u.test(file))).toEqual([]);
  return startup;
}

/**
 * A small app with no chunking of its own, where the words of one lazy page import a module
 * nothing else does (one per language): the module is in the words' chunk, no chunk imports a
 * chunk that imports it back, and the page renders.
 *
 * @returns The scripts that hold the module, one per language.
 */
export async function expectOwnHelper(vite: ViteName): Promise<string[]> {
  const root = smallApp(3, 10);
  for (const locale of ["en", "de"]) {
    const folder = path.join(root, "src/locales", locale);
    writeFileSync(path.join(folder, "p0-extra.ts"), `export const extra = "own ${locale}";\n`);
    writeFileSync(
      path.join(folder, "p0.ts"),
      [
        'import { defineMessages } from "@typedintl/core";',
        'import { extra } from "./p0-extra";',
        `export default defineMessages({ title: "p0 ${locale}", extra });`,
      ].join("\n"),
    );
  }
  const run = await buildApp(root, { name: `own-helper-${vite}`, vite, minify: true });
  expect(staticCycles(run.files)).toEqual([]);
  const render = await runBuilt(run, "main.js", "renderPage");
  if (!isRender(render)) throw new TypeError("no renderer");
  await expect(render("de")).resolves.toContain("p0 de");
  return [...run.files].filter(([, code]) => /own (?:en|de)/u.test(code)).map(([file]) => file);
}

/**
 * A small app whose entry imports `count` modules that import each other: each the next one and
 * three others within 200 of it, pseudo-randomly but fixed. Rolldown asks the plugin for the
 * chunk of every one of them.
 *
 * @returns The scripts of the build, after it ran in both languages.
 */
export async function expectTangledApp(vite: ViteName, count: number): Promise<number> {
  const root = smallApp(3, 5);
  const folder = path.join(root, "src/g");
  mkdirSync(folder, { recursive: true });
  let seed = 7;
  const next = (below: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % below;
  };
  for (let at = 0; at < count; at++) {
    const near = Array.from({ length: 3 }, () =>
      Math.min(count - 1, Math.max(0, at - 200 + next(400))),
    );
    const imports = [...new Set([Math.min(at + 1, count - 1), ...near])].filter((to) => to !== at);
    writeFileSync(
      path.join(folder, `m${at}.ts`),
      [
        ...imports.map((to) => `import { v${to} } from "./m${to}";`),
        `export const v${at} = (): number => ${at};`,
        `export const sum${at} = (): number => [${imports.map((to) => `v${to}`).join(", ")}].length;`,
      ].join("\n"),
    );
  }
  const main = path.join(root, "src/main.ts");
  writeFileSync(
    main,
    `import { sum0 } from "./g/m0";\n${readFileSync(main, "utf8")}\n(globalThis as Record<string, unknown>)["tangle"] = sum0();\n`,
  );
  const run = await buildApp(root, { name: `tangled-${vite}-${count}`, vite });
  expect(staticCycles(run.files)).toEqual([]);
  const render = await runBuilt(run, "main.js", "renderPage");
  if (!isRender(render)) throw new TypeError("no renderer");
  await expect(render("de")).resolves.toContain("p0 de");
  return [...run.files.keys()].filter((file) => file.endsWith(".js")).length;
}

/**
 * The startup-words app with one mistake of its own: its entry also imports another language's
 * words statically. Built with the app's own chunk of the entry's modules, the bundler's warning
 * about that import is still shown, and it is the only one.
 *
 * @returns The warnings, without those of the words that cannot be precompiled.
 */
export async function foreignWordsWarnings(vite: ViteName): Promise<string[]> {
  const rolldown = (await loadVite(vite)).version.startsWith("8.");
  const root = manyNamespaces({ routes: true });
  const main = path.join(root, "src/main.ts");
  writeFileSync(
    main,
    `import * as oops from "./locales/de/page3.ts?typedintl-words";\n${readFileSync(main, "utf8")}\n(globalThis as Record<string, unknown>)["oops"] = oops;\n`,
  );
  const run = await buildApp(root, {
    name: `foreign-words-${vite}`,
    vite,
    minify: true,
    output: initialChunk(rolldown),
  });
  return run.warnings.filter((warning) => !warning.includes("cannot be precompiled"));
}
