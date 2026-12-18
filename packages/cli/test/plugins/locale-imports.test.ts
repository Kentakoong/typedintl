import { appendFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildApp,
  coreDist,
  filesMatching,
  fixtureCopy,
  isRender,
  runBuilt,
  wordsChunkRe,
} from "../helpers/namespace-build.js";

// An app imports its namespaces through its package.json `imports` entry (`#locales/checkout`),
// which names no language: the build still gives each namespace a loader per locale.

const TIMEOUT = 120_000;
const LOADED = "__typedintlLoadedChunks";

describe.skipIf(!existsSync(coreDist))("namespaces imported through package imports", () => {
  it(
    "loads only the active locale's words chunks in a browser",
    async () => {
      const run = await buildApp(fixtureCopy("vite-ns-app"), { name: "client" });
      expect(run.warnings).toEqual([]);
      const entry = run.files.get("main.js") ?? "";
      expect(entry).toContain("defineNamespace(");
      expect(entry).not.toContain("Corner Shop");
      // Mark every words chunk: evaluating one records its file.
      for (const file of filesMatching(run, /typedintl-/u)) {
        appendFileSync(
          path.join(run.outDir, file),
          `\n(globalThis.${LOADED} ??= []).push(${JSON.stringify(file)});\n`,
        );
      }
      // A browser loads a fallback's words only when a page needs them (a server always does).
      Reflect.set(globalThis, "window", globalThis);
      try {
        const render = await runBuilt(run, "main.js", "renderPage");
        if (!isRender(render)) throw new TypeError("no renderer");
        Reflect.deleteProperty(globalThis, LOADED);
        await expect(render("de", "checkout")).resolves.toBe(
          "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
        );
      } finally {
        Reflect.deleteProperty(globalThis, "window");
      }
      const loaded: unknown = Reflect.get(globalThis, LOADED);
      expect(Array.isArray(loaded) && loaded.length > 0).toBe(true);
      const files = Array.isArray(loaded) ? loaded.map(String) : [];
      expect(files.filter((file) => wordsChunkRe("en").test(file))).toEqual([]);
      expect(files.every((file) => wordsChunkRe("de").test(file))).toBe(true);
    },
    TIMEOUT,
  );
});
