import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("../fixtures/nodenext/tsconfig.json", import.meta.url));
const built = existsSync(fileURLToPath(new URL("../../dist/core/index.d.ts", import.meta.url)));
const tsc = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

const check = (module: string, moduleResolution: string) => (): string =>
  execFileSync(
    process.execPath,
    [tsc, "-p", fixture, "--module", module, "--moduleResolution", moduleResolution],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );

// The fixture imports `@typedintl/core` by name, so it resolves through package.json `exports` to the
// built declarations, like an installed consumer. Its `@ts-expect-error` lines (missing or
// mistyped ICU / i18next params) fail the run if a resolution mode stops applying the syntax's
// param types. Needs `pnpm build` first (`pnpm verify` and CI build before testing).
describe.skipIf(!built)("syntax param types under each module resolution", () => {
  it.each([
    ["node16", "node16"],
    ["nodenext", "nodenext"],
    ["esnext", "bundler"],
  ])(
    "types ICU and i18next params with --module %s --moduleResolution %s",
    (module, resolution) => {
      expect(check(module, resolution)).not.toThrow();
    },
    60_000,
  );
});
