import { describe, expect, it } from "vitest";
import { TYPEDINTL_CLI_VERSION } from "../src/index.js";

describe("@typedintl/cli scaffold", () => {
  it("exports CLI version constant", () => {
    expect(TYPEDINTL_CLI_VERSION).toBe("0.0.0");
  });
});
