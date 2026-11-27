import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../src/checker.js";
import { createDiskSourceProvider, createMemorySourceProvider } from "../src/source-provider.js";
import type { Diagnostic } from "../src/types.js";

const REGISTRY = {
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth", "credits"],
  enums: { unit: ["items", "boxes"] },
  codes: {
    "auth.email_taken": { status: 409, params: { email: { type: "string" } } },
    "credits.insufficient": {
      status: 402,
      params: {
        required: { type: "integer" },
        unit: { type: "enum", enum: "unit", optional: true },
      },
    },
  },
};

const EN = `
import { errorMessages } from "typedintl/errors";
export const errors = errorMessages(apiErrors)({
  auth: { email_taken: { message: "{email} is already registered.", title: "Email taken" } },
  credits: { insufficient: { message: "You need {required, plural, one {# credit} other {# credits}}." } },
  enums: { unit: { items: "items", boxes: "boxes" } },
  generic: { client: "Check and try again.", server: "Something went wrong.", network: "Offline." },
  support: "Error ID: {id}",
});
`;

const DE = `
export const errors = {
  auth: { email_taken: { message: "{email} ist bereits registriert.", title: "E-Mail vergeben" } },
  credits: { insufficient: { message: "Du brauchst {required, plural, one {# Guthaben} other {# Guthaben}}." } },
  enums: { unit: { items: "Stück", boxes: "Kisten" } },
  generic: { client: "Prüfe die Eingaben.", server: "Fehler bei uns.", network: "Offline." },
  support: "Fehler-ID: {id}",
};
`;

const CONFIG = {
  locales: ["en", "de"],
  catalogs: "locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
  errors: { registry: "errors.registry.json" },
};

function project(
  files: Record<string, string> = {},
): ReturnType<typeof createMemorySourceProvider> {
  return createMemorySourceProvider({
    "errors.registry.json": JSON.stringify(REGISTRY),
    "locales/en/errors.ts": EN,
    "locales/de/errors.ts": DE,
    "src/app.ts": `export const app = 1;`,
    ...files,
  });
}

const strip = (source: string): string => source.replace(/auth: \{[^\n]*\n/u, "");

const rulesOf = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((diagnostic) =>
    `${diagnostic.rule} ${diagnostic.locale ?? ""} ${diagnostic.key ?? ""}`.trim(),
  );

describe("check with errors.registry", () => {
  it("treats the error section as used and passes a complete catalog", async () => {
    const result = await checkProject(project(), CONFIG);
    expect(result.diagnostics).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("reports every error message as unused without a registry", async () => {
    const { errors: _errors, ...withoutRegistry } = CONFIG;
    const result = await checkProject(project(), withoutRegistry);
    expect(result.diagnostics.filter((d) => d.rule === "unused-key")).toHaveLength(9);
  });

  it("reports missing messages, missing enum labels, orphans and bad params", async () => {
    const en = EN.replace(
      `credits: { insufficient: { message: "You need {required, plural, one {# credit} other {# credits}}." } },`,
      `credits: { insufficient: { title: "No credits" }, gone: { message: "Gone." } },`,
    )
      .replace(`boxes: "boxes"`, "")
      .replace(
        `"{email} is already registered."`,
        `"{email} is already registered as {name}.", cta: "Sign in"`,
      );
    const de = DE.replace(
      `"Du brauchst {required, plural, one {# Guthaben} other {# Guthaben}}."`,
      `"Du brauchst {required} {unit}."`,
    );
    const result = await checkProject(
      project({ "locales/en/errors.ts": en, "locales/de/errors.ts": de }),
      CONFIG,
    );
    expect(rulesOf(result.diagnostics)).toEqual(
      expect.arrayContaining([
        "error-message-missing en errors.credits.insufficient.message",
        "error-enum-label-missing en errors.enums.unit.boxes",
        "error-message-orphan en errors.credits.gone.message",
        "error-message-orphan en errors.auth.email_taken.cta",
        "error-param-undeclared en errors.auth.email_taken.message",
        "error-param-optional-in-message de errors.credits.insufficient.message",
      ]),
    );
    // The other locale has the key: `extra-key` reports it, not a second missing-message error.
    expect(rulesOf(result.diagnostics)).not.toContain(
      "error-message-missing de errors.credits.insufficient.message",
    );
    const undeclared = result.diagnostics.find((d) => d.rule === "error-param-undeclared");
    expect(undeclared?.message).toContain("{name}");
    expect(undeclared?.file).toBe("locales/en/errors.ts");
    expect(result.passed).toBe(false);
  });

  it("reports a message missing in every locale once per locale", async () => {
    const result = await checkProject(
      project({
        "locales/en/errors.ts": strip(EN),
        "locales/de/errors.ts": strip(DE),
      }),
      CONFIG,
    );
    expect(rulesOf(result.diagnostics)).toEqual([
      "error-message-missing de errors.auth.email_taken.message",
      "error-message-missing en errors.auth.email_taken.message",
    ]);
  });

  it("honours a custom namespace and rule overrides", async () => {
    const sources = createMemorySourceProvider({
      "errors.registry.json": JSON.stringify(REGISTRY),
      "locales/en/problems.ts": EN.replace("export const errors", "export const problems"),
      "locales/de/problems.ts": DE.replace("export const errors", "export const problems"),
      "src/app.ts": "export const app = 1;",
    });
    const result = await checkProject(sources, {
      ...CONFIG,
      errors: { registry: "errors.registry.json", namespace: "problems" },
    });
    expect(result.diagnostics).toEqual([]);
    const off = await checkProject(
      project({
        "locales/en/errors.ts": EN.replace("auth: {", "x: { y: { message: 'x' } }, auth: {"),
        "locales/de/errors.ts": DE.replace("auth: {", "x: { y: { message: 'x' } }, auth: {"),
      }),
      { ...CONFIG, rules: { "error-message-orphan": "off" } },
    );
    expect(off.diagnostics).toEqual([]);
  });

  it("reports a registry that cannot be loaded or is invalid", async () => {
    const missing = await checkProject(project(), {
      ...CONFIG,
      errors: { registry: "nope.json" },
    });
    expect(rulesOf(missing.diagnostics)).toContain("error-registry-invalid");
    const invalid = await checkProject(
      project({ "errors.registry.json": JSON.stringify({ ...REGISTRY, domains: ["auth"] }) }),
      CONFIG,
    );
    const issue = invalid.diagnostics.find((d) => d.rule === "error-registry-invalid");
    expect(issue?.message).toContain("credits.insufficient");
    expect(invalid.passed).toBe(false);
    const module = await checkProject(project(), { ...CONFIG, errors: { registry: "errors.ts" } });
    expect(module.diagnostics[0]?.message).toContain("in-memory");
  });

  it("imports a TypeScript defineErrors registry from disk", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "typedintl-error-rules-"));
    try {
      await mkdir(path.join(root, "locales/en"), { recursive: true });
      await mkdir(path.join(root, "locales/de"), { recursive: true });
      await mkdir(path.join(root, "src"), { recursive: true });
      await writeFile(
        path.join(root, "errors.mjs"),
        `export const apiErrors = ${JSON.stringify({ ...REGISTRY, codes: { ...REGISTRY.codes, "auth.locked": { status: 423 } } })};`,
      );
      await writeFile(path.join(root, "locales/en/errors.ts"), EN);
      await writeFile(path.join(root, "locales/de/errors.ts"), DE);
      await writeFile(path.join(root, "src/app.ts"), "export const app = 1;");
      const result = await checkProject(createDiskSourceProvider(root), {
        ...CONFIG,
        workers: false,
        errors: { registry: "errors.mjs" },
      });
      expect(rulesOf(result.diagnostics)).toEqual([
        "error-message-missing de errors.auth.locked.message",
        "error-message-missing en errors.auth.locked.message",
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
