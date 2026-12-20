import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { startVitest } from "vitest/node";
import { coreDist, fixtureCopy, workspaceCopy } from "../helpers/namespace-build.js";

// Vitest runs a project whose config has the plugin (the built `@typedintl/cli/vite`, as an app
// installs it) on Vite's dev server: in the node environment (server transforms) and in jsdom
// (browser transforms), each import of a namespace module must be a handle with a loader per
// locale. The fixtures' own tests (`test/*.spec.ts`) check that; this file runs them
// programmatically and reads their results. vite-ns-react's jsdom run also server-renders a lazy
// page and hydrates it without a mismatch, and renders a screen two `lazy()` layers deep under fake
// timers with no namespace loading during render (each `import()` started its words).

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

/** The test files `vitest related <files>` runs in `root` (in the node environment). */
async function relatedTests(root: string, files: readonly string[]): Promise<string[]> {
  const vitest = await startVitest(
    [],
    {
      root,
      config: path.join(root, "vitest.config.mjs"),
      environment: "node",
      related: files.map((file) => path.join(root, file)),
      watch: false,
      reporters: [{}],
      coverage: { enabled: false },
      pool: "forks",
    },
    {},
    { stdout: process.stdout, stderr: process.stderr },
  );
  try {
    return vitest.state
      .getTestModules()
      .map((module) => path.relative(root, module.moduleId).replaceAll("\\", "/"))
      .toSorted();
  } finally {
    await vitest.close();
    process.exitCode = 0;
  }
}

/**
 * Runs Vitest twice in `root`: cold, then on the module cache the first run left. A warm run
 * transforms nothing, so its module runner resolves each URL again on the server, with no
 * importer: the definition's import of the default locale's words must still be those words.
 */
async function runTwice(root: string, environment: "node" | "jsdom"): Promise<Outcome> {
  const cold = await runVitest(root, environment);
  const warm = await runVitest(root, environment);
  return {
    tests: [...cold.tests, ...warm.tests.map((test) => `warm: ${test}`)],
    errors: [...cold.errors, ...warm.errors.map((error) => `warm: ${error}`)],
  };
}

/** Each of `tests`, then each again from the warm run (see {@link runTwice}). */
const coldAndWarm = (tests: readonly string[]): string[] => [
  ...tests,
  ...tests.map((test) => `warm: ${test}`),
];

const built = existsSync(coreDist) && existsSync(cliDist);

describe.skipIf(!built)("Vitest with the plugin in its config", () => {
  it(
    "node environment: an app's namespaces are handles; locales switch; a page server-renders",
    async () => {
      const outcome = await runTwice(fixtureCopy("vite-ns-react"), "node");
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual(
        coldAndWarm([
          "test/default-after.spec.ts > loads the default locale's words after another locale's: passed",
          "test/default-first.spec.ts > loads the default locale's words when it is the first locale to load: passed",
          "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates de cart without a mismatch: skipped",
          "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates th account without a mismatch: skipped",
          "test/lazy.spec.ts > a lazy screen under Vitest (jsdom) > loads its words with its import(), two layers deep, under fake timers: skipped",
          "test/no-locale.spec.ts > a lazy module's words with no locale set > loads them in the default locale, and settles: skipped",
          "test/testing-helpers.spec.ts > test helpers under Vitest > fails verify() on a read before the namespace loaded, naming it: passed",

          "test/testing-helpers.spec.ts > test helpers under Vitest > reads words, and records nothing, once preloadAll loaded the glob: passed",
          "test/words.spec.ts > namespaces under Vitest > imports each namespace as a handle with a real id and a loader per locale: passed",
          "test/words.spec.ts > namespaces under Vitest > server-renders a lazy page in its locale and records its namespaces: passed",
          "test/words.spec.ts > namespaces under Vitest > switches locales in one instance, Thai falling back to English where it has no file: passed",
        ]),
      );
    },
    TIMEOUT,
  );

  it(
    "jsdom environment: the same, and the server's HTML hydrates without a mismatch",
    async () => {
      const outcome = await runTwice(fixtureCopy("vite-ns-react"), "jsdom");
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual(
        coldAndWarm([
          "test/default-after.spec.ts > loads the default locale's words after another locale's: passed",
          "test/default-first.spec.ts > loads the default locale's words when it is the first locale to load: passed",
          "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates de cart without a mismatch: passed",
          "test/hydrate.spec.ts > hydration under Vitest (jsdom) > hydrates th account without a mismatch: passed",
          "test/lazy.spec.ts > a lazy screen under Vitest (jsdom) > loads its words with its import(), two layers deep, under fake timers: passed",
          "test/no-locale.spec.ts > a lazy module's words with no locale set > loads them in the default locale, and settles: passed",
          "test/testing-helpers.spec.ts > test helpers under Vitest > fails verify() on a read before the namespace loaded, naming it: passed",

          "test/testing-helpers.spec.ts > test helpers under Vitest > reads words, and records nothing, once preloadAll loaded the glob: passed",
          "test/words.spec.ts > namespaces under Vitest > imports each namespace as a handle with a real id and a loader per locale: passed",
          "test/words.spec.ts > namespaces under Vitest > server-renders a lazy page in its locale and records its namespaces: passed",
          "test/words.spec.ts > namespaces under Vitest > switches locales in one instance, Thai falling back to English where it has no file: passed",
        ]),
      );
    },
    TIMEOUT,
  );

  it.each(["node", "jsdom"] as const)(
    "%s environment: a bundled namespace has every language's words, read as a module evaluates",
    async (environment) => {
      const outcome = await runTwice(fixtureCopy("ns-bundled"), environment);
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual(
        coldAndWarm([
          "test/bundled.spec.mjs > reads every language's words of a bundled namespace: passed",
        ]),
      );
    },
    TIMEOUT,
  );

  it.each(["node", "jsdom"] as const)(
    "%s environment: a test reads a route's head and meta with no preload (vite-ns-routes)",
    async (environment) => {
      const outcome = await runTwice(fixtureCopy("vite-ns-routes"), environment);
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual(
        coldAndWarm([
          "test/route-reads.spec.ts > reads a route's head and a route module's meta with no preload, in every locale: passed",
        ]),
      );
    },
    TIMEOUT,
  );

  it.each(["node", "jsdom"] as const)(
    "%s environment: a module Vitest does not transform, mocked afresh in each test, wraps the real module, cold",
    async (environment) => {
      // Cold only: a warm run does not transform the test file again, so nothing is hoisted.
      const outcome = await runVitest(fixtureCopy("vitest-mock-actual"), environment);
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual(
        ["../libs/kit/index.mjs", "../vendor/clock.mjs", "magic-string"].flatMap((specifier) =>
          [1, 2, 3].map(
            (n) =>
              `test/mock-actual.spec.ts > ${specifier}, mocked afresh in each test > test ${n}: importActual in the doMock factory is the real module: passed`,
          ),
        ),
      );
    },
    TIMEOUT,
  );

  it(
    "vitest related: an edit to any locale's file of a namespace runs the tests that use it",
    async () => {
      const root = fixtureCopy("vite-ns-react");
      // The tests that import the cart page (and through it the cart namespace).
      const page = await relatedTests(root, ["src/pages/cart.ts"]);
      expect(page.length).toBeGreaterThan(0);
      // Each locale's words are a dependency of the same tests: the default locale's file (the
      // namespace module), and the others, which only the namespace's loaders import.
      for (const locale of ["en", "de", "th"]) {
        // oxlint-disable-next-line no-await-in-loop -- One Vitest run at a time.
        expect(await relatedTests(root, [`src/locales/${locale}/cart.ts`])).toEqual(page);
      }
      // A file no test imports runs nothing.
      writeFileSync(path.join(root, "src/unused.ts"), "export const unused = 1;\n");
      expect(await relatedTests(root, ["src/unused.ts"])).toEqual([]);
    },
    TIMEOUT,
  );

  it.each(["node", "jsdom"] as const)(
    "%s environment: a workspace package's namespaces are handles, its words render",
    async (environment) => {
      const outcome = await runTwice(path.join(workspaceCopy(), "apps/web"), environment);
      expect(outcome.errors).toEqual([]);
      expect(outcome.tests).toEqual(
        coldAndWarm([
          "test/default-first.spec.ts > renders the default locale's words when it is the first locale to load: passed",
          "test/signup.spec.ts > workspace namespaces under Vitest > imports the app's and the kit's namespaces as handles with a loader per locale: passed",
          "test/signup.spec.ts > workspace namespaces under Vitest > renders the app's and the kit's words in each locale: passed",
        ]),
      );
    },
    TIMEOUT,
  );
});
