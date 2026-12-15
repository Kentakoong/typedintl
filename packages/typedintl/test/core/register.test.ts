import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const fixtureOf = (name: string): string =>
  fileURLToPath(new URL(`../fixtures/${name}/tsconfig.json`, import.meta.url));
const tsc = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

const run = (fixture: string) => (): string =>
  execFileSync(process.execPath, [tsc, "-p", fixtureOf(fixture), "--pretty", "false"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

describe("Register module augmentation", () => {
  // Augmenting `Register` is global, so the fixture is type-checked as its own program. Its
  // `@ts-expect-error` lines (typo keys, unknown locales) fail the run if they stop erroring.
  it("types the unbound hooks, T, getTranslations, errors and tiError from Register", () => {
    expect(run("register")).not.toThrow();
  }, 60_000);

  it("takes the syntax alone from Register, for helpers that read params from messages", () => {
    expect(run("register-syntax")).not.toThrow();
  }, 60_000);
});
