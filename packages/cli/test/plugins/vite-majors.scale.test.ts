import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildFixture,
  buildServer,
  EMPTY,
  expectRealChunks,
  exportsOf,
  fixtureCopy,
  loadVite,
  typedintlDist,
} from "../helpers/split-build.js";

// The plugin's peer range: the hook filters and `this.environment` it uses, on the two older
// Vite majors (installed as `vite6` and `vite7`; the default suite builds with the newest).
// A scale test because Vite 6 and 7 spawn esbuild, which needs memory a loaded test worker of the
// default run does not always have: here each file runs alone, in its own process.
describe.skipIf(!existsSync(typedintlDist))("typedintl() on older Vite majors", () => {
  it.each(["vite6", "vite7"] as const)(
    "works on %s: client chunks, then the server build's map",
    async (vite) => {
      expect((await loadVite(vite)).version.startsWith(vite.slice(4))).toBe(true);
      const root = fixtureCopy();
      const client = await buildFixture(root, { mode: "client", vite });
      const server = await buildServer(root, { vite });
      expect([...client.warnings, ...server.warnings]).toEqual([]);
      const { namespaceChunks: chunks, namespacePreloadLinks } = await exportsOf(server);
      for (const locale of ["de", "en"]) {
        expect(Object.keys(chunks.locales[locale] ?? {})).toEqual(["", "common", "pages.checkout"]);
      }
      expectRealChunks(client, chunks);
      expect(namespacePreloadLinks({ en: ["common"] }).length).toBeGreaterThan(0);
      expect((await exportsOf(client)).namespaceChunks).toEqual(EMPTY);
    },
    60_000,
  );

  it.each(["vite6", "vite7"] as const)(
    "works on %s: the generated per-locale indexes, in the client and the server build",
    async (vite) => {
      const root = fixtureCopy();
      const entry = "virtual-entry";
      const client = await buildFixture(root, { mode: "client", vite, entry });
      const server = await buildServer(root, { vite, entry });
      expect([...client.warnings, ...server.warnings]).toEqual([]);
      const { namespaceChunks: chunks } = await exportsOf(server);
      for (const locale of ["de", "en"]) {
        expect(Object.keys(chunks.locales[locale] ?? {})).toEqual(["", "common", "pages.checkout"]);
      }
      expectRealChunks(client, chunks);
    },
    60_000,
  );
});
