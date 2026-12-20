import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import * as runtime from "../../src/syntax/icu/runtime/index.js";

describe("@typedintl/core/syntax/icu/runtime", () => {
  it("exports the registry the build plugins' catalog modules import, and no adapter", () => {
    expect(Object.keys(runtime).toSorted()).toEqual([
      "ICUNotCompiledError",
      "ICUSyntaxError",
      "ICU_COMPILED_VERSION",
      "hasCompiled",
      "registerCompiled",
    ]);
  });

  it("bundles without the ICU parser or formatter", async () => {
    const result = await build({
      entryPoints: [
        fileURLToPath(new URL("../../src/syntax/icu/runtime/index.ts", import.meta.url)),
      ],
      bundle: true,
      format: "esm",
      write: false,
      metafile: true,
      alias: {
        "@typedintl/shared": fileURLToPath(
          new URL("../../../shared/src/index.ts", import.meta.url),
        ),
      },
    });
    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.some((file) => file.endsWith("syntax/icu/registry.ts"))).toBe(true);
    expect(inputs.filter((file) => file.includes("@formatjs"))).toEqual([]);
    expect(inputs.filter((file) => file.endsWith("syntax/icu/parser.ts"))).toEqual([]);
    expect(inputs.filter((file) => file.endsWith("syntax/icu/engine.ts"))).toEqual([]);
  });
});
