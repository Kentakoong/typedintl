import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { startVitest } from "vitest/node";
import { coreDist, fixtureCopy, workspaceCopy } from "../helpers/namespace-build.js";

// Vitest runs a project whose config has the plugin (the built `@typedintl/cli/vite`, as an app
// installs it) on Vite's dev server: in the node environment (server transforms) and in jsdom
// (browser transforms), each import of a namespace module must be a handle with a loader per
// locale. The fixtures' own tests (`test/*.spec.ts`) check that; this file runs them
// programmatically and reads their results. vite-ns-react's jsdom run also server-renders a lazy
// page and hydrates it without a mismatch.

const cliDist = path.join(import.meta.dirname, "../../dist/vite.js");
const TIMEOUT = 180_000;

interface Outcome {
  /** `<file> > <test>: <state>` of each test. */
  readonly tests: readonly string[];
  readonly errors: readonly string[];
}

/** Runs Vitest in `root` (its `vitest.config.mjs`) in one environment, and reports each test. */
async function runVitest(root: string, environment: "node" | "jsdom"): Promise<Outcome> {
  const vitest = await startVitest(
    [],
    {
      root,
      config: path.join(root, "vitest.config.mjs"),
      environment,
      watch: false,
      reporters: [{}],
      // The outer run's coverage and pool settings are not the fixture's.
      coverage: { enabled: false },
      pool: "forks",
    },
    {},
    { stdout: process.stdout, stderr: process.stderr },
  );
  try {
    const tests: string[] = [];
    const errors: string[] = [];
    for (const module of vitest.state.getTestModules()) {
      const file = path.relative(root, module.moduleId).replaceAll("\\", "/");
      for (const error of module.errors()) errors.push(`${file}: ${error.message}`);
      for (const test of module.children.allTests()) {
        const result = test.result();
        tests.push(`${file} > ${test.fullName}: ${result.state}`);
        for (const error of result.errors ?? []) errors.push(`${test.fullName}: ${error.message}`);
      }
    }
    return { tests: tests.toSorted(), errors };
  } finally {
    await vitest.close();
    // A failed fixture run sets the exit code for the CLI it is not: this run reports through
    // its assertions.
    process.exitCode = 0;
  }
}

const built = existsSync(coreDist) && existsSync(cliDist);

describe.skipIf(!built)("Vitest with the plugin in its config", () => {
  it(
    "node environment: an app's namespaces are handles; locales switch; a page server-renders",
    async () => {
      const outcome = await runVitest(fixtureCopy("vite-ns-react"), "node");
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual([
        "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates de cart without a mismatch: skipped",
        "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates th account without a mismatch: skipped",
        "test/words.spec.ts > namespaces under Vitest > imports each namespace as a handle with a real id and a loader per locale: passed",
        "test/words.spec.ts > namespaces under Vitest > server-renders a lazy page in its locale and records its namespaces: passed",
        "test/words.spec.ts > namespaces under Vitest > switches locales in one instance, Thai falling back to English where it has no file: passed",
      ]);
    },
    TIMEOUT,
  );

  it(
    "jsdom environment: the same, and the server's HTML hydrates without a mismatch",
    async () => {
      const outcome = await runVitest(fixtureCopy("vite-ns-react"), "jsdom");
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual([
        "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates de cart without a mismatch: passed",
        "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates th account without a mismatch: passed",
        "test/words.spec.ts > namespaces under Vitest > imports each namespace as a handle with a real id and a loader per locale: passed",
        "test/words.spec.ts > namespaces under Vitest > server-renders a lazy page in its locale and records its namespaces: passed",
        "test/words.spec.ts > namespaces under Vitest > switches locales in one instance, Thai falling back to English where it has no file: passed",
      ]);
    },
    TIMEOUT,
  );

  it.each(["node", "jsdom"] as const)(
    "%s environment: a workspace package's namespaces are handles, its words render",
    async (environment) => {
      const outcome = await runVitest(path.join(workspaceCopy(), "apps/web"), environment);
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual([
        "test/signup.spec.ts > workspace namespaces under Vitest > imports the app's and the kit's namespaces as handles with a loader per locale: passed",
        "test/signup.spec.ts > workspace namespaces under Vitest > renders the app's and the kit's words in each locale: passed",
      ]);
    },
    TIMEOUT,
  );
});
