import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

/**
 * A copy of the namespace app, and its index. `precompile` is the compilation's own (`false`, a
 * server compilation of `precompile: "client"`, with `clientPrecompiled`).
 */
async function project(
  compilation: { precompile?: boolean; clientPrecompiled?: boolean; extendsBase?: boolean } = {},
): Promise<{
  root: string;
  index: NamespaceIndex;
  rewrite: (file: string) => Promise<string | null>;
}> {
  const root = mkdtempSync(path.join(fixtures, ".next-ns-"));
  created.push(root);
  cpSync(path.join(fixtures, "namespace-app"), root, { recursive: true });
  if (compilation.extendsBase === true) {
    // The package's own config holds nothing: its catalogs and locales come from a shared base.
    renameSync(path.join(root, "typedintl.config.json"), path.join(root, "typedintl.base.json"));
    writeFileSync(
      path.join(root, "typedintl.config.json"),
      JSON.stringify({ extends: "./typedintl.base.json" }),
    );
  }
  const setup = await loadBuildSetup(
    compilation.precompile === undefined ? { root } : { root, precompile: compilation.precompile },
    root,
  );
  const index = new NamespaceIndex({ ready: () => Promise.resolve(setup) });
  const rewrite = async (file: string): Promise<string | null> => {
    const result = await rewriteNamespaceImports({
      index,
      setup,
      file,
      source: readFileSync(file, "utf8"),
      resolver: undefined,
      addDependency: () => undefined,
      ...(compilation.clientPrecompiled === undefined
        ? {}
        : { clientPrecompiled: compilation.clientPrecompiled }),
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

  it("marks the namespaces of a package whose config extends a shared base", async () => {
    const { root, rewrite } = await project({ extendsBase: true });
    expect(await rewrite(importer(root, "page"))).toContain(`"./locales/en/greet.mjs${USE_QUERY}"`);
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

/** Writes `files` (relative to `root`), creating their directories. */
function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [name, code] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, code);
  }
}

describe("rewriteNamespaceImports (App Router route segments)", () => {
  // A page whose Client Component (through a Server Component and a plain module) imports
  // `greet`; the page itself reads `title` on the server only.
  const app = {
    "src/locales/en/title.mjs": `import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ text: "Title" });\n`,
    "src/locales/de/title.mjs": `export default { text: "Titel" };\n`,
    "src/form.mjs": `"use client";\nimport { field } from "./field.mjs";\nexport function Form() { return field(); }\n`,
    "src/field.mjs": `import greet from "./locales/en/greet.mjs";\nexport const field = () => greet;\n`,
    "src/section.mjs": `import { Form } from "./form.mjs";\nexport const Section = () => Form();\n`,
  };

  it("sends the words of the namespaces its Client Components import, not its own", async () => {
    const { root, rewrite } = await project();
    write(root, {
      ...app,
      "src/app/[locale]/page.mjs": `import title from "../../locales/en/title.mjs";\nimport { Section } from "../../section.mjs";\n\nexport default async function Page({ params }) {\n  return [title, Section()];\n}\n`,
    });
    const code = (await rewrite(path.join(root, "src/app/[locale]/page.mjs"))) ?? "";
    // The declaration stays (hoisted); the default export wraps it.
    expect(code).toContain("async function Page({ params })");
    expect(code).not.toMatch(/export default async function/u);
    expect(code).toContain(
      `import { withRouteWords as __typedintl_withRouteWords } from "@typedintl/core/providers/next";`,
    );
    expect(code).toContain(
      `import __typedintl_words0 from "../../locales/en/greet.mjs${USE_QUERY}";`,
    );
    expect(code).toContain(
      "export default __typedintl_withRouteWords(Page, [__typedintl_words0], true);",
    );
    // The page's own namespace renders on the server: marked, not sent.
    expect(code).toContain(`"../../locales/en/title.mjs${USE_QUERY}"`);
    expect(code.match(/title\.mjs/gu)).toHaveLength(1);
  });

  it("binds an anonymous default export, and wraps a layout", async () => {
    const { root, rewrite } = await project();
    write(root, {
      ...app,
      "src/app/layout.mjs": `import { Form } from "../form.mjs";\nexport default ({ children }) => [Form(), children]\n`,
    });
    const code = (await rewrite(path.join(root, "src/app/layout.mjs"))) ?? "";
    expect(code).toContain("const __typedintl_segment = ({ children }) => [Form(), children]");
    expect(code).toContain(
      "export default __typedintl_withRouteWords(__typedintl_segment, [__typedintl_words0], true);",
    );
  });

  it("tells the server to parse the words' ICU when only the browser is precompiled", async () => {
    const page = `import { Form } from "../form.mjs";\nexport default function Page() { return Form(); }\n`;
    const wrapped = async (compilation: Parameters<typeof project>[0]): Promise<string> => {
      const { root, rewrite } = await project(compilation);
      write(root, { ...app, "src/app/page.mjs": page });
      return (await rewrite(path.join(root, "src/app/page.mjs"))) ?? "";
    };
    // `precompile: "client"`: the server compilation keeps the parser, its browser does not.
    const parsing = await wrapped({ precompile: false, clientPrecompiled: true });
    expect(parsing).toContain(
      `import { parseICU as __typedintl_parseICU } from "@typedintl/core/syntax/icu";`,
    );
    expect(parsing).toContain(
      "export default __typedintl_withRouteWords(Page, [__typedintl_words0], __typedintl_parseICU);",
    );
    // `precompile: false`: the browser parses too.
    const parsingInBrowser = await wrapped({ precompile: false, clientPrecompiled: false });
    expect(parsingInBrowser).toContain(
      "export default __typedintl_withRouteWords(Page, [__typedintl_words0], false);",
    );
    expect(parsingInBrowser).not.toContain("parseICU");
  });

  it("leaves out the namespaces a layout or template at or below `[locale]` sends", async () => {
    const { root, rewrite } = await project();
    // `title` through a Client Component of its own; `greet` through `Form`.
    write(root, {
      ...app,
      "src/heading.mjs": `"use client";\nimport title from "./locales/en/title.mjs";\nexport const Heading = () => title;\n`,
      "src/app/[locale]/layout.mjs": `import { Form } from "../../form.mjs";\nexport default ({ children }) => [Form(), children];\n`,
      "src/app/[locale]/shop/template.mjs": `import { Heading } from "../../../heading.mjs";\nexport default ({ children }) => [Heading(), children];\n`,
      "src/app/[locale]/shop/page.mjs": `import { Section } from "../../../section.mjs";\nimport { Heading } from "../../../heading.mjs";\nexport default function Page() { return [Section(), Heading()]; }\n`,
      "src/app/[locale]/cart/page.mjs": `import { Section } from "../../../section.mjs";\nexport default function Page() { return Section(); }\n`,
    });
    // The `[locale]` layout sends `greet`, the shop's template `title`: the shop page neither.
    expect(await rewrite(path.join(root, "src/app/[locale]/shop/template.mjs"))).toContain(
      `import __typedintl_words0 from "../../../locales/en/title.mjs${USE_QUERY}";`,
    );
    expect((await rewrite(path.join(root, "src/app/[locale]/shop/page.mjs"))) ?? "").not.toContain(
      "withRouteWords",
    );
    expect((await rewrite(path.join(root, "src/app/[locale]/cart/page.mjs"))) ?? "").not.toContain(
      "withRouteWords",
    );
    // A layout's own words: its template, rendered inside it, does not take them away.
    expect(await rewrite(path.join(root, "src/app/[locale]/layout.mjs"))).toContain(
      "withRouteWords",
    );
  });

  it("still sends what a layout above `[locale]` sends: a locale switch does not render it", async () => {
    const { root, rewrite } = await project();
    write(root, {
      ...app,
      "src/app/layout.mjs": `import { Form } from "../form.mjs";\nexport default ({ children }) => [Form(), children];\n`,
      "src/app/[locale]/page.mjs": `import { Section } from "../../section.mjs";\nexport default function Page() { return Section(); }\n`,
      "src/app/plain/page.mjs": `import { Section } from "../../section.mjs";\nexport default function Page() { return Section(); }\n`,
    });
    for (const page of ["src/app/[locale]/page.mjs", "src/app/plain/page.mjs"]) {
      // oxlint-disable-next-line no-await-in-loop -- two pages
      expect(await rewrite(path.join(root, page))).toContain(
        "export default __typedintl_withRouteWords(Page, [__typedintl_words0], true);",
      );
    }
  });

  it("still sends what a layout that wraps nothing imports (`export { x as default }`)", async () => {
    const { root, rewrite } = await project();
    write(root, {
      ...app,
      "src/app/[locale]/layout.mjs": `import { Form } from "../../form.mjs";\nconst Layout = ({ children }) => [Form(), children];\nexport { Layout as default };\n`,
      "src/app/[locale]/page.mjs": `import { Section } from "../../section.mjs";\nexport default function Page() { return Section(); }\n`,
    });
    expect((await rewrite(path.join(root, "src/app/[locale]/layout.mjs"))) ?? "").not.toContain(
      "withRouteWords",
    );
    expect(await rewrite(path.join(root, "src/app/[locale]/page.mjs"))).toContain(
      "export default __typedintl_withRouteWords(Page, [__typedintl_words0], true);",
    );
  });

  it("still sends what a Client Component layout above it imports (that layout sends nothing)", async () => {
    const { root, rewrite } = await project();
    write(root, {
      ...app,
      "src/app/[locale]/layout.mjs": `"use client";\nimport { Form } from "../../form.mjs";\nexport default ({ children }) => [Form(), children];\n`,
      "src/app/[locale]/page.mjs": `import { Section } from "../../section.mjs";\nexport default function Page() { return Section(); }\n`,
    });
    expect(await rewrite(path.join(root, "src/app/[locale]/page.mjs"))).toContain(
      "export default __typedintl_withRouteWords(Page, [__typedintl_words0], true);",
    );
  });

  it("leaves a segment alone when no Client Component imports a namespace, or it is one", async () => {
    const { root, rewrite } = await project();
    write(root, {
      ...app,
      "src/app/page.mjs": `import title from "../locales/en/title.mjs";\nexport default function Page() { return title; }\n`,
      "src/app/client/page.mjs": `"use client";\nimport { Form } from "../../form.mjs";\nexport default function Page() { return Form(); }\n`,
      "src/other/page.mjs": `import { Form } from "../form.mjs";\nexport default function Page() { return Form(); }\n`,
    });
    expect(await rewrite(path.join(root, "src/app/page.mjs"))).not.toContain("withRouteWords");
    // A Client Component page: its own imports load with its code.
    expect(await rewrite(path.join(root, "src/app/client/page.mjs"))).toBeNull();
    // Not in `app/` or `src/app/`: not a route segment.
    expect(await rewrite(path.join(root, "src/other/page.mjs"))).toBeNull();
  });
});
