import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TYPEDINTL_VERSION } from "../../src/core/index.js";

const pkg: unknown = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

describe("typedintl scaffold", () => {
  it("exports the version from package.json", () => {
    expect(pkg).toMatchObject({ version: TYPEDINTL_VERSION });
  });
});
