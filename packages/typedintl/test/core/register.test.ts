import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("../fixtures/register/tsconfig.json", import.meta.url));
const tsc = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

const run = (): string =>
  execFileSync(process.execPath, [tsc, "-p", fixture, "--pretty", "false"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

describe("Register module augmentation", () => {
  // Augmenting `Register` is global, so the fixture is type-checked as its own program. Its
  // `@ts-expect-error` lines (typo keys, unknown locales) fail the run if they stop erroring.
  it("types the unbound hooks, T, getTranslations, errors and tiError from Register", () => {
    expect(run).not.toThrow();
  }, 60_000);
});
