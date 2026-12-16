import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TSC = fileURLToPath(new URL("../../../../node_modules/typescript/bin/tsc", import.meta.url));
const PROJECT = fileURLToPath(new URL("../fixtures/tsconfig.large-registry.json", import.meta.url));
/**
 * Budget for the whole program (typedintl sources plus the 900-code registry and catalog). Measured
 * 1.31M (TS 7.0) with leaves-up catalog paths; 1.93M before.
 */
const MAX_INSTANTIATIONS = 1_600_000;

describe("type performance", () => {
  it("type-checks a 900-code registry within the instantiation budget", () => {
    const output = execFileSync(process.execPath, [TSC, "-p", PROJECT, "--extendedDiagnostics"], {
      encoding: "utf8",
    });
    const instantiations = Number(/Instantiations:\s+(\d+)/u.exec(output)?.[1]);
    expect(output).not.toMatch(/error TS/u);
    expect(instantiations).toBeGreaterThan(0);
    expect(instantiations).toBeLessThan(MAX_INSTANTIATIONS);
  }, 60_000);
});
