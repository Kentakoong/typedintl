import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildApp,
  coreDist,
  fixtureCopy,
  isRender,
  runBuilt,
  takeFetched,
} from "../helpers/namespace-build.js";

// An app imports its namespaces through its package.json `imports` entry (`#locales/checkout`),
// which names no language: the build still gives each namespace a loader per locale.

const TIMEOUT = 120_000;

describe.skipIf(!existsSync(coreDist))("namespaces imported through package imports", () => {
  it(
    "fetches only the active locale's words files in a browser",
    async () => {
      const run = await buildApp(fixtureCopy("vite-ns-app"), { name: "client" });
      expect(run.warnings).toEqual([]);
      const entry = run.files.get("main.js") ?? "";
      expect(entry).toMatch(/"typedintl-\*-[\da-f]{8}"/u);
      expect(entry).not.toContain("Corner Shop");
      // A browser loads a fallback's words only when a page needs them (a server always does).
      Reflect.set(globalThis, "window", globalThis);
      let files: string[];
      try {
        const render = await runBuilt(run, "main.js", "renderPage");
        if (!isRender(render)) throw new TypeError("no renderer");
        takeFetched();
        await expect(render("de", "checkout")).resolves.toBe(
          "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
        );
        files = takeFetched();
      } finally {
        Reflect.deleteProperty(globalThis, "window");
      }
      // The entry's namespace and the route's: one file each, of the page's locale only.
      expect(files).toHaveLength(2);
      expect(files.filter((file) => !/^typedintl-de-[\da-f]{8}\.json$/u.test(file))).toEqual([]);
    },
    TIMEOUT,
  );
});
