import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coreDist, type ViteName } from "../helpers/namespace-build.js";
import { expectRoutedBuild } from "../helpers/routed-app.js";

// The routed app's descriptors on the other majors: Rollup (Vite 6 and 7) keeps them with the entry,
// and Rolldown 1.2 (Vite 8.3, which an app on an older Vite 8 has) gets the one startup chunk of
// the default run's Vite 8. A scale test for the same reason as the words files on Rollup: Vite 6
// and 7 spawn esbuild, which needs memory a loaded test worker does not always have.

const MAJORS: readonly ViteName[] = ["vite6", "vite7", "vite83"];

describe.skipIf(!existsSync(coreDist))("typedintl() descriptors on the other Vite majors", () => {
  it.each(MAJORS)(
    "%s: builds the routed app, and every page renders in both languages",
    async (vite) => {
      const startup = await expectRoutedBuild(vite);
      expect(startup.files).toBeLessThan(12);
    },
    120_000,
  );
});
