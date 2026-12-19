import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isArr, isObj } from "@typedintl/shared";
import { afterAll, describe, expect, it } from "vitest";
import { copyFixture, migrate, read, removeCopies, typeCheck } from "./namespaces-harness.js";

// A component's tests that mock `useTranslations` assert the keys (or the fixture messages) of the
// namespace the component names. `migrate` turns that string into an import and a subtree; the
// tests, which it does not edit, must pass as they are.

afterAll(removeCopies);

const repository = path.join(import.meta.dirname, "../../../..");
const vitest = path.join(repository, "node_modules/vitest/vitest.mjs");
const plugin = pathToFileURL(path.join(import.meta.dirname, "../../dist/vite.js")).href;
const TESTS = ["src/payment-echo.test.ts", "src/payment-fixtures.test.ts"] as const;

/** Runs the app's own tests, as `vitest run` does: each test's name and state. */
async function runTests(root: string): Promise<string[]> {
  // This run's own variables (`VITEST_*`) are not the app's.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST")),
  );
  const args = ["run", "--root", root, "--reporter=json", "--outputFile=report.json"];
  const result = spawnSync(process.execPath, [vitest, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 90_000,
  });
  const file = path.join(root, "report.json");
  if (!existsSync(file)) throw new Error(`vitest wrote no report:\n${result.stderr}`);
  const report: unknown = JSON.parse(await readFile(file, "utf8"));
  // The next run writes its own.
  await rm(file);
  const files = isObj(report) && isArr(report["testResults"]) ? report["testResults"] : [];
  return files
    .flatMap((entry) =>
      isObj(entry) && isArr(entry["assertionResults"]) ? entry["assertionResults"] : [],
    )
    .map((test) => (isObj(test) ? `${String(test["title"])}: ${String(test["status"])}` : ""))
    .toSorted();
}

describe("migrate --to namespaces and tests that mock useTranslations", () => {
  it.each([
    ["with the plugin", `[(await import(${JSON.stringify(plugin)})).typedintl()]`],
    ["without it", "[]"],
  ])(
    "they pass unedited after it, %s",
    async (_name, plugins) => {
      const root = await copyFixture("convert-mocked-tests");
      const config = `export default { plugins: ${plugins}, test: { include: ["src/**/*.test.ts"] } };\n`;
      await writeFile(path.join(root, "vitest.config.mjs"), config);
      const passed = [
        "asks for the payment's messages: passed",
        "shows the payment's messages: passed",
      ];
      const before = await Promise.all(TESTS.map((file) => read(root, file)));
      expect(await runTests(root)).toEqual(passed);

      const run = await migrate(root);
      expect(run.stderr).toBe("");
      expect(await read(root, "src/payment.ts")).toContain('useTranslations(checkout, "payment")');
      expect(await Promise.all(TESTS.map((file) => read(root, file)))).toEqual(before);
      expect(await runTests(root)).toEqual(passed);
      expect(await typeCheck(root)).toBe("");
    },
    180_000,
  );
});
