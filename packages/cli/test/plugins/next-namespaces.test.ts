import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { USE_QUERY, NamespaceIndex } from "../../src/plugins/namespace-index.js";
import { rewriteNamespaceImports } from "../../src/plugins/next-namespaces.js";
import { loadBuildSetup } from "../../src/precompile/setup.js";
import { fixtures } from "../helpers/namespace-build.js";

// The webpack and Turbopack importer loader, without a bundler: relative specifiers resolve with
// Node's path rules (`\` separators on Windows), as a loader context without `getResolve` does.

const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the namespace app, and its index. */
async function project(): Promise<{
  root: string;
  index: NamespaceIndex;
  rewrite: (file: string) => Promise<string | null>;
}> {
  const root = mkdtempSync(path.join(fixtures, ".next-ns-"));
  created.push(root);
  cpSync(path.join(fixtures, "namespace-app"), root, { recursive: true });
  const setup = await loadBuildSetup({ root }, root);
  const index = new NamespaceIndex({ ready: () => Promise.resolve(setup) });
  const rewrite = async (file: string): Promise<string | null> => {
    const result = await rewriteNamespaceImports({
      index,
      setup,
      file,
      source: readFileSync(file, "utf8"),
      resolver: undefined,
      addDependency: () => undefined,
    });
    return result?.code ?? null;
  };
  return { root: setup.root, index, rewrite };
}

const importer = (root: string, name: string): string => {
  const file = path.join(root, "src", `${name}.mjs`);
  writeFileSync(file, `import greet from "./locales/en/greet.mjs";\nexport default greet;\n`);
  return file;
};

describe("rewriteNamespaceImports (importer loader)", () => {
  it("marks an import of a listed namespace module without listing the catalogs again", async () => {
    const { root, index, rewrite } = await project();
    const reset = vi.spyOn(index, "reset");
    const code = await rewrite(importer(root, "page"));
    expect(code).toContain(`"./locales/en/greet.mjs${USE_QUERY}"`);
    expect(reset).not.toHaveBeenCalled();
  });

  it("reads a namespace module again only when it changed, not once per importer", async () => {
    const { root, index, rewrite } = await project();
    const changed = vi.spyOn(index, "changed");
    for (const name of ["a", "b", "c", "d"]) {
      // oxlint-disable-next-line no-await-in-loop -- One importer after another, as a bundler asks.
      expect(await rewrite(importer(root, name))).toContain(USE_QUERY);
    }
    expect(changed.mock.calls.length).toBeLessThanOrEqual(1);
    // An edit is still seen: no longer `defineMessages`, it is imported as itself.
    const catalog = path.join(root, "src/locales/en/greet.mjs");
    writeFileSync(
      catalog,
      `export default { hello: "Hello {name}", bye: "Bye", later: "Later" };\n`,
    );
    expect(await rewrite(importer(root, "e"))).toBeNull();
  });
});
