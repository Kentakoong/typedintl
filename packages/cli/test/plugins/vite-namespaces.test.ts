import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build, createLogger, createServer, normalizePath, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isClientBuild, isNamespaceChunks } from "../../src/plugins/namespace-chunks.js";
import { namespaceId } from "../../src/plugins/namespace-index.js";
import { clientBuildFile } from "../../src/plugins/vite-chunks.js";
import { typedintl } from "../../src/plugins/vite.js";
import {
  type AppBuild,
  buildApp,
  coreDist,
  filesMatching,
  filesWith,
  fixtureCopy,
  listsOf,
  padNamespaces,
  takeFetched,
  fixtures,
  isRender,
  type Render,
  runBuilt,
  groupOf,
  wordsFileProblems,
  wordsFileRe,
  workspaceCopy,
} from "../helpers/namespace-build.js";

// Real builds of apps whose namespaces are their catalog modules: an import of a default-locale
// module that default-exports `defineMessages(...)` becomes a handle that loads each locale's
// words on demand, grouped into one words file per locale for the pages that use them.

const app = path.join(fixtures, "vite-ns-app");
const wholeApp = path.join(fixtures, "vite-whole-app");
const workspace = path.join(fixtures, "vite-ns-workspace");
/** The repository: the workspace root of the fixtures without a workspace of their own. */
const repository = path.join(fixtures, "../../../..");
const idOf = (root: string, namespace: string): string =>
  namespaceId({ root, workspaceRoot: repository }, namespace);
const ids = {
  checkout: idOf(app, "checkout"),
  account: idOf(app, "account"),
  common: idOf(app, "common"),
};

/** Each German phrase of the app, by namespace. */
const GERMAN = {
  common: "Eckladen",
  checkout: "Zur Kasse gehen",
  account: "Dein Konto",
};
const TIMEOUT = 120_000;

/** The single file of a build that holds `text`. */
function onlyFileWith(run: AppBuild, text: string): string {
  const found = filesWith(run, text);
  expect(found).toHaveLength(1);
  return found[0] ?? "";
}

/** The built renderer an app put on `globalThis[name]`. */
async function renderer(run: AppBuild, entry: string, name: string): Promise<Render> {
  const value = await runBuilt(run, entry, name);
  if (!isRender(value)) throw new TypeError(`${entry} put no renderer on globalThis.${name}`);
  return value;
}

/** The chunk map a client build handed over (in Vite's cache folder). */
function chunkMapOf(run: AppBuild): unknown {
  const file = clientBuildFile(run.cacheDir, run.outDir);
  const built: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isClientBuild(built)) throw new TypeError("not a client build's hand-over");
  return built.chunks;
}

describe.skipIf(!existsSync(coreDist))("typedintl() namespaces (vite.build)", () => {
  let client: AppBuild;

  beforeAll(async () => {
    client = await buildApp(app, { name: "client" });
  }, TIMEOUT);

  it("resolves a catalog import to a namespace whose words load per locale", async () => {
    expect(client.warnings).toEqual([]);
    const entry = client.files.get("main.js") ?? "";
    for (const words of Object.values(GERMAN)) expect(entry).not.toContain(words);
    // The default locale's words load like any other locale's: not in the entry either.
    expect(entry).not.toContain("Your account");
    // Each namespace's words of a locale are in one file: a words file of that locale.
    for (const words of Object.values(GERMAN)) {
      expect(onlyFileWith(client, words)).toMatch(wordsFileRe("de"));
    }
    expect(onlyFileWith(client, "Your account")).toMatch(wordsFileRe("en"));
    // The definition names its group's files once, for every locale.
    const group = groupOf(onlyFileWith(client, GERMAN.checkout));
    expect(entry).toContain(`(${JSON.stringify(ids.checkout)}, "typedintl-*-${group}")`);

    const render = await renderer(client, "main.js", "renderPage");
    await expect(render("de", "checkout")).resolves.toBe(
      "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
    );
    await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
    await expect(render("en", "account")).resolves.toBe("Hello Ada | Your account | Sign out");
  });

  it("hoists a route's namespaces beside its import(), so its words load with its chunk", () => {
    const entry = client.files.get("main.js") ?? "";
    for (const route of ["checkout", "account"]) {
      const call = new RegExp(
        String.raw`preloadNamespaces\(\[(\w+)\]\),[^\n]*?import\("\./assets/${route}-[\w-]+\.js"\)`,
        "u",
      );
      const handle = call.exec(entry)?.[1];
      expect(handle).toBeDefined();
      // The preloaded handle is the route's namespace definition.
      expect(entry).toMatch(
        new RegExp(
          String.raw`${handle ?? "?"} = /\*[^*]*\*/ \w+\(${JSON.stringify(idOf(app, route))}, "typedintl-`,
          "u",
        ),
      );
    }
    // Only the build hoists, and a build defines no hot updates.
    expect(filesWith(client, "hot.accept")).toEqual([]);
  });

  it("writes the words as files, and no words as code", () => {
    expect(wordsFileProblems(client)).toEqual([]);
    // Fetched when a page asks, never imported: the entry names no words file to load up front.
    expect(client.files.get("main.js")).not.toMatch(/import[^\n]*typedintl-[\w*-]+-[\da-f]{8}/u);
  });

  it("groups words per locale by the entry points that use them", () => {
    const de = filesMatching(client, wordsFileRe("de"));
    const en = filesMatching(client, wordsFileRe("en"));
    // The entry's namespace, and one per route: three groups in each locale.
    expect(de).toHaveLength(3);
    expect(en).toHaveLength(3);
    expect(new Set(de.map((file) => groupOf(file))).size).toBe(3);
    // The same pages make the same group in every locale: one name for all of its files.
    expect(groupOf(onlyFileWith(client, "Zur Kasse gehen"))).toBe(
      groupOf(onlyFileWith(client, "Pay {amount, number} now")),
    );
    expect(de.map((file) => groupOf(file))).toEqual(en.map((file) => groupOf(file)));
  });

  it(
    "keeps the words grouped beside an app's own manualChunks function",
    async () => {
      const run = await buildApp(app, {
        name: "manual",
        output: {
          manualChunks: (id: string) => (id.endsWith("/src/util.ts") ? "shared-util" : undefined),
        },
      });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /^assets\/shared-util-[\w-]+\.js$/u)).toHaveLength(1);
      expect(filesMatching(run, wordsFileRe("de"))).toHaveLength(3);
      expect(filesMatching(run, wordsFileRe("en"))).toHaveLength(3);
    },
    TIMEOUT,
  );

  it(
    "writes the words two routes share into one file per locale, and each script's source map",
    async () => {
      // Both routes use both route namespaces: one words file per locale holds the two.
      const root = fixtureCopy("vite-ns-app");
      for (const [page, other] of [
        ["account", "checkout"],
        ["checkout", "account"],
      ] as const) {
        const file = path.join(root, `src/routes/${page}.ts`);
        writeFileSync(
          file,
          `import other from "#locales/${other}";\n${readFileSync(file, "utf8")}\nexport { other };\n`,
        );
      }
      const run = await buildApp(root, { name: "es2015", target: "es2015", sourcemap: true });
      // The formatters' BigInt literals stay as they are (the core itself needs ES2020).
      expect(run.warnings.filter((warning) => !warning.includes("Big integer literals"))).toEqual(
        [],
      );
      const grouped = filesMatching(run, wordsFileRe("de")).filter((file) =>
        (run.files.get(file) ?? "").includes(GERMAN.account),
      );
      expect(grouped).toHaveLength(1);
      expect(run.files.get(grouped[0] ?? "")).toContain(GERMAN.checkout);
      expect(wordsFileProblems(run)).toEqual([]);
      // Each script names its own source map, once, and the map is there: the definitions were
      // given their files' names after the chunks rendered, and the maps moved with the code.
      const scripts = [...run.files].filter(([file]) => file.endsWith(".js"));
      const maps = scripts.map(([file, code]) => [
        file,
        code.match(/sourceMappingURL=\S+/gu),
        existsSync(path.join(run.outDir, `${file}.map`)),
      ]);
      expect(maps).toEqual(
        scripts.map(([file]) => [file, [`sourceMappingURL=${path.basename(file)}.map`], true]),
      );
      const render = await renderer(run, "main.js", "renderPage");
      await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
    },
    TIMEOUT,
  );

  it(
    "writes words alone when another language imports its namespace as a value",
    async () => {
      // `typedintl check` reports the value import (`language-file-form`); a build that has it,
      // with imports kept as written, still hands over the words alone.
      const root = fixtureCopy("vite-ns-app");
      writeFileSync(
        path.join(root, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }),
      );
      const file = path.join(root, "src/locales/de/checkout.ts");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace("import type checkout", "import checkout"),
      );
      const run = await buildApp(root, { name: "value-import" });
      expect(run.warnings).toEqual([]);
      expect(wordsFileProblems(run)).toEqual([]);
      const german = onlyFileWith(run, GERMAN.checkout);
      expect(german).toMatch(wordsFileRe("de"));
      expect(run.files.get(german)).not.toContain("Pay {amount, number} now");
      const render = await renderer(run, "main.js", "renderPage");
      await expect(render("de", "checkout")).resolves.toContain(GERMAN.checkout);
    },
    TIMEOUT,
  );

  it(
    "builds a library (entry signatures kept strictly) with its words as code, not grouped",
    async () => {
      const run = await buildApp(app, { name: "lib", lib: true });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /typedintl-/u)).toEqual([]);
      // Still a namespace: its words are a chunk of their own, not the entry's.
      expect(run.files.get("main.js")).not.toContain(GERMAN.checkout);
      expect(onlyFileWith(run, GERMAN.checkout)).not.toBe("main.js");
    },
    TIMEOUT,
  );
});

/** Each `import()` of a page in a built file, with the namespaces hoisted beside it. */
function hoistedIn(run: AppBuild, file: string): string[] {
  const code = run.files.get(file) ?? "";
  const calls = code.matchAll(
    /(?:preloadNamespaces\(\[([^\]]*)\]\),\s*(?:__vitePreload\(\(\)\s*=>\s*)?)?import\("[^"]*\/(account|checkout)-[\w-]+\.js"\)/gu,
  );
  return [...calls].map(([, handles, page]) => `${page ?? "?"} <- ${handles ?? ""}`);
}

/** Every hoisted `import()` of a build, by the page whose chunk holds it. */
function hoistedPages(run: AppBuild): Record<string, string[]> {
  const pages: Record<string, string[]> = {};
  for (const file of [...run.files.keys()].toSorted()) {
    const page = file === "main.js" ? "main" : /^assets\/(\w+)-[\w-]+\.js$/u.exec(file)?.[1];
    if (page === "account" || page === "checkout" || page === "main") {
      pages[page] = hoistedIn(run, file);
    }
  }
  return pages;
}

describe.skipIf(!existsSync(coreDist))(
  "typedintl() hoisting across lazy routes (vite.build)",
  () => {
    it(
      "hoists every route's namespaces, also between routes that import each other lazily",
      async () => {
        // Two pages that link to each other lazily: each one's hoist walks into the other while
        // the other's own walk is running.
        const root = fixtureCopy("vite-ns-app");
        for (const [page, other] of [
          ["account", "checkout"],
          ["checkout", "account"],
        ] as const) {
          const file = path.join(root, `src/routes/${page}.ts`);
          writeFileSync(
            file,
            `${readFileSync(file, "utf8")}\nexport const next = (): Promise<unknown> => import("./${other}");\n`,
          );
        }
        const first = await buildApp(root, { name: "lazy-1" });
        const second = await buildApp(root, { name: "lazy-2" });
        expect(first.warnings).toEqual([]);
        const pages = hoistedPages(first);
        // Each `import()` of a page preloads that page's namespace (and only the entry's own
        // namespace is not hoisted: it is not behind an `import()`).
        expect(Object.keys(pages).toSorted()).toEqual(["account", "checkout", "main"]);
        for (const calls of Object.values(pages)) {
          for (const call of calls) expect(call).toMatch(/^(\w+) <- \w*\1\w*$/u);
        }
        expect(pages["main"]).toHaveLength(2);
        expect(pages["account"]).toHaveLength(1);
        expect(pages["checkout"]).toHaveLength(1);
        // The same graph hoists the same way, whichever walk runs first.
        expect(hoistedPages(second)).toEqual(pages);
        const render = await renderer(first, "main.js", "renderPage");
        await expect(render("de", "account")).resolves.toBe("Hallo Ada | Dein Konto | Abmelden");
      },
      TIMEOUT,
    );
  },
);

describe.skipIf(!existsSync(coreDist))("typedintl() namespace chunk map (vite.build)", () => {
  let client: AppBuild;
  let server: AppBuild;

  beforeAll(async () => {
    client = await buildApp(app, { name: "map-client" });
    server = await buildApp(app, {
      name: "map-server",
      ssr: true,
      entry: "src/server.ts",
      plugin: { clientOutDir: path.relative(app, client.outDir) },
    });
  }, TIMEOUT);

  it("hands over each namespace's files, and each code chunk's namespaces", () => {
    const map = chunkMapOf(client);
    // Beside no served file: the client's output folder holds no map.
    expect(existsSync(path.join(client.outDir, ".vite"))).toBe(false);
    expect([...client.files.keys()].filter((file) => !file.startsWith("assets/"))).toEqual([
      "main.js",
    ]);
    if (!isNamespaceChunks(map)) throw new TypeError("not a chunk map");
    for (const file of map.files) expect(existsSync(path.join(client.outDir, file))).toBe(true);
    for (const locale of ["de", "en"]) {
      expect(Object.keys(map.locales[locale] ?? {}).toSorted()).toEqual(
        [ids.account, ids.checkout, ids.common].toSorted(),
      );
    }
    const checkoutChunk = filesMatching(client, /^assets\/checkout-[\w-]+\.js$/u)[0] ?? "";
    const accountChunk = filesMatching(client, /^assets\/account-[\w-]+\.js$/u)[0] ?? "";
    // The entry lists the namespace only it uses (what the app's root renders), each route chunk
    // its own.
    expect(map.code).toEqual({
      "main.js": [ids.common],
      [accountChunk]: [ids.account],
      [checkoutChunk]: [ids.checkout],
    });
    const checkoutWords = map.locales["de"]?.[ids.checkout]?.map((index) => map.files[index]);
    expect(checkoutWords).toEqual([onlyFileWith(client, GERMAN.checkout)]);
  });

  it("gives the server the links of a route's words on a cold call", async () => {
    expect(server.warnings).toEqual([]);
    const built: unknown = await import(pathToFileURL(path.join(server.outDir, "server.js")).href);
    const links: unknown =
      typeof built === "object" && built !== null
        ? Reflect.get(built, "namespacePreloadLinks")
        : undefined;
    if (typeof links !== "function") throw new TypeError("no namespacePreloadLinks");
    const checkoutChunk = filesMatching(client, /^assets\/checkout-[\w-]+\.js$/u)[0] ?? "";
    // Nothing recorded yet: the route chunk the page preloads names its namespaces.
    const cold: unknown = Reflect.apply(links, undefined, [
      {},
      { code: [`/${checkoutChunk}`], locale: "de" },
    ]);
    const words = onlyFileWith(client, GERMAN.checkout);
    expect(cold).toEqual([
      { rel: "preload", as: "fetch", crossOrigin: "anonymous", href: `/${words}` },
    ]);
    // A recorded namespace gives the same link, once.
    const recorded: unknown = Reflect.apply(links, undefined, [
      { de: [ids.checkout] },
      { code: [checkoutChunk], locale: "de" },
    ]);
    expect(recorded).toEqual(cold);
    // The entry (the root route's chunk, which a page preloads first) hints the words the app's
    // root renders, before anything rendered.
    const root: unknown = Reflect.apply(links, undefined, [
      {},
      { code: ["/main.js", `/${checkoutChunk}`], locale: "de" },
    ]);
    expect(root).toEqual([
      {
        rel: "preload",
        as: "fetch",
        crossOrigin: "anonymous",
        href: `/${onlyFileWith(client, GERMAN.common)}`,
      },
      { rel: "preload", as: "fetch", crossOrigin: "anonymous", href: `/${words}` },
    ]);
    // The browser's copy of the module is the empty stub: the client bundle has no map.
    expect(filesWith(client, '"code":')).toEqual([]);
  });
});

describe.skipIf(!existsSync(coreDist))(
  "typedintl() chunk map of an entry that uses a page's namespace",
  () => {
    it(
      "lists the page's namespace for the page's chunk, not for the entry",
      async () => {
        // The entry reads the checkout's title too (as a route's `head()` in the entry does): the
        // checkout chunk still names its namespace, and the entry, used by every page, does not.
        const root = fixtureCopy("vite-ns-app");
        const main = path.join(root, "src/main.ts");
        writeFileSync(
          main,
          `${readFileSync(main, "utf8")}\nimport checkout from "#locales/checkout";\nexport const title = (): string => i18n.intl.t.scope(checkout)("title");\nglobalThis.pageNamespaces.checkout = checkout;\n`,
        );
        const run = await buildApp(root, { name: "entry-page" });
        expect(run.warnings).toEqual([]);
        const map = chunkMapOf(run);
        if (!isNamespaceChunks(map)) throw new TypeError("not a chunk map");
        const checkoutChunk = filesMatching(run, /^assets\/checkout-[\w-]+\.js$/u)[0] ?? "";
        const accountChunk = filesMatching(run, /^assets\/account-[\w-]+\.js$/u)[0] ?? "";
        expect(map.code).toEqual({
          "main.js": [idOf(root, "common")],
          [accountChunk]: [idOf(root, "account")],
          [checkoutChunk]: [idOf(root, "checkout")],
        });
      },
      TIMEOUT,
    );

    it(
      "lists it for the page's chunk when the entry holds the module both import it from",
      async () => {
        // As TanStack Start splits a route file: the entry keeps the file itself, the page's chunk
        // is the same file under a query. Both resolve their import of the namespace to one
        // module, which the bundler puts in the entry: the page's chunk imports it from there.
        const root = fixtureCopy("vite-ns-app");
        const main = path.join(root, "src/main.ts");
        writeFileSync(
          main,
          readFileSync(main, "utf8").replace(
            'checkout: () => import("./routes/checkout"),',
            'checkout: () => import("./routes/checkout.ts?page"),',
          ) +
            '\nimport { render as checkoutHead } from "./routes/checkout";\nglobalThis.pageNamespaces.head = checkoutHead;\n',
        );
        const run = await buildApp(root, { name: "entry-shared" });
        expect(run.warnings).toEqual([]);
        const map = chunkMapOf(run);
        if (!isNamespaceChunks(map)) throw new TypeError("not a chunk map");
        const checkoutChunk = filesMatching(run, /^assets\/checkout-[\w-]+\.js$/u)[0] ?? "";
        expect(run.files.get(checkoutChunk)).toContain('from "../main.js"');
        expect(map.code?.[checkoutChunk]).toEqual([idOf(root, "checkout")]);
        expect(map.code?.["main.js"]).toEqual([idOf(root, "common")]);
      },
      TIMEOUT,
    );
  },
);

describe.skipIf(!existsSync(coreDist))("typedintl() whole-catalog apps (vite.build)", () => {
  it(
    "leaves catalog imports of an app with a whole catalog as they are",
    async () => {
      const run = await buildApp(wholeApp, { name: "client" });
      expect(run.warnings).toEqual([]);
      expect(filesMatching(run, /typedintl-/u)).toEqual([]);
      expect(filesWith(run, "defineNamespace(")).toEqual([]);
      // The default locale is bundled with the entry; the other locale is its own chunk.
      expect(run.files.get("main.js")).toContain("Your cart is empty");
      expect(run.files.get("main.js")).not.toContain("Dein Warenkorb ist leer");
      expect(chunkMapOf(run)).toEqual({ base: "/", files: [], locales: {} });
      const render = await renderer(run, "main.js", "renderWhole");
      await expect(render("de")).resolves.toBe("Willkommen zurück, Ada | Dein Warenkorb ist leer");
      await expect(render("en")).resolves.toBe("Welcome back, Ada | Your cart is empty");
    },
    TIMEOUT,
  );
});

describe.skipIf(!existsSync(coreDist))("typedintl() workspace namespaces (vite.build)", () => {
  it(
    "makes a sibling package's catalog a namespace named by its package path",
    async () => {
      // The app depends on the kit (a workspace link): it imports the kit's namespaces through
      // the kit's `exports`, and the kit's own code through its `imports`.
      const link = path.join(workspace, "apps/web/node_modules/@fixture/kit");
      mkdirSync(path.dirname(link), { recursive: true });
      if (!existsSync(link)) symlinkSync(path.join(workspace, "packages/kit"), link, "junction");
      const run = await buildApp(path.join(workspace, "apps/web"), { name: "web" }, workspace);
      expect(run.warnings).toEqual([]);
      const map = chunkMapOf(run);
      if (!isNamespaceChunks(map)) throw new TypeError("not a chunk map");
      expect(Object.keys(map.locales["de"] ?? {}).toSorted()).toEqual([
        "apps/web:home",
        "packages/kit:forms",
      ]);
      // The package's words are grouped like the app's: one file per locale, not the entry.
      const kitWords = onlyFileWith(run, "E-Mail-Adresse");
      expect(kitWords).toMatch(wordsFileRe("de"));
      const render = await renderer(run, "main.js", "renderSignup");
      await expect(render("de")).resolves.toBe(
        "Registrieren | E-Mail-Adresse | Gib deine E-Mail-Adresse ein",
      );
      await expect(render("en")).resolves.toBe("Sign up | Email address | Enter your email");
    },
    TIMEOUT,
  );
});

describe("the hoisted importer's shape", () => {
  // Documented in the README (Hoisting): tools that read the output may rely on it. A plugin after
  // ours sees the importer's code exactly as the hoisting left it.
  it(
    "is a preload of the namespaces' definitions, then the import() itself, in a build",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const seen = new Map<string, string>();
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [
          typedintl(),
          {
            name: "observer",
            enforce: "post",
            transform(code, id) {
              seen.set(id, code);
            },
          },
        ],
        build: {
          write: false,
          minify: false,
          rolldownOptions: { input: path.join(root, "src/main.ts") },
        },
      });
      const main = seen.get(normalizePath(path.join(root, "src/main.ts"))) ?? "";
      const define = (namespace: string): string =>
        JSON.stringify(
          `\0typedintl-def:${normalizePath(path.join(root, `src/locales/en/${namespace}.ts`))}`,
        );
      expect(main.split("\n").slice(0, 3)).toEqual([
        'import { preloadNamespaces as __typedintl_preload } from "@typedintl/core/namespace";',
        `import __typedintl_ns0 from ${define("checkout")};`,
        `import __typedintl_ns1 from ${define("account")};`,
      ]);
      expect(main).toContain(
        'checkout: () => (__typedintl_preload([__typedintl_ns0]), import("./routes/checkout")),',
      );
      expect(main).toContain(
        'account: () => (__typedintl_preload([__typedintl_ns1]), import("./routes/account"))',
      );
    },
    TIMEOUT,
  );
});

describe("loaderFunctions in a build", () => {
  it(
    "makes an import() in a listed loader call resolve with its words, and leaves the others",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const file = path.join(root, "src/main.ts");
      writeFileSync(
        file,
        readFileSync(file, "utf8")
          .replace(
            'checkout: () => import("./routes/checkout"),',
            'checkout: defer(() => import("./routes/checkout")),',
          )
          .replace(
            "const routes = {",
            "const defer = <T>(load: () => Promise<T>): (() => Promise<T>) => load;\nconst routes = {",
          ),
      );
      const seen = new Map<string, string>();
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [
          typedintl({ loaderFunctions: ["defer"] }),
          {
            name: "observer",
            enforce: "post",
            transform(code, id) {
              seen.set(id, code);
            },
          },
        ],
        build: {
          write: false,
          minify: false,
          rolldownOptions: { input: path.join(root, "src/main.ts") },
        },
      });
      const main = seen.get(normalizePath(file)) ?? "";
      expect(main).toContain(
        'import { preloadNamespaces as __typedintl_preload, loadWithWords as __typedintl_loadWithWords } from "@typedintl/core/namespace";',
      );
      expect(main).toContain(
        'checkout: defer(() => __typedintl_loadWithWords(() => (__typedintl_preload([__typedintl_ns0]), import("./routes/checkout")))),',
      );
      expect(main).toContain(
        'account: () => (__typedintl_preload([__typedintl_ns1]), import("./routes/account"))',
      );
    },
    TIMEOUT,
  );

  it(
    "warns of a listed call with no import() in its arguments, at its line in the source",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const file = path.join(root, "src/main.ts");
      writeFileSync(
        file,
        [
          "/** Stripped from the code the hoist reads: the lines there differ. */",
          "interface Shown {",
          "  readonly page: string;",
          "}",
          "const defer = <T>(load: () => Promise<T>): (() => Promise<T>) => load;",
          'const load = (): Promise<Shown> => Promise.resolve({ page: "" });',
          "export const later = defer(load);",
          readFileSync(file, "utf8"),
        ].join("\n"),
      );
      const warnings: string[] = [];
      const logger = createLogger("warn");
      await build({
        root,
        configFile: false,
        logLevel: "warn",
        customLogger: {
          ...logger,
          warn: (message) => {
            warnings.push(message);
          },
        },
        plugins: [typedintl({ loaderFunctions: ["defer"] })],
        build: {
          write: false,
          minify: false,
          rolldownOptions: { input: path.join(root, "src/main.ts") },
        },
      });
      const ours = warnings.filter((message) => message.includes("no import("));
      expect(ours).toHaveLength(1);
      expect(ours[0]).toContain(
        `${path.join("src", "main.ts")}:7: defer() has no import("...") in its arguments`,
      );
    },
    TIMEOUT,
  );
});

describe("typedintl() namespaces (dev server)", () => {
  let root: string;
  let server: ViteDevServer;
  const defineId = (namespace: string): string =>
    `\0typedintl-def:${normalizePath(path.join(root, `src/locales/en/${namespace}.ts`))}`;

  beforeAll(async () => {
    root = fixtureCopy("vite-ns-app");
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [typedintl()],
    });
  }, TIMEOUT);

  afterAll(async () => {
    await server.close();
  });

  it("serves the namespace definition as a module that accepts its own updates", async () => {
    const route = await server.transformRequest("/src/routes/checkout.ts");
    const use = normalizePath(path.join(root, "src/locales/en/checkout.ts"));
    expect(route?.code).toContain(`/@id/__x00__typedintl-ns:${use}`);
    const handle = await server.transformRequest(`\0typedintl-ns:${use}`);
    expect(handle?.code).toContain(`/@id/__x00__${defineId("checkout").slice(1)}`);
    const definition = await server.transformRequest(defineId("checkout"));
    expect(definition?.code).toContain(`defineNamespace(${JSON.stringify(idOf(root, "checkout"))}`);
    expect(definition?.code).toContain("import.meta.hot.accept()");
  });

  it("hoists each import() in the client, as a build does, and not in SSR", async () => {
    // The same importer shape as a build (see the README): the route's namespaces start loading
    // with the route's code, so the page does not wait for its code to run first.
    const main = (await server.transformRequest("/src/main.ts"))?.code ?? "";
    expect(main).toMatch(
      /\(__typedintl_preload\(\[__typedintl_ns0\]\), import\("\/src\/routes\/checkout\.ts"\)\)/u,
    );
    expect(main).toMatch(
      /\(__typedintl_preload\(\[__typedintl_ns1\]\), import\("\/src\/routes\/account\.ts"\)\)/u,
    );
    expect(main).toContain(
      `import __typedintl_ns0 from "/@id/__x00__${defineId("checkout").slice(1)}"`,
    );
    expect(main).toContain(
      `import __typedintl_ns1 from "/@id/__x00__${defineId("account").slice(1)}"`,
    );
    expect(main).toMatch(/import \{ preloadNamespaces as __typedintl_preload \} from "[^"]+"/u);
    // The server awaits each route: nothing to hoist there.
    const ssr = await server.environments.ssr.transformRequest("/src/main.ts");
    expect(ssr?.code).not.toContain("__typedintl_preload");
  });

  it("hoists the namespace a route starts using, after the edit (no restart)", async () => {
    const before = (await server.transformRequest("/src/main.ts"))?.code ?? "";
    expect(before).not.toContain(defineId("common").slice(1));
    const file = normalizePath(path.join(root, "src/routes/account.ts"));
    const original = readFileSync(file, "utf8");
    // What the dev server does on a change (Vite's watcher): the plugins hear of it, and the
    // file's modules are invalidated.
    const changed = async (): Promise<void> => {
      const { client } = server.environments;
      await client.pluginContainer.watchChange(file, { event: "update" });
      client.moduleGraph.onFileChange(file);
    };
    writeFileSync(file, `import "#locales/common";\n${original}`);
    try {
      await changed();
      const after = (await server.transformRequest("/src/main.ts"))?.code ?? "";
      expect(after).toMatch(
        /\(__typedintl_preload\(\[__typedintl_ns1, __typedintl_ns2\]\), import\("\/src\/routes\/account\.ts"\)\)/u,
      );
      expect(after).toContain(defineId("common").slice(1));
    } finally {
      writeFileSync(file, original);
      await changed();
    }
  });

  it("defines the namespaces again and reloads the page when a catalog file is added", async () => {
    await server.transformRequest(defineId("checkout"));
    const module = server.moduleGraph.getModuleById(defineId("checkout"));
    expect(module?.transformResult).not.toBeNull();
    const reloaded = new Promise<unknown>((resolve) => {
      vi.spyOn(server.ws, "send").mockImplementation((payload: unknown) => {
        resolve(payload);
      });
    });
    const added = path.join(root, "src/locales/de/orders.ts");
    writeFileSync(added, 'export default { title: "Bestellungen" };\n');
    try {
      server.watcher.emit("add", added);
      await expect(reloaded).resolves.toEqual({ type: "full-reload" });
      expect(module?.transformResult).toBeNull();
    } finally {
      rmSync(added, { force: true });
    }
  });
});

describe("a large app: the entry names words files", () => {
  // The fixture lists 3 namespaces of its own. What counts is the namespaces the config's
  // catalogs list (one per catalog module, whatever imports it and however many locales it has):
  // the plugin decides while it transforms, before the build knows which of them are imported.
  it.each([
    [99, false],
    [100, true],
    [101, true],
  ] as const)(
    "an app that lists %i namespaces: its entry names words files, %s",
    async (listed, named) => {
      const root = fixtureCopy("vite-ns-app");
      expect(readdirSync(path.join(root, "src/locales/en"))).toHaveLength(3);
      padNamespaces(root, listed - 3);
      // More files, not more namespaces: a translation of one that is listed already.
      writeFileSync(
        path.join(root, "src/locales/de/pad0.ts"),
        'export default { pad: "Polster" };\n',
      );
      const run = await buildApp(root, { name: `gate-${listed}` });
      expect(run.warnings).toEqual([]);
      const entry = run.files.get("main.js") ?? "";
      // The lists' chunk, and a group in the entry's hoisted code; or neither, and handles.
      expect(listsOf(run).length > 0).toBe(named);
      expect(/preloadNamespaces\(\[[\w$]+\("\d+"\)\]\)/u.test(entry)).toBe(named);
      expect(/preloadNamespaces\(\[[\w$]+\]\)/u.test(entry)).toBe(!named);
      expect(entry.includes(JSON.stringify(idOf(root, "checkout")))).toBe(!named);
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it.each([
    ["depends on", true],
    ["only shares the workspace with", false],
  ] as const)(
    "an app that %s a package of 100 namespaces: its entry names words files, %s",
    async (_how, depends) => {
      const top = workspaceCopy();
      const web = path.join(top, "apps/web");
      for (let at = 0; at < 100; at++) {
        writeFileSync(
          path.join(top, `packages/kit/locales/en/pad${at}.ts`),
          'import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages({ pad: "Pad" });\n',
        );
      }
      // What the app can import is what its package.json depends on, not what is beside it.
      const manifest = path.join(web, "package.json");
      writeFileSync(
        manifest,
        readFileSync(manifest, "utf8").replace(
          '"private": true,',
          `"private": true,\n  "${depends ? "dependencies" : "unrelated"}": { "@fixture/kit": "workspace:*" },`,
        ),
      );
      expect(readFileSync(manifest, "utf8")).toContain("workspace:*");
      writeFileSync(
        path.join(web, "src/lazy.ts"),
        'import forms from "@fixture/kit/locales/forms";\n\nexport const page = forms;\n',
      );
      const main = path.join(web, "src/main.ts");
      writeFileSync(
        main,
        `${readFileSync(main, "utf8")}\nReflect.set(globalThis, "lazyPage", () => import("./lazy"));\n`,
      );
      const run = await buildApp(web, { name: `kit-${depends ? "dep" : "beside"}` }, top);
      expect(run.warnings).toEqual([]);
      expect(listsOf(run).length > 0).toBe(depends);
    },
    TIMEOUT,
  );

  it(
    "a large app's entry names the words file of each lazy page, whose namespace stays in its chunk",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      padNamespaces(root);
      const run = await buildApp(root, { name: "named" });
      expect(run.warnings).toEqual([]);
      const entry = run.files.get("main.js") ?? "";
      for (const route of ["checkout", "account"] as const) {
        // The list's place, in the entry; the list itself, in the lists' chunk.
        const call = new RegExp(
          String.raw`preloadNamespaces\(\[[\w$]+\("(\d+)"\)\]\),[^\n]*?import\("\./assets/${route}-[\w-]+\.js"\)`,
          "u",
        );
        expect(listsOf(run)[Number(call.exec(entry)?.[1] ?? "-1")]).toBe(
          `typedintl-*-${groupOf(filesWith(run, GERMAN[route])[0] ?? "?")}`,
        );
        expect(entry).not.toContain(JSON.stringify(idOf(root, route)));
        const page = [...run.files].find(([name]) => name.startsWith(`assets/${route}-`))?.[1];
        expect(page).toContain(`(${JSON.stringify(idOf(root, route))}, "typedintl-*-`);
      }
      const render = await runBuilt(run, "main.js", "renderPage");
      if (!isRender(render)) throw new TypeError("no renderer");
      await expect(render("de", "checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it(
    "a browser reads a lazy page's words right after its import(), from the words file the entry names",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      padNamespaces(root);
      const main = path.join(root, "src/main.ts");
      writeFileSync(
        main,
        [
          'import { i18n } from "./i18n";',
          "const defer = <T>(load: () => Promise<T>): (() => Promise<T>) => load;",
          'const checkout = defer(() => import("./routes/checkout"));',
          'Reflect.set(globalThis, "openPage", async (locale: "en" | "de") => {',
          "  await i18n.intl.setLocale(locale);",
          "  // Read synchronously: the page's words loaded with its chunk.",
          "  return (await checkout()).title();",
          "});",
          "",
        ].join("\n"),
      );
      const page = path.join(root, "src/routes/checkout.ts");
      writeFileSync(
        page,
        `${readFileSync(page, "utf8")}\nexport const title = (): string => i18n.intl.t.scope(checkout)("title");\n`,
      );
      const run = await buildApp(root, { name: "browser", plugin: { loaderFunctions: ["defer"] } });
      expect(run.warnings).toEqual([]);
      const entry = run.files.get("main.js") ?? "";
      expect(entry).not.toContain(JSON.stringify(idOf(root, "checkout")));
      const warn = vi.spyOn(console, "warn");
      vi.stubGlobal("window", {});
      try {
        const open = await runBuilt(run, "main.js", "openPage");
        if (!isRender(open)) throw new TypeError("no openPage");
        takeFetched();
        await expect(open("de")).resolves.toBe("Zur Kasse gehen");
        // One request in the page's locale: the page's words file. (An instance an earlier test
        // left alive reads the file of its own locale.)
        const group = groupOf(filesWith(run, "Zur Kasse gehen")[0] ?? "?");
        expect(takeFetched().filter((file) => file.startsWith("typedintl-de-"))).toEqual([
          `typedintl-de-${group}.json`,
        ]);
        expect(warn).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
        warn.mockRestore();
      }
    },
    TIMEOUT,
  );
});
