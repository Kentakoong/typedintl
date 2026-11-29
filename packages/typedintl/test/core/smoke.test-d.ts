import { describe, expectTypeOf, it } from "vitest";
import { TYPEDINTL_VERSION } from "../../src/core/index.js";

describe("typedintl typecheck scaffold", () => {
  it("preserves literal version type", () => {
    expectTypeOf(TYPEDINTL_VERSION).toEqualTypeOf<string>();
  });
});
