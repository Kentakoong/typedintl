import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { transformCatalogModule } from "../../src/precompile/transform.js";
import { parseCliConfig } from "../../src/project/config.js";

// An app without typedintl installed: resolving the ICU parser from its root fails. Mocked, since
// the test runner's NODE_PATH would otherwise find the workspace's typedintl from any directory.
vi.mock(import("node:module"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createRequire: (from: string | URL) => {
      const real = actual.createRequire(from);
      const resolve = (id: string): string => {
        if (id === "@typedintl/core/syntax/icu") throw new Error(`Cannot find module '${id}'`);
        return real.resolve(id);
      };
      return Object.assign(real, { resolve });
    },
  };
});

const bare = mkdtempSync(path.join(tmpdir(), "typedintl-bare-"));
afterAll(() => {
  rmSync(bare, { recursive: true, force: true });
});

describe("without typedintl installed", () => {
  it("wraps the resolution error of the fallback's parser import", () => {
    const config = parseCliConfig({ syntax: "icu", catalogs: ["*.ts"] });
    expect(() =>
      transformCatalogModule({
        code: "export const a = globalThis.x;\n",
        id: path.join(bare, "a.ts"),
        config,
        root: bare,
      }),
    ).toThrow('Cannot resolve "@typedintl/core/syntax/icu"');
  });
});
