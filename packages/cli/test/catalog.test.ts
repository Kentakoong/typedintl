import { describe, expect, it } from "vitest";
import { loadCatalogs } from "../src/catalog.js";
import { checkProject } from "../src/checker.js";
import { compileProject } from "../src/compile.js";
import { parseCliConfig } from "../src/config.js";
import { createMemorySourceProvider } from "../src/source-provider.js";

const ERRORS_EN = `
import { errorMessages } from "typedintl/errors";
import { apiErrors } from "../../contract";

export const errors = errorMessages(apiErrors, "icu")({
  auth: { email_taken: { message: "{email} is already registered." } },
  generic: { client: "Check and try again.", server: "Something went wrong.", network: "Offline." },
  support: "Error ID: {id}",
});
`;

const ERRORS_DE = `
import { errorMessages } from "typedintl/errors";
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
