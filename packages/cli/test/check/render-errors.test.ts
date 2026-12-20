import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { errorMessagesOf, sampleParam } from "../../src/check/render-errors.js";
import { runCli } from "../../src/cli.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

const REGISTRY = {
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth", "credits", "media"],
  enums: { unit: ["items", "boxes"] },
  codes: {
    "auth.email_taken": { status: 409, params: { email: { type: "string" } } },
    "credits.insufficient": {
      status: 402,
      params: {
        required: { type: "integer" },
        total: { type: "money" },
        unit: { type: "enum", enum: "unit" },
        until: { type: "datetime", optional: true },
      },
    },
    "media.too_large": {
      status: 413,
      params: {
        max: { type: "bytes" },
        kinds: { type: "list", of: { type: "string" } },
        retryIn: { type: "duration_seconds" },
        on: { type: "date" },
        currency: { type: "currency" },
        ratio: { type: "number" },
        hd: { type: "boolean" },
      },
    },
  },
};

const GENERIC = `generic: { client: { message: "Check and try again." }, server: { message: "Something went wrong." }, network: { message: "Offline." } },
  support: "Error ID: {id}",`;

function catalog(messages: string, extra = GENERIC): string {
  return `export const errors = {
  ${messages}
  enums: { unit: { items: "items", boxes: "boxes" } },
  ${extra}
};`;
}

const GOOD = `
  auth: { email_taken: { message: "{email} is already registered.", title: "Email taken", action: "Sign in" } },
  credits: { insufficient: { message: "You need {required, plural, one {# credit} other {# credits}} ({total}, {unit})." } },
  media: { too_large: { message: "Max {max} for {kinds}; retry in {retryIn} from {on} ({currency}, {ratio, number}, {hd, select, true {HD} other {SD}})." } },
`;

const CONFIG = {
  locales: ["en", "de"],
  catalogs: "locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
  errors: { registry: "errors.registry.json" },
  // The German catalog reuses the English one.
  rules: { untranslated: "off" },
} satisfies CliConfigInput;

function project(en: string, de = en) {
  return createMemorySourceProvider({
    "errors.registry.json": JSON.stringify(REGISTRY),
    "locales/en/errors.ts": en,
    "locales/de/errors.ts": de,
    "src/app.ts": "export const app = 1;",
    "typedintl.config.json": JSON.stringify(CONFIG),
  });
}

const rulesOf = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((diagnostic) =>
    `${diagnostic.rule} ${diagnostic.locale ?? ""} ${diagnostic.key ?? ""}`.trim(),
  );

/** A catalog leaf at the top of `f.ts`. */
const leaf = (value: string) => ({ value, file: "f.ts", line: 1, column: 1 });

describe("check --render-errors", () => {
  it("rebuilds only the contract's namespace of each catalog", () => {
    const localeCatalog = {
      locale: "en",
      files: ["f.ts"],
      leaves: new Map([
        ["errors.auth.taken.message", leaf("Taken")],
        ["errorsx.other", leaf("Other")],
        ["home.title", leaf("Home")],
      ]),
      containers: new Set<string>(),
      listPaths: new Set<string>(),
      arrayMapPaths: new Set<string>(),
      mapPaths: new Set<string>(),
    };
    expect(errorMessagesOf(localeCatalog, "errors")).toEqual({
      errors: { auth: { taken: { message: "Taken" } } },
    });
    expect(Object.keys(errorMessagesOf(localeCatalog, ""))).toEqual(["errors", "errorsx", "home"]);
  });

  it("renders every code in every locale through the runtime", async () => {
    const result = await checkProject(project(catalog(GOOD)), CONFIG, { renderErrors: true });
    expect(result.diagnostics).toEqual([]);
  });

  it("reports leftover placeholders, empty messages and echoed keys", async () => {
    const bad = `
  auth: { email_taken: { message: "  " } },
  credits: { insufficient: { message: "errors.credits.insufficient.message" } },
  media: { too_large: { message: "Too large: '{max}'" } },
`;
    const result = await checkProject(project(catalog(bad), catalog(GOOD)), CONFIG, {
      renderErrors: true,
    });
    const rendered = result.diagnostics.filter(
      (diagnostic) => diagnostic.rule === "error-render-failed",
    );
    expect(rendered.map((diagnostic) => diagnostic.message)).toEqual([
      '"errors.auth.email_taken.message" (en) rendered an empty message.',
      '"errors.credits.insufficient.message" (en) rendered its key ("errors.credits.insufficient.message").',
      `"errors.media.too_large.message" (en) left the placeholder {max} in "Too large: {max}".`,
    ]);
    expect(rendered[0]?.file).toBe("locales/en/errors.ts");
    expect(rendered[0]?.line).toBeGreaterThan(0);
  });

  it("is off unless asked for", async () => {
    const bad = GOOD.replace("{email} is already registered.", "  ");
    const result = await checkProject(project(catalog(bad)), CONFIG);
    expect(rulesOf(result.diagnostics)).not.toContain(
      "error-render-failed en errors.auth.email_taken.message",
    );
  });

  it("runs from the CLI and warns without a registry", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const sources = project(catalog(GOOD));
    const io = {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stderr.push(message),
      createProvider: () => sources,
    };
    expect(await runCli(["check", "--render-errors"], io)).toBe(0);
    await sources.writeFile(
      "typedintl.config.json",
      JSON.stringify({ ...CONFIG, errors: undefined }),
    );
    await runCli(["check", "--render-errors"], io);
    expect(stderr.join("\n")).toContain("--render-errors needs errors.registry in the config.");
  });

  it("synthesizes a sample for every param type", () => {
    const enums = { unit: ["items"] };
    expect(
      Object.fromEntries(
        [
          "integer",
          "number",
          "string",
          "boolean",
          "datetime",
          "date",
          "duration_seconds",
          "money",
          "bytes",
          "currency",
        ].map((type) => [type, sampleParam({ type }, enums)]),
      ),
    ).toEqual({
      integer: 3,
      number: 2.5,
      string: "sample",
      boolean: true,
      datetime: "2026-09-30T16:59:59Z",
      date: "2026-09-30",
      duration_seconds: 90,
      money: { amountMinor: 123_456, currency: "USD" },
      bytes: 1_048_576,
      currency: "USD",
    });
    expect(sampleParam({ type: "enum", enum: "unit" }, enums)).toBe("items");
    expect(
      sampleParam(
        { type: "list", of: { type: "object", fields: { id: { type: "string" } } } },
        enums,
      ),
    ).toEqual([{ id: "sample" }, { id: "sample" }]);
  });
});

describe("generic copy, title params and action parity", () => {
  it("reports missing generic copy in the default locale", async () => {
    const result = await checkProject(project(catalog(GOOD, ""), catalog(GOOD, "")), CONFIG);
    expect(rulesOf(result.diagnostics)).toEqual([
      "error-generic-missing de errors.generic.client.message",
      "error-generic-missing en errors.generic.client.message",
      "error-generic-missing de errors.generic.server.message",
      "error-generic-missing en errors.generic.server.message",
      "error-generic-missing de errors.generic.network.message",
      "error-generic-missing en errors.generic.network.message",
      "error-generic-missing de errors.support",
      "error-generic-missing en errors.support",
    ]);
  });

  it("reports titles and actions with placeholders", async () => {
    const withParams = GOOD.replace('title: "Email taken"', 'title: "{email} taken"').replace(
      'action: "Sign in"',
      'action: "Sign in as {email}"',
    );
    const result = await checkProject(project(catalog(withParams), catalog(GOOD)), CONFIG);
    expect(rulesOf(result.diagnostics)).toEqual(
      expect.arrayContaining([
        "error-title-has-params en errors.auth.email_taken.title",
        "error-title-has-params en errors.auth.email_taken.action",
      ]),
    );
  });

  it("reports an action that exists only outside the default locale", async () => {
    const noAction = GOOD.replace(', action: "Sign in"', "");
    const result = await checkProject(project(catalog(noAction), catalog(GOOD)), CONFIG);
    expect(rulesOf(result.diagnostics)).toEqual(
      expect.arrayContaining(["error-action-parity de errors.auth.email_taken.action"]),
    );
  });
});
