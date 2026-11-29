import type * as Oxc from "oxc-parser";
import { afterEach, describe, expect, it, vi } from "vitest";

// Raw transfer reserves ~6 GiB of virtual memory per thread; hosts with strict overcommit make it
// throw. Simulate that: every raw-transfer parse throws, the JSON transfer works.
const calls = vi.hoisted(() => ({ raw: 0, json: 0, failJson: false }));

vi.mock("oxc-parser", async (importOriginal) => {
  const actual = await importOriginal<typeof Oxc>();
  return {
    ...actual,
    rawTransferSupported: () => true,
    parseSync: (file: string, source: string, options?: Oxc.ParserOptions) => {
      if (options !== undefined && "experimentalRawTransfer" in options) {
        calls.raw += 1;
        throw new RangeError("Array buffer allocation failed");
      }
      calls.json += 1;
      if (calls.failJson) throw new Error("parser crashed");
      return actual.parseSync(file, source, options);
    },
  };
});

afterEach(() => {
  calls.raw = 0;
  calls.json = 0;
  calls.failJson = false;
  vi.unstubAllEnvs();
  vi.resetModules();
});

const CATALOG = 'export default { hi: "Hi {name}" };\n';

describe("parseModule: raw transfer fallback", () => {
  it("retries a throwing raw-transfer parse without it, then stops using raw transfer", async () => {
    const { scanSourceFile } = await import("../../src/check/scanner.js");
    const { extractModuleCatalog } = await import("../../src/catalog/catalog.js");
    expect(extractModuleCatalog("en.ts", CATALOG).strings.map((item) => item.value)).toEqual([
      "Hi {name}",
    ]);
    const scan = scanSourceFile("app.tsx", 'export const App = () => <p>{t("home.title")}</p>;\n');
    expect(scan.references.map((ref) => ref.key)).toEqual(["home.title"]);
    expect(calls).toMatchObject({ raw: 1, json: 2 });
  });

  it("TYPEDINTL_NO_RAW_TRANSFER=1 never tries raw transfer", async () => {
    vi.stubEnv("TYPEDINTL_NO_RAW_TRANSFER", "1");
    const { parseModule } = await import("../../src/catalog/parse-module.js");
    expect(parseModule("en.ts", CATALOG).errors).toEqual([]);
    expect(calls).toMatchObject({ raw: 0, json: 1 });
  });

  it("build plugins: a parser crash fails the transform; a syntax error warns", async () => {
    const { transformCatalogModule } = await import("../../src/precompile/transform.js");
    const { parseCliConfig } = await import("../../src/project/config.js");
    const config = parseCliConfig({ syntax: "icu", catalogs: ["src/*.ts"] });
    const root = "/app";
    const onWarning = vi.fn<(message: string) => void>();
    const broken = { code: "export default {", id: "/app/src/de.ts", config, root, onWarning };
    expect(transformCatalogModule(broken)).toBeNull();
    expect(onWarning.mock.calls[0]?.[0]).toMatch(/src\/de\.ts does not parse .*not precompiled/u);
    calls.failJson = true;
    expect(() =>
      transformCatalogModule({ code: CATALOG, id: "/app/src/en.ts", config, root }),
    ).toThrow("parser crashed");
  });
});
