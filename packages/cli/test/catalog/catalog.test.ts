import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadCatalogs, type LoadedCatalogs } from "../../src/catalog/catalog.js";
import { checkProject } from "../../src/check/checker.js";
import { compileProject } from "../../src/precompile/compile.js";
import { parseCliConfig } from "../../src/project/config.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";
import { catalogModule } from "../helpers/catalog-module.js";

const ERRORS_EN = `
import { errorMessages } from "@typedintl/core/errors";
import { apiErrors } from "../../contract";

export const errors = errorMessages(apiErrors, "icu")({
  auth: { email_taken: { message: "{email} is already registered." } },
  generic: { client: "Check and try again.", server: "Something went wrong.", network: "Offline." },
  support: "Error ID: {id}",
});
`;

const ERRORS_DE = `
import { errorMessages } from "@typedintl/core/errors";
import { apiErrors } from "../../contract";

const checked = errorMessages(apiErrors);
const generic = { client: "Prüfe die Eingaben.", server: "Fehler bei uns.", network: "Offline." } as const;
export const errors = checked({
  auth: { email_taken: { message: "{email} ist bereits registriert." } },
  generic,
  support: "Fehler-ID: {id}",
});
`;

const COMMON_EN = `
const base = { save: "Save" } as const;
export const common = ({ ...base, greet: "Hi {name}!" }) satisfies Record<string, string>;
`;

const COMMON_DE = `
const base = { save: "Speichern" };
export const common = { ...base, greet: "Hallo {name}!" } as const satisfies Record<string, string>;
`;

function project(): ReturnType<typeof createMemorySourceProvider> {
  return createMemorySourceProvider({
    "locales/en/errors.ts": ERRORS_EN,
    "locales/de/errors.ts": ERRORS_DE,
    "locales/en/common.ts": COMMON_EN,
    "locales/de/common.ts": COMMON_DE,
    "src/app.ts": `t("common.save"); t("common.greet", { name }); t("errors.support", { id });`,
  });
}

const config = {
  locales: ["en", "de"],
  catalogs: "locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
};

describe("catalog extraction", () => {
  it("unwraps errorMessages(registry)({...}), satisfies, as const, parentheses and local spreads", async () => {
    const { catalogs, errors } = await loadCatalogs(project(), parseCliConfig(config));
    expect(errors).toEqual([]);
    const en = catalogs.get("en");
    const de = catalogs.get("de");
    expect(en?.leaves.get("errors.auth.email_taken.message")?.value).toBe(
      "{email} is already registered.",
    );
    expect(en?.leaves.get("errors.generic.network")?.value).toBe("Offline.");
    expect(de?.leaves.get("errors.auth.email_taken.message")?.value).toBe(
      "{email} ist bereits registriert.",
    );
    expect(de?.leaves.get("errors.generic.client")?.value).toBe("Prüfe die Eingaben.");
    expect(en?.leaves.get("common.save")?.value).toBe("Save");
    expect(de?.leaves.get("common.greet")?.value).toBe("Hallo {name}!");
  });

  it("ignores calls of unknown functions", async () => {
    const sources = createMemorySourceProvider({
      "locales/en/common.ts": `export const common = build(apiErrors)({ save: "Save" });`,
    });
    const { catalogs } = await loadCatalogs(sources, parseCliConfig(config));
    expect(catalogs.get("en")?.leaves.size).toBe(0);
  });

  it("compiles the ICU templates of errorMessages catalogs", async () => {
    const result = await compileProject(project(), config, { out: "out/icu.compiled.ts" });
    expect(result.invalidCatalogs).toEqual([]);
    const content = result.files[0]?.content ?? "";
    expect(content).toContain("{email} is already registered.");
    expect(content).toContain("{email} ist bereits registriert.");
  });

  it("checks errorMessages catalogs like plain objects", async () => {
    const result = await checkProject(project(), {
      ...config,
      ignoreUnused: ["errors.*"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.stats.totalKeys).toBe(7);
  });
});

/** Everything order-sensitive in a load: files per locale, and the file each leaf came from. */
function snapshot(loaded: LoadedCatalogs): string {
  const catalogs = [...loaded.catalogs.values()].map((catalog) => ({
    locale: catalog.locale,
    files: catalog.files,
    leaves: [...catalog.leaves].map(([key, leaf]) => [key, leaf.file, leaf.value]),
  }));
  return JSON.stringify({ catalogs, errors: loaded.errors, files: [...loaded.catalogFiles] });
}

type SourceProvider = ReturnType<typeof createMemorySourceProvider>;

/** Reads finish in reverse listing order, as a disk read of a larger earlier file may. */
function reversedReads(sources: SourceProvider): SourceProvider {
  let pending = 0;
  return {
    ...sources,
    readFile: async (file) => {
      pending += 1;
      const delay = 40 - pending * 2;
      const content = await sources.readFile(file);
      await new Promise((resolve) => {
        setTimeout(resolve, Math.max(0, delay));
      });
      return content;
    },
  };
}

describe("loadCatalogs merge order", () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 12; i++) {
    files[`locales/en/ns${String(i).padStart(2, "0")}.ts`] = catalogModule({ own: `Value ${i}` });
    files[`locales/de/ns${String(i).padStart(2, "0")}.ts`] =
      i === 3 ? "export default { broken" : catalogModule({});
  }
  const listed = parseCliConfig({
    locales: ["en", "de"],
    catalogs: "locales/{locale}/{namespace}.ts",
  });
  const perLocale = parseCliConfig({
    locales: ["en", "de"],
    catalogs: { en: "locales/en/*.ts", de: "locales/de/*.ts" },
  });

  it("does not depend on which read finishes first (disk, memory, slow reads)", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-order-"));
    try {
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
      }
      const runs = await Promise.all(
        [listed, perLocale].map(async (catalogConfig) => [
          snapshot(await loadCatalogs(createMemorySourceProvider(files), catalogConfig)),
          snapshot(
            await loadCatalogs(reversedReads(createMemorySourceProvider(files)), catalogConfig),
          ),
          snapshot(await loadCatalogs(createDiskSourceProvider(root), catalogConfig)),
          snapshot(await loadCatalogs(createDiskSourceProvider(root), catalogConfig)),
        ]),
      );
      for (const [memory, slow, first, second] of runs) {
        expect(slow).toBe(memory);
        expect(first).toBe(second);
        expect(first).toBe(memory);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("catalog load errors", () => {
  it("are sorted by code unit, not by the host's locale", async () => {
    const moduleConfig = parseCliConfig({
      locales: ["en"],
      catalogs: "locales/{locale}/{namespace}.ts",
    });
    const { errors } = await loadCatalogs(
      createMemorySourceProvider({
        "locales/en/a.ts": "export default {",
        "locales/en/B.ts": "export default {",
        "locales/en/_c.ts": "export default {",
      }),
      moduleConfig,
    );
    expect(errors.map((error) => error.file)).toEqual([
      "locales/en/B.ts",
      "locales/en/_c.ts",
      "locales/en/a.ts",
    ]);
  });
});

describe("catalog module constants", () => {
  const tsConfig = parseCliConfig({ locales: ["en"], catalogs: ["locales/*.ts"] });

  it("refuses constants that expand exponentially, naming where", async () => {
    let src = 'const a0 = ["x", "y"];\n';
    for (let level = 1; level <= 22; level++)
      src += `const a${level} = [a${level - 1}, a${level - 1}];\n`;
    src += "export default { k: a22 };\n";
    const started = performance.now();
    const { catalogs, errors } = await loadCatalogs(
      createMemorySourceProvider({ "locales/en.ts": src }),
      tsConfig,
    );
    expect(performance.now() - started).toBeLessThan(5000);
    expect(catalogs.get("en")?.leaves.size ?? 0).toBe(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("expand to too many values");
    expect(errors[0]?.line).toBeGreaterThan(1);
  });

  it("shares a constant used many times and survives constants that refer to each other", async () => {
    const src = [
      'const shared = { ok: "OK", cancel: "Cancel" };',
      "const a = { self: b, x: shared };",
      "const b = { back: a };",
      "export default { one: shared, two: shared, three: { shared }, loop: a };",
    ].join("\n");
    const { catalogs, errors } = await loadCatalogs(
      createMemorySourceProvider({ "locales/en.ts": src }),
      tsConfig,
    );
    expect(errors).toEqual([]);
    expect([...(catalogs.get("en")?.leaves.keys() ?? [])].toSorted()).toEqual([
      "loop.x.cancel",
      "loop.x.ok",
      "one.cancel",
      "one.ok",
      "three.shared.cancel",
      "three.shared.ok",
      "two.cancel",
      "two.ok",
    ]);
  });
});

describe("merge order", () => {
  it("a later catalogs entry and a child namespace win, whatever their paths' order", async () => {
    // `th`: the child's path (`forms/fields/th.ts`) sorts before its parent's (`forms/th.ts`), and
    // the override package's path sorts before the shared one's.
    const sources = createMemorySourceProvider({
      "shared/forms/th.ts": 'export default { title: "Form", fields: { title: "Parent" } };\n',
      "shared/forms/fields/th.ts": 'export default { title: "Child" };\n',
      "a-overrides/forms/th.ts": 'export default { title: "Override" };\n',
    });
    const { catalogs, duplicates } = await loadCatalogs(
      sources,
      parseCliConfig({
        locales: ["th"],
        catalogs: [
          { pattern: "shared/{namespace}/{locale}.ts" },
          { pattern: "a-overrides/{namespace}/{locale}.ts" },
        ],
      }),
    );
    const th = catalogs.get("th");
    expect(th?.leaves.get("forms.fields.title")?.value).toBe("Child");
    expect(th?.leaves.get("forms.title")?.value).toBe("Override");
    // Each overlap is still reported, the earlier module as `previous`.
    expect(
      duplicates.map((duplicate) => [duplicate.key, duplicate.previous.file, duplicate.file]),
    ).toEqual([
      ["forms.fields.title", "shared/forms/th.ts", "shared/forms/fields/th.ts"],
      ["forms.title", "shared/forms/th.ts", "a-overrides/forms/th.ts"],
    ]);
  });
});
