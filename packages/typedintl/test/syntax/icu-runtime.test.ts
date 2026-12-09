import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { ICU_COMPILED_VERSION, icuSyntax, parseICU } from "../../src/syntax/icu/index.js";
import {
  ICUNotCompiledError,
  createICURuntimeSyntax,
  type ICUCompiledMessages,
} from "../../src/syntax/icu/runtime/index.js";

const GREET = "Hi {name}!";
const ITEMS = "{n, plural, one {# item} other {# items}}";

const compiled: ICUCompiledMessages = {
  version: ICU_COMPILED_VERSION,
  messages: { [GREET]: parseICU(GREET).ir, [ITEMS]: parseICU(ITEMS).ir },
};

describe("@typedintl/core/syntax/icu/runtime", () => {
  it("formats precompiled templates like icuSyntax, with the same syntax id", () => {
    const runtime = createICURuntimeSyntax({ compiled });
    expect(runtime.id).toBe(icuSyntax.id);
    expect(runtime.format(ITEMS, { n: 2 }, "en")).toBe("2 items");
    expect(runtime.format(GREET, { name: "Ada" }, "en")).toBe("Hi Ada!");
    expect(runtime.formatToParts?.(GREET, { name: "Ada" }, "en")).toEqual([
      { type: "text", value: "Hi Ada!" },
    ]);
  });

  it("passes templates that need no parsing straight through", () => {
    const runtime = createICURuntimeSyntax({ compiled });
    expect(runtime.format("Plain text", undefined, "en")).toBe("Plain text");
    expect(runtime.formatToParts?.("", undefined, "en")).toEqual([]);
  });

  it("IR survives a JSON round-trip", () => {
    const json: unknown = JSON.parse(JSON.stringify(compiled));
    expect(json).toEqual(compiled);
  });

  it("throws ICUNotCompiledError for unknown templates; t() reports a format-error instead", () => {
    const runtime = createICURuntimeSyntax({ compiled });
    expect(() => runtime.format("Bye {name}", { name: "Ada" }, "en")).toThrow(ICUNotCompiledError);

    const events: { key: string; reason?: string | undefined; error?: unknown }[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { greet: GREET, bye: "Bye {name}" } },
      syntax: runtime,
      onMissing: (event) => {
        events.push(event);
      },
    });
    expect(intl.t("greet", { name: "Ada" })).toBe("Hi Ada!");
    expect(() => intl.t("bye", { name: "Ada" })).not.toThrow();
    expect(intl.t("bye", { name: "Ada" })).toBe("bye");
    expect(events[0]?.reason).toBe("format-error");
    expect(events[0]?.error).toBeInstanceOf(ICUNotCompiledError);
  });

  it("falls back to a user-supplied parser for templates missing from the map", () => {
    const runtime = createICURuntimeSyntax({ compiled, parse: parseICU });
    expect(runtime.format("Bye {name}", { name: "Ada" }, "en")).toBe("Bye Ada");
    expect(runtime.format("Bye {name}", { name: "Bo" }, "en")).toBe("Bye Bo");
  });

  it("rejects compiled maps from another format version", () => {
    const stale = { version: 0, messages: {} };
    expect(() => {
      Reflect.apply(createICURuntimeSyntax, undefined, [{ compiled: stale }]);
    }).toThrow(
      `[typedintl] Compiled ICU messages have IR version 0, but this typedintl runtime expects ${ICU_COMPILED_VERSION}: they were compiled with a different typedintl version than the app uses. Install matching versions of typedintl and @typedintl/cli and re-run \`typedintl compile\`.`,
    );
  });

  it("bundles without the ICU message parser", async () => {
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
    expect(inputs.some((file) => file.includes("syntax/icu/engine.ts"))).toBe(true);
    expect(inputs.filter((file) => file.includes("@formatjs"))).toEqual([]);
    expect(inputs.filter((file) => file.endsWith("syntax/icu/parser.ts"))).toEqual([]);
  });
});
