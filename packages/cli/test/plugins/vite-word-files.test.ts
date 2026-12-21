import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readWordsWith, wordsFromDirectory } from "@typedintl/core/namespace";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateWords } from "../../src/plugins/vite-word-files.js";
import {
  type AppBuild,
  buildApp,
  closeWatchers,
  coreDist,
  filesMatching,
  filesWith,
  fixtureCopy,
  listsOf,
  padNamespaces,
  groupOf,
  isRender,
  type Render,
  runBuilt,
  takeFetched,
  watchApp,
  wordsFileProblems,
  wordsFileRe,
} from "../helpers/namespace-build.js";

// An app build writes its words into words files: the browser fetches the file of its locale, and
// a server build with `serverWords: "client"` reads the same files, so its code holds no words.

const TIMEOUT = 120_000;

/** A server build's `@typedintl/core/namespace/chunks`, as the fixture's server re-exports it. */
interface ServerModule {
  namespacePreloadLinks(
    namespaces: Record<string, string[]>,
    options: { code: string[]; locale: string },
  ): { href: string }[];
}

const isServerModule = (value: unknown): value is ServerModule =>
  typeof value === "object" &&
  value !== null &&
  "namespacePreloadLinks" in value &&
  typeof value.namespacePreloadLinks === "function";
const READER = Symbol.for("typedintl.wordsReader");
/** Every phrase of the app's namespaces, in both languages. */
const PHRASES = [
  "Eckladen",
  "Zur Kasse gehen",
  "Dein Konto",
  "Corner Shop",
  "Pay {amount, number} now",
  "Your account",
];

afterEach(() => {
  Reflect.deleteProperty(globalThis, READER);
});

async function renderer(run: AppBuild, entry = "main.js"): Promise<Render> {
  const value = await runBuilt(run, entry, "renderPage");
  if (!isRender(value)) throw new TypeError("no renderer");
  return value;
}

interface WordsFile {
  readonly w: Record<string, unknown>;
  readonly u?: unknown[];
  readonly c?: unknown[];
}

const isWordsFile = (value: unknown): value is WordsFile =>
  typeof value === "object" && value !== null && "w" in value && typeof value.w === "object";

/** A words file of a build, parsed. */
function wordsFile(run: AppBuild, file: string): WordsFile {
  const parsed: unknown = JSON.parse(run.files.get(file) ?? "null");
  if (!isWordsFile(parsed)) throw new TypeError(`${file} is no words file`);
  return parsed;
}

describe.skipIf(!existsSync(coreDist))("words files of a client build", () => {
  it(
    "a definition names its files once, with no import() per locale, and a file holds each message once",
    async () => {
      const run = await buildApp(fixtureCopy("vite-ns-app"), { name: "client", minify: true });
      expect(run.warnings).toEqual([]);
      expect(wordsFileProblems(run)).toEqual([]);
      const entry = run.files.get("main.js") ?? "";
      const german = filesWith(run, "Zur Kasse gehen")[0] ?? "";
      expect(german).toMatch(wordsFileRe("de"));
      // The whole definition: the id and the group's name, for every locale.
      expect(entry).toMatch(
        new RegExp(String.raw`\w\(.[^"']*:checkout.,\s*.typedintl-\*-${groupOf(german)}.\)`, "u"),
      );
      expect(entry).not.toMatch(/import\("[^"]*typedintl-/u);
      expect(entry).not.toContain("__typedintl_words_");
      // The precompiled message names its template by its place in the words: written once.
      const file = wordsFile(run, german);
      const [id] = Object.keys(file.w);
      expect(file.w[id ?? ""]).toEqual({
        title: "Zur Kasse gehen",
        payment: { submit: "Jetzt {amount, number} bezahlen" },
      });
      expect(file.c).toEqual([[[["payment", "submit"], expect.anything()], 2, id]]);
      expect(run.files.get(german)?.split("Jetzt {amount, number} bezahlen")).toHaveLength(2);
      const render = await renderer(run);
      takeFetched();
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
      // One request per file, however often its namespaces are asked for (run in Node, which
      // loads the fallback language too): the entry's group and the page's, not the other page's.
      await render("de", "checkout");
      const fetched = takeFetched();
      const account = groupOf(filesWith(run, "Dein Konto")[0] ?? "?");
      expect(fetched.toSorted()).toEqual(
        [...run.files.keys()]
          .filter((name) => name.endsWith(".json") && !name.includes(account))
          .map((name) => path.basename(name))
          .toSorted(),
      );
    },
    TIMEOUT,
  );

  it(
    "a relative base still finds the files: they are fetched from beside the chunk that asks",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const run = await buildApp(root, { name: "relative", base: "./" });
      expect(wordsFileProblems(run)).toEqual([]);
      const render = await renderer(run);
      await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
    },
    TIMEOUT,
  );

  it.each([
    ["a relative base", { base: "./" }, "https://shop.example/app/"],
    // URLs the build decides at run time.
    [
      "renderBuiltUrl { relative: true }",
      { renderBuiltUrl: () => ({ relative: true as const }) },
      "https://shop.example/app/",
    ],
    // A URL the build names: hinted at it, whatever the page's chunks.
    [
      "renderBuiltUrl naming a URL",
      { renderBuiltUrl: (file: string) => `https://cdn.example/${file}` },
      "https://cdn.example/",
    ],
  ])(
    "%s hints the words files, at the URL the page's chunks are at",
    async (_name, options, prefix) => {
      const root = fixtureCopy("vite-ns-app");
      const client = await buildApp(root, { name: "client", ...options });
      const server = await buildApp(root, {
        name: "server",
        ssr: true,
        entry: "src/server.ts",
        plugin: { clientOutDir: path.relative(root, client.outDir) },
      });
      // Hinted, so no word of "no hints" any more.
      expect([...client.warnings, ...server.warnings]).toEqual([]);
      const module: unknown = await import(
        pathToFileURL(path.join(server.outDir, "server.js")).href
      );
      if (!isServerModule(module)) throw new TypeError("no namespacePreloadLinks");
      const links = module.namespacePreloadLinks(
        {},
        { code: ["https://shop.example/app/main.js"], locale: "de" },
      );
      const german = filesMatching(client, wordsFileRe("de")).find(
        (file) => client.files.get(file)?.includes("Eckladen") === true,
      );
      expect(links.map((link) => link.href)).toEqual([`${prefix}${german}`]);
    },
    TIMEOUT,
  );

  it(
    "a locale whose words are more than plain data stays code, beside the files of the others",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const file = path.join(root, "src/locales/de/checkout.ts");
      // A value JSON has no form of: the module cannot be a words file.
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace("payment:", "later: undefined,\n  payment:"),
      );
      const run = await buildApp(root, { name: "mixed" });
      // German is a chunk of code, as before; English is a words file.
      expect(filesWith(run, "Pay {amount, number} now")[0]).toMatch(wordsFileRe("en"));
      const german = filesWith(run, "Zur Kasse gehen");
      expect(german).toHaveLength(1);
      expect(german[0]).toMatch(/\.js$/u);
      const render = await renderer(run);
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
      await expect(render("en", "checkout")).resolves.toBe("Hello Ada | Checkout | Pay 12 now");
    },
    TIMEOUT,
  );
});

describe("a large app: the entry names words files", () => {
  it(
    "build --watch: a page that left the app leaves no list behind",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      padNamespaces(root);
      const file = path.join(root, "src/main.ts");
      const both = readFileSync(file, "utf8");
      const next = await watchApp(root, { name: "watch-lists" });
      try {
        const first = await next();
        expect(listsOf(first)).toHaveLength(2);
        // The entry no longer imports the account page.
        const one = await next(() => {
          writeFileSync(
            file,
            both.replace(/ {2}account: \(\) => import\("\.\/routes\/account"\),\r?\n/u, ""),
          );
        }, file);
        expect(readFileSync(file, "utf8")).not.toContain("routes/account");
        expect(one.warnings).toEqual([]);
        const lists = listsOf(one);
        expect(lists).toHaveLength(1);
        expect(lists[0]).toMatch(/^typedintl-\*-[\da-f]{8}$/u);
        const render = await renderer(one);
        await expect(render("de", "checkout")).resolves.toBe(
          "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
        );
        // Back again: the page's list is one again.
        const again = await next(() => {
          writeFileSync(file, both);
        }, file);
        expect(listsOf(again)).toHaveLength(2);
      } finally {
        await closeWatchers();
      }
    },
    TIMEOUT,
  );

  it(
    "a page that reads namespaces of two files is named by both: the first whole, the other by its hash",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      padNamespaces(root);
      const file = path.join(root, "src/routes/checkout.ts");
      // The checkout page reads the account page's namespace too: another file, which both use.
      writeFileSync(
        file,
        `${readFileSync(file, "utf8")}\nimport account from "#locales/account";\nexport const other = account;\n`,
      );
      const run = await buildApp(root, { name: "two-files" });
      expect(run.warnings).toEqual([]);
      const groups = [
        groupOf(filesWith(run, "Zur Kasse gehen")[0] ?? "?"),
        groupOf(filesWith(run, "Dein Konto")[0] ?? "?"),
      ].toSorted();
      expect(new Set(groups).size).toBe(2);
      const entry = run.files.get("main.js") ?? "";
      const at = /preloadNamespaces\(\[[\w$]+\("(\d+)"\)\]\),[^\n]*checkout-/u.exec(entry)?.[1];
      expect(listsOf(run)[Number(at ?? "-1")]).toBe(
        `typedintl-*-${groups[0] ?? "?"},${groups[1] ?? "?"}`,
      );
      const render = await renderer(run);
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it(
    "a namespace with a locale that stays code is loaded ahead by its definition, beside a page named by its file",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      padNamespaces(root);
      const file = path.join(root, "src/locales/de/checkout.ts");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace("payment:", "later: undefined,\n  payment:"),
      );
      const run = await buildApp(root, { name: "mixed-named" });
      const entry = run.files.get("main.js") ?? "";
      const hoisted = (page: string): string =>
        new RegExp(String.raw`preloadNamespaces\(\[([^\]]*)\]\),[^\n]*${page}-`, "u").exec(
          entry,
        )?.[1] ?? "";
      expect(hoisted("checkout")).toMatch(/^[\w$]+$/u);
      expect(hoisted("account")).toMatch(/^[\w$]+\("\d+"\)$/u);
      const render = await renderer(run);
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );
});

describe("evaluating a words module at build time", () => {
  it("reads plain data, and what the module hands over", async () => {
    const found = await evaluateWords(
      'const words = { title: "Hi", list: ["a", 1, true, null] };\nexport default words;\n' +
        'export const __typedintl_trusted = [words];\nexport const __typedintl_compiled = [[["Hi", [0]], 2]];\n',
    );
    expect(found).toEqual({
      words: { title: "Hi", list: ["a", 1, true, null] },
      trusted: true,
      compiled: [[["Hi", [0]], 2]],
    });
    expect((await evaluateWords('export default { title: "Hi" };'))?.trusted).toBe(false);
  });

  it.each([
    ['import { x } from "./x.js";\nexport default { x };', "an import"],
    ['export { x as default } from "./x.js";', "a re-export"],
    ['export default { load: () => import("./x.js") };', "an import()"],
    ["export default { url: import.meta.url };", "import.meta"],
    ["export default { when: new Date(0) };", "a date"],
    ["export default { format: () => 1 };", "a function"],
    ["export default { missing: undefined };", "undefined"],
    ["export default { count: Number.NaN };", "a number JSON has no form of"],
    ['export default ["a"];', "an array"],
    ["export default {", "code that does not parse"],
    ['throw new Error("no");', "code that throws"],
  ])("leaves %s as code (%s)", async (code) => {
    await expect(evaluateWords(code)).resolves.toBeUndefined();
  });
});

/** The client build of a copy of the app, and a server build of its entry. */
async function builds(options: { readonly clientEntry?: string } = {}): Promise<{
  client: AppBuild;
  server: AppBuild;
  root: string;
}> {
  const root = fixtureCopy("vite-ns-app");
  if (options.clientEntry !== undefined) {
    writeFileSync(path.join(root, "src/client.ts"), options.clientEntry);
  }
  const client = await buildApp(root, {
    name: "client-probe",
    ...(options.clientEntry === undefined ? {} : { entry: "src/client.ts" }),
  });
  const server = await buildApp(root, {
    name: "server",
    ssr: true,
    plugin: { serverWords: "client", clientOutDir: path.relative(root, client.outDir) },
  });
  return { client, server, root };
}

describe.skipIf(!existsSync(coreDist))('a server build with serverWords: "client"', () => {
  it(
    "holds no words: it reads the client's files through the app's reader, once per file",
    async () => {
      const { client, server } = await builds();
      expect(server.warnings).toEqual([]);
      for (const phrase of PHRASES) {
        expect(filesWith(server, phrase)).toEqual([]);
        expect(filesWith(client, phrase)).toHaveLength(1);
      }
      // No module of words either: the server's files are its code.
      expect(filesMatching(server, /typedintl-|locales/u)).toEqual([]);
      const reads: string[] = [];
      const fromDisk = wordsFromDirectory(client.outDir);
      readWordsWith((file) => {
        reads.push(file);
        return fromDisk(file);
      });
      const render = await renderer(server);
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
      await expect(render("en", "account")).resolves.toBe("Hello Ada | Your account | Sign out");
      await Promise.all([
        render("de", "checkout"),
        render("de", "account"),
        render("de", "account"),
      ]);
      // The same files the browser fetches, each read once (a server loads the fallback too).
      expect(reads.every((file) => client.files.has(file))).toBe(true);
      expect(new Set(reads).size).toBe(reads.length);
      expect(reads.toSorted()).toEqual(
        [
          ...filesMatching(client, wordsFileRe("de")),
          ...filesMatching(client, wordsFileRe("en")),
        ].toSorted(),
      );
    },
    TIMEOUT,
  );

  it(
    "says what to do when the server has no reader",
    async () => {
      const { server } = await builds();
      const render = await renderer(server);
      await expect(render("de", "checkout")).rejects.toThrow(/readWordsWith\(/u);
    },
    TIMEOUT,
  );

  it(
    "keeps as code the words of a namespace the client build has no file of",
    async () => {
      // The browser's app has no account page: only the server uses that namespace.
      const { client, server } = await builds({
        clientEntry: [
          'import common from "#locales/common";',
          'import { i18n } from "./i18n";',
          'export const page = () => import("./routes/checkout");',
          "globalThis.clientNamespaces = { common, i18n, page };",
          "",
        ].join("\n"),
      });
      expect(server.warnings).toEqual([]);
      expect(filesWith(client, "Dein Konto")).toEqual([]);
      expect(filesWith(server, "Dein Konto")).toHaveLength(1);
      expect(filesWith(server, "Zur Kasse gehen")).toEqual([]);
      readWordsWith(wordsFromDirectory(client.outDir));
      const render = await renderer(server);
      await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it(
    "without a client build it fails, saying what to do",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      await expect(
        buildApp(root, {
          name: "alone",
          ssr: true,
          plugin: { serverWords: "client", clientOutDir: ".out-none" },
        }),
      ).rejects.toThrow(/serverWords: "client", but there is no client build of .*clientOutDir/su);
    },
    TIMEOUT,
  );

  it(
    "fails when a words file it would read is gone from the client's output, naming it",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const client = await buildApp(root, { name: "client" });
      const [german] = filesMatching(client, wordsFileRe("de"));
      if (german === undefined) throw new Error("no German words file");
      rmSync(path.join(client.outDir, german));
      const failed = buildApp(root, {
        name: "server",
        ssr: true,
        plugin: { serverWords: "client", clientOutDir: path.relative(root, client.outDir) },
      });
      // The file, its locale and namespaces, and why: removed after this run's client build.
      await expect(failed).rejects.toThrow(
        new RegExp(
          String.raw`The client output \.out-client has no file for 1 of the words files[^]*` +
            String.raw`  - ${german.replaceAll(".", String.raw`\.`)} \(de: [^)]+\)[^]*` +
            String.raw`The client build of this run wrote them, and they were gone`,
          "u",
        ),
      );
    },
    TIMEOUT,
  );

  it(
    'without the option a Node server build is as before: its words are code ("auto")',
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const client = await buildApp(root, { name: "client" });
      const server = await buildApp(root, {
        name: "server",
        ssr: true,
        plugin: { clientOutDir: path.relative(root, client.outDir) },
      });
      expect(server.warnings).toEqual([]);
      for (const phrase of PHRASES) expect(filesWith(server, phrase)).toHaveLength(1);
      const render = await renderer(server);
      await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
    },
    TIMEOUT,
  );
});
