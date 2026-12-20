import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as cli from "../src/index.js";
import { TYPEDINTL_CLI_VERSION } from "../src/index.js";

const pkg: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

describe("@typedintl/cli scaffold", () => {
  it("exports the CLI version from package.json", () => {
    expect(pkg).toMatchObject({ version: TYPEDINTL_CLI_VERSION });
  });

  it("keeps the scanner and the test seams out of the package entry", () => {
    expect(Object.keys(cli)).not.toContain("scanSourceFiles");
    expect(Object.keys(cli)).not.toContain("createScanPool");
  });
});
