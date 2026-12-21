import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateErrors } from "../../src/codegen/generate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import {
  buildApp,
  coreDist,
  closeServers,
  fixtureCopy,
  serveApp,
  runBuilt,
  staticImportsOf,
  type AppBuild,
} from "../helpers/namespace-build.js";

// An app that gives the error client its registry as `() => import("./api-errors")` keeps the
// registry module out of the entry's static imports, and still renders errors once it is loaded.
// `registry.ts` of the app is what `typedintl gen errors --lang ts` writes.

const TIMEOUT = 180_000;
/** A code only the registry module names (the entry names `billing.card_declined_marker`). */
const MARKER = "filler.code_217";

/** A registry of many codes, so the chunk the lazy form moves is easy to tell apart. */
const REGISTRY = {
  name: "lazy-api",
  version: "1.0.0",
  domains: ["billing", "filler"],
  codes: {
    "billing.card_declined_marker": {
      status: 402,
      surface: "toast",
      params: { brand: { type: "string" } },
    },
    ...Object.fromEntries(
      Array.from({ length: 300 }, (_, index) => [
        `filler.code_${index}`,
        { status: 400 + (index % 90), title: `Filler ${index}`, since: "1.0.0" },
      ]),
    ),
  },
};

/** The files `entry` imports statically, itself included, through the chunks it names. */
function staticClosure(run: AppBuild, entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = run.files.get(file) ?? "";
    for (const specifier of staticImportsOf(code)) {
      if (!specifier.startsWith(".")) continue;
      visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)));
    }
  };
  visit(entry);
  return [...seen].filter((file) => run.files.has(file));
}

/** The files of `entry`'s static imports that hold the registry. */
const holding = (run: AppBuild, entry: string): string[] =>
  staticClosure(run, entry).filter((file) => run.files.get(file)?.includes(MARKER) === true);

afterEach(closeServers, TIMEOUT);

/** A catalog checked from the registry's type: it never imports the registry's value. */
const TYPED_CATALOG = `import { errorMessages } from "@typedintl/core/errors";
import type { apiErrors } from "./api-errors.ts";

// Checked from the registry's type alone: this module never imports the registry's value.
export const errors = errorMessages<typeof apiErrors, "icu", true>({ part: true })({
  billing: { card_declined_marker: { message: "Card {brand} was declined." } },
});
`;

/** The value form: the call keeps `apiErrors`, so the registry is imported with the catalog. */
const VALUE_CATALOG = `import { errorMessages } from "@typedintl/core/errors";
import { apiErrors } from "./api-errors.ts";

// The value form: the call keeps \`apiErrors\`, so the registry is imported with the catalog.
export const errors = errorMessages(apiErrors, "icu", { part: true })({
  billing: { card_declined_marker: { message: "Card {brand} was declined." } },
});
`;

/** The fixture app with the registry module `typedintl gen errors --lang ts` writes. */
async function appWithRegistry(): Promise<string> {
  const root = fixtureCopy("lazy-registry-app");
  const { content } = await generateErrors(
    createMemorySourceProvider({ "registry.json": JSON.stringify(REGISTRY) }),
    { lang: "ts", registry: "registry.json" },
  );
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "src/api-errors.ts"), content);
  // Written here, not kept in the fixture: they import the generated module, which does not exist
  // until a test generates it (the repository's type check would not find it).
  writeFileSync(path.join(root, "src/catalog.ts"), TYPED_CATALOG);
  writeFileSync(path.join(root, "src/catalog-value.ts"), VALUE_CATALOG);
  return root;
}

const SHOWN = { message: "Card Visa was declined.", surface: "toast" };

describe.skipIf(!existsSync(coreDist))("the registry as a loader in every mode", () => {
  it(
    "under the Vite dev server (SSR transforms): loads on demand, then renders",
    async () => {
      const root = await appWithRegistry();
      const server = await serveApp("vite", root);
      const loaded: Record<string, unknown> = await server.ssrLoadModule("/src/main.js");
      expect(loaded).toBeDefined();
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The fixture's own object.
      const app = Reflect.get(globalThis, "lazyApp") as {
        ready(): boolean;
        show(): Promise<unknown>;
      };
      expect(app.ready()).toBe(false);
      expect(await app.show()).toMatchObject(SHOWN);
      expect(app.ready()).toBe(true);
      Reflect.deleteProperty(globalThis, "lazyApp");
    },
    TIMEOUT,
  );

  it(
    "in plain Node.js (type stripping, no bundler): loads on demand, then renders",
    async () => {
      const root = await appWithRegistry();
      const script = path.join(root, "run.mjs");
      writeFileSync(
        script,
        [
          'await import("./src/main.js");',
          "const app = globalThis.lazyApp;",
          "const before = app.ready();",
          "const shown = await app.show();",
          "console.log(JSON.stringify({ before, shown, after: app.ready() }));",
        ].join("\n"),
      );
      const run = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
      expect(run.stderr).not.toContain("Error");
      expect(JSON.parse(run.stdout)).toMatchObject({ before: false, shown: SHOWN, after: true });
    },
    TIMEOUT,
  );
});

describe.skipIf(!existsSync(coreDist))("the registry as a loader, built with Vite", () => {
  it(
    "is not in the entry's static imports, and renders once loaded",
    async () => {
      const root = await appWithRegistry();
      const lazy = await buildApp(root, { name: "lazy", entry: "src/main.js" });
      const eager = await buildApp(root, { name: "eager", entry: "src/eager.js" });

      // The control: the same registry given as a value is part of the entry's imports.
      expect(holding(eager, "eager.js")).not.toEqual([]);
      // The loader keeps it in a chunk of its own, behind a dynamic import.
      expect(holding(lazy, "main.js")).toEqual([]);
      const chunks = [...lazy.files].filter(([, code]) => code.includes(MARKER));
      expect(chunks.map(([file]) => file)).toHaveLength(1);
      expect(lazy.files.get("main.js")).toMatch(/import\(["'`]\.\/assets\/api-errors-/u);

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The fixture's own object.
      const app = (await runBuilt(lazy, "main.js", "lazyApp")) as {
        ready(): boolean;
        early(): string;
        show(): Promise<{ message: string; surface: string }>;
      };
      expect(app.ready()).toBe(false);
      // A synchronous call before the registry arrives gives the generic copy and starts the load.
      expect(app.early()).toBe("Something went wrong.");
      expect(await app.show()).toMatchObject({
        message: "Card Visa was declined.",
        surface: "toast",
      });
      expect(app.ready()).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "stays out of the entry when the catalog is checked from the registry's type",
    async () => {
      const root = await appWithRegistry();
      const typed = await buildApp(root, { name: "typed", entry: "src/main-catalog.js" });
      const valued = await buildApp(root, { name: "valued", entry: "src/main-catalog-value.js" });

      // The type-only catalog adds no import of the registry: only the loader's chunk holds it.
      expect(holding(typed, "main-catalog.js")).toEqual([]);
      expect([...typed.files].filter(([, code]) => code.includes(MARKER))).toHaveLength(1);
      // The control: the value form keeps the registry in the entry's static imports.
      expect(holding(valued, "main-catalog-value.js")).not.toEqual([]);

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The fixture's own object.
      const app = (await runBuilt(typed, "main-catalog.js", "catalogApp")) as {
        ready(): boolean;
        show(): Promise<unknown>;
      };
      expect(app.ready()).toBe(false);
      expect(await app.show()).toMatchObject(SHOWN);
    },
    TIMEOUT,
  );
});
