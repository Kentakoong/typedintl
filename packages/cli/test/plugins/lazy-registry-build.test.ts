import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateErrors } from "../../src/codegen/generate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import {
  buildApp,
  coreDist,
  fixtureCopy,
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

describe.skipIf(!existsSync(coreDist))("the registry as a loader, built with Vite", () => {
  it(
    "is not in the entry's static imports, and renders once loaded",
    async () => {
      const root = fixtureCopy("lazy-registry-app");
      const { content } = await generateErrors(
        createMemorySourceProvider({ "registry.json": JSON.stringify(REGISTRY) }),
        { lang: "ts", registry: "registry.json" },
      );
      mkdirSync(path.join(root, "src"), { recursive: true });
      writeFileSync(path.join(root, "src/api-errors.ts"), content);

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
});
