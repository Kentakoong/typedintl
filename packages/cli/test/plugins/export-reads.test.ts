import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createExportReads } from "../../src/plugins/export-reads.js";

// A route's reads through a helper module follow the exports the route imports: each module is
// read from its source by name. `#ns/<name>` stands for a namespace (a use module), `whole` for
// the walk of a module's every static import (here: the namespaces its source names, by text).

const dir = mkdtempSync(path.join(tmpdir(), "typedintl-export-reads-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const USE_PREFIX = "\0typedintl-ns:";

/**
 * Writes the modules, and a host that resolves `./x` in `dir` and `#ns/x` to a use module. A
 * module's loaded code imports what its source does, plus what `added` lists for it (as a plugin
 * that adds imports would).
 */
function project(
  files: Readonly<Record<string, string>>,
  added: Readonly<Record<string, readonly string[]>> = {},
) {
  const root = mkdtempSync(path.join(dir, "p-"));
  for (const [name, code] of Object.entries(files)) writeFileSync(path.join(root, name), code);
  const resolve = (source: string) => {
    if (source.startsWith("#ns/")) {
      return Promise.resolve({ id: `${USE_PREFIX}${source.slice(4)}`, external: false });
    }
    const local = source.startsWith("./");
    return Promise.resolve({
      id: local ? path.join(root, source.slice(2)) : source,
      external: !local,
    });
  };
  const whole = (id: string): Promise<string[]> => {
    const code = files[path.basename(id)] ?? "";
    return Promise.resolve([...code.matchAll(/#ns\/(\w+)/gu)].map((match) => match[1] ?? ""));
  };
  const importsOf = async (id: string): Promise<string[]> => {
    const name = path.basename(id);
    const code = files[name] ?? "";
    // Type-only imports are gone from the code a build loads.
    const sources = code
      .split("\n")
      .filter((line) => !line.startsWith("import type "))
      .flatMap((line) =>
        [...line.matchAll(/(?:from|import) "([^"]+)"/gu)].map((match) => match[1] ?? ""),
      );
    const resolved = await Promise.all(
      [...sources, ...(added[name] ?? [])].map((source) => resolve(source)),
    );
    return resolved.filter((entry) => !entry.external).map((entry) => entry.id);
  };
  const reads = createExportReads();
  return (file: string, ...names: string[]) =>
    reads.filesOf({ resolve, whole, importsOf }, path.join(root, file), names);
}

describe("a module's reads by export", () => {
  it("follows the declarations an export refers to, across modules and re-exports", async () => {
    const reads = project({
      "head.ts": [
        'import metadata from "#ns/metadata";',
        'import contact from "#ns/contact";',
        'import { planNames } from "./plans.ts";',
        'import type { Unused } from "./types.ts";',
        "const nodes = () => [planNames(), metadata];",
        "export const siteHead = (x: Unused) => nodes();",
        "export const contactHead = () => contact;",
        'export { label as renamed } from "./labels.ts";',
        'export * from "./more.ts";',
        "export default function head() { return metadata; }",
      ].join("\n"),
      "plans.ts": 'import plans from "#ns/plans";\nexport const planNames = () => plans;\n',
      "labels.ts": 'import labels from "#ns/labels";\nexport const label = () => labels;\n',
      "more.ts": 'import more from "#ns/more";\nexport const more1 = () => more;\n',
      "types.ts": 'import never from "#ns/never";\nexport type Unused = typeof never;\n',
    });
    expect(await reads("head.ts", "siteHead")).toEqual(["metadata", "plans"]);
    expect(await reads("head.ts", "contactHead")).toEqual(["contact"]);
    expect(await reads("head.ts", "renamed")).toEqual(["labels"]);
    expect(await reads("head.ts", "more1")).toEqual(["more"]);
    expect(await reads("head.ts", "default")).toEqual(["metadata"]);
  });

  it("counts the code a module runs as it is imported for every export of it", async () => {
    const reads = project({
      "registry.ts": [
        'import toast from "#ns/toast";',
        'import plain from "#ns/plain";',
        'import { register } from "./register.ts";',
        "register(() => toast);",
        "enum Kind { A = plain.length }",
        "export const DATA = { a: 1, b: [2, 'x'] } as const;",
      ].join("\n"),
      "register.ts": "export const register = (fn: () => unknown) => fn;\n",
    });
    expect(await reads("registry.ts", "DATA")).toEqual(["plain", "toast"]);
  });

  it("counts the code each module it imports runs, used or not", async () => {
    const reads = project({
      "head.ts": [
        'import { unused } from "./setup.ts";',
        'import title from "#ns/title";',
        "export const head = () => title;",
      ].join("\n"),
      "setup.ts": [
        'import toast from "#ns/toast";',
        'import other from "#ns/other";',
        'import { register } from "./register.ts";',
        "register(() => toast);",
        "export const unused = () => other;",
      ].join("\n"),
      "register.ts": "export const register = (fn: () => unknown) => fn;\n",
    });
    expect(await reads("head.ts", "head")).toEqual(["title", "toast"]);
  });

  it("counts an import its loaded code has and its source does not for every export", async () => {
    const reads = project(
      {
        "head.ts": [
          'import title from "#ns/title";',
          "export const head = () => title;",
          "export const other = () => 1;",
        ].join("\n"),
        "injected.ts": 'import orders from "#ns/orders";\nexport const line = () => orders;\n',
      },
      { "head.ts": ["./injected.ts", "#ns/banner"] },
    );
    expect(await reads("head.ts", "head")).toEqual(["banner", "orders", "title"]);
    expect(await reads("head.ts", "other")).toEqual(["banner", "orders"]);
  });

  it("reads the whole module for a namespace import, a missing export, or a file it cannot read", async () => {
    const reads = project({
      "namespace.ts":
        'import * as all from "./all.ts";\nexport const viaNamespace = () => all.one;\n',
      "vue.ts": 'import { anything } from "./page.vue";\nexport const viaVue = () => anything;\n',
      "all.ts": [
        'import one from "#ns/one";',
        'import two from "#ns/two";',
        "export const one1 = () => one;",
        "export const two1 = () => two;",
      ].join("\n"),
      "page.vue": '<script>import vue from "#ns/vue";</script>',
    });
    expect(await reads("namespace.ts", "viaNamespace")).toEqual(["one", "two"]);
    expect(await reads("vue.ts", "viaVue")).toEqual(["vue"]);
    expect(await reads("all.ts", "nope")).toEqual(["one", "two"]);
  });
});
