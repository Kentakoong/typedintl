import { describe, expect, it } from "vitest";
import { TYPEDINTL_VERSION } from "../src/core/index.js";

describe("typedintl scaffold", () => {
  it("exports version constant", () => {
    expect(TYPEDINTL_VERSION).toBe("0.0.0");
  });
});
