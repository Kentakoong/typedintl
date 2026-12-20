import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import { diffRegistries } from "../../src/contract/diff.js";
import { registryHash } from "../../src/contract/registry-hash.js";
import { errorContractSettings, parseCliConfig } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

/** A server registry plus what the client fills in (context params). */
const CORE = {
  name: "core-api",
  version: "1.0.0",
  domains: ["cart", "seats"],
  enums: { step: ["about", "payment"] },
  context: { productName: { type: "string" }, seatLimit: { type: "integer" } },
  codes: {
    "cart.stale": { status: 409 },
    "cart.step_missing": { status: 422, params: { step: { type: "enum", enum: "step" } } },
    "seats.full": { status: 409, params: { taken: { type: "integer" } } },
  },
};

/**
 * A second API's registry, whose messages share the shared namespace. Its generic copy there uses
 * `{productName}`, so this client fills it in too.
 */
const BILLING = {
  name: "billing-api",
  version: "2.0.0",
  domains: ["invoice"],
  context: { productName: { type: "string" } },
  codes: { "invoice.overdue": { status: 402, params: { days: { type: "integer" } } } },
};

const errorsCatalog = (lang: "en" | "de"): string =>
  lang === "en"
    ? `export default {
  cart: { stale: { message: "{productName} changed this cart. Reload the page.", title: "Changed in {productName}" } },
  seats: { full: { message: "{taken} of {seatLimit, plural, one {# seat} other {# seats}} taken." } },
};`
    : `export default {
  cart: { stale: { message: "{productName} hat den Warenkorb geändert.", title: "Geändert in {productName}" } },
  seats: { full: { message: "{taken} von {seatLimit, plural, one {# Platz} other {# Plätzen}} belegt." } },
};`;

const sharedCatalog = (lang: "en" | "de"): string =>
  lang === "en"
    ? `export default {
  cart: { step_missing: { message: "Finish the {step} step first." } },
  invoice: { overdue: { message: "Overdue by {days} days." } },
  enums: { step: { about: "About", payment: "Payment" } },
  generic: { client: { message: "{productName} could not do that." }, server: { message: "Trouble." }, network: { message: "Offline." } },
  support: "Error ID: {id}",
};`
    : `export default {
  cart: { step_missing: { message: "Erst den Schritt {step} abschließen." } },
  invoice: { overdue: { message: "{days} Tage überfällig." } },
  enums: { step: { about: "Über", payment: "Zahlung" } },
  generic: { client: { message: "{productName} konnte das nicht." }, server: { message: "Fehler." }, network: { message: "Offline." } },
  support: "Fehler-ID: {id}",
};`;

const CONFIG = {
  locales: ["en", "de"],
  catalogs: "locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
  errors: [
    { registry: "core.registry.json", namespace: ["errors", "shared"] },
    { registry: "billing.registry.json", namespace: "shared" },
  ],
};

function project(files: Record<string, string> = {}) {
  return createMemorySourceProvider({
    "core.registry.json": JSON.stringify(CORE),
    "billing.registry.json": JSON.stringify(BILLING),
    "locales/en/errors.ts": errorsCatalog("en"),
    "locales/de/errors.ts": errorsCatalog("de"),
    "locales/en/shared.ts": sharedCatalog("en"),
    "locales/de/shared.ts": sharedCatalog("de"),
    "src/app.ts": "export const app = 1;",
    ...files,
  });
}

const rulesOf = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((diagnostic) =>
    `${diagnostic.rule} ${diagnostic.locale ?? ""} ${diagnostic.key ?? ""}`.trim(),
  );

describe("errors config", () => {
  it("takes one registry or several, each with one namespace or several", () => {
    expect(errorContractSettings(parseCliConfig(CONFIG).errors)).toEqual([
      { registry: "core.registry.json", namespaces: ["errors", "shared"] },
      { registry: "billing.registry.json", namespaces: ["shared"] },
    ]);
    expect(
      errorContractSettings(parseCliConfig({ errors: { registry: "a.json" } }).errors),
    ).toEqual([{ registry: "a.json", namespaces: ["errors"] }]);
    expect(errorContractSettings(parseCliConfig({ errors: { namespace: "x" } }).errors)).toEqual(
      [],
    );
    expect(() => parseCliConfig({ errors: [{ namespace: "x" }] })).toThrow(/registry/u);
    expect(() => parseCliConfig({ errors: { registry: "a.json", namespace: [] } })).toThrow(
      /at least one namespace/u,
    );
  });
});

describe("check with context params, several namespaces and several registries", () => {
  it("passes messages spread over namespaces that use context params", async () => {
    const result = await checkProject(project(), CONFIG);
    expect(rulesOf(result.diagnostics)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("reports a message missing from every namespace under the first one", async () => {
    const result = await checkProject(
      project({ "locales/en/shared.ts": sharedCatalog("en").replace(/  cart: [^\n]*\n/u, "") }),
      CONFIG,
    );
    expect(rulesOf(result.diagnostics)).toContain(
      "error-message-missing en errors.cart.step_missing.message",
    );
  });

  it("reports a key a later namespace repeats (never shown), in any locale, and one no registry knows", async () => {
    const result = await checkProject(
      project({
        "locales/en/shared.ts": sharedCatalog("en").replace(
          "  enums:",
          '  seats: { full: { message: "Full." } },\n  wallet: { empty: { message: "Empty." } },\n  enums:',
        ),
        // Only German repeats this one; an empty earlier message does not hide a later one.
        "locales/de/shared.ts": sharedCatalog("de").replace(
          "  enums:",
          '  cart: { stale: { message: "Geändert." }, step_missing: { message: "Erst {step}." } },\n  enums:',
        ),
        "locales/de/errors.ts": errorsCatalog("de").replace("  seats:", "  cart2: {},\n  seats:"),
      }),
      CONFIG,
    );
    const orphans = result.diagnostics.filter(
      (diagnostic) => diagnostic.rule === "error-message-orphan",
    );
    expect(
      orphans.map((diagnostic) => `${diagnostic.locale ?? ""} ${diagnostic.key ?? ""}`).toSorted(),
    ).toEqual([
      "de shared.cart.stale.message",
      "en shared.seats.full.message",
      "en shared.wallet.empty.message",
    ]);
    expect(orphans.find((d) => d.key === "shared.seats.full.message")?.message).toContain(
      '"errors.seats.full.message" comes first',
    );
    expect(orphans.find((d) => d.key === "shared.wallet.empty.message")?.message).toContain(
      '"wallet.empty"',
    );
  });

  it("counts an empty message as missing, as the client does, and asks for generic copy once", async () => {
    const result = await checkProject(
      project({
        "locales/en/errors.ts": errorsCatalog("en").replace(
          'message: "{taken} of',
          'message: "", other: "{taken} of',
        ),
        "locales/en/shared.ts": sharedCatalog("en").replace(/  generic: [^\n]*\n/u, ""),
      }),
      {
        ...CONFIG,
        errors: [
          { registry: "core.registry.json", namespace: ["shared", "errors"] },
          { registry: "billing.registry.json", namespace: "shared" },
        ],
      },
    );
    const rules = rulesOf(result.diagnostics);
    // Reported under the first namespace of the list.
    expect(rules).toContain("error-message-missing en shared.seats.full.message");
    // Both registries read their generic copy from `shared`: one report per key.
    expect(
      rules.filter((rule) => rule === "error-generic-missing en shared.generic.client.message"),
    ).toHaveLength(1);
  });

  it("checks context params by type, and lets titles use them but no code param", async () => {
    const result = await checkProject(
      project({
        "locales/en/errors.ts": `export default {
  cart: { stale: { message: "{productName, plural, other {#}} changed.", title: "{seatLimit} left" } },
  seats: { full: { message: "{taken} taken.", title: "{taken} taken" } },
};`,
      }),
      CONFIG,
    );
    expect(rulesOf(result.diagnostics)).toEqual(
      expect.arrayContaining([
        "error-param-type-mismatch en errors.cart.stale.message",
        "error-title-has-params en errors.seats.full.title",
      ]),
    );
    expect(rulesOf(result.diagnostics)).not.toContain(
      "error-title-has-params en errors.cart.stale.title",
    );
    expect(rulesOf(result.diagnostics)).not.toContain(
      "error-param-undeclared en errors.cart.stale.message",
    );
  });

  it("does not let a registry without context params use them", async () => {
    const result = await checkProject(
      project({
        "locales/en/shared.ts": sharedCatalog("en").replace(
          "Overdue by {days} days.",
          "{seatLimit}: {days} days.",
        ),
      }),
      CONFIG,
    );
    expect(rulesOf(result.diagnostics)).toContain(
      "error-param-undeclared en shared.invoice.overdue.message",
    );
  });

  it("renders every code with sample context values", async () => {
    const result = await checkProject(project(), CONFIG, { renderErrors: true });
    expect(
      result.diagnostics.filter((diagnostic) => diagnostic.rule === "error-render-failed"),
    ).toEqual([]);
  });
});

describe("context params in the contract", () => {
  it("are client changes in a diff, outside the version bump check", () => {
    const before = { ...CORE, codes: { "cart.stale": { status: 409 } } };
    const after = {
      ...before,
      context: { productName: { type: "integer" }, launchedOn: { type: "date" } },
    };
    const diff = diffRegistries(before, after);
    expect(diff.changes.map((change) => [change.class, change.path])).toEqual([
      ["client", "context.launchedOn"],
      ["client", "context.productName"],
      ["client", "context.seatLimit"],
    ]);
    expect(diff.level).toBe("none");
    expect(diff.bumpOk).toBe(true);
  });

  it("are not part of the contract hash", () => {
    const { context: _context, ...server } = CORE;
    const documented = {
      ...CORE,
      context: { ...CORE.context, productName: { type: "string", description: "Shown name" } },
    };
    expect(registryHash(CORE)).toBe(registryHash(server));
    expect(registryHash(documented)).toBe(registryHash(server));
  });
});

const scan = (source: string): string[] =>
  scanSourceFile("src/schema.ts", `import { z } from "zod";\n${source}`).zodCheckParams.map(
    (finding) => `${finding.check}:${finding.line}`,
  );

/** `zod-check-params` findings of a source file, with its own imports. */
const scanWith = (source: string): string[] =>
  scanSourceFile("src/schema.ts", source).zodCheckParams.map(
    (finding) => `${finding.check}:${finding.line}`,
  );

describe("zod-check-params", () => {
  it("reports params given to a built-in check or a z.* schema, which zod drops", () => {
    expect(scan('z.string().max(5, { error: "too.long", params: { max: 5 } });')).toEqual([
      "max:2",
    ]);
    expect(
      scan(
        "z.array(z.string())\n  .min(1, { error: E, params: { min: 1 } })\n  .length(2, { params: { n: 2 }, error: E });",
      ),
    ).toEqual(["length:4", "min:3"]);
    expect(scan('z.string().startsWith("a", { params: { prefix: "a" } });')).toEqual([
      "startsWith:2",
    ]);
    expect(scan("z.email({ params: { a: 1 } }); z.string({ params });")).toEqual([
      "z.email:2",
      "z.string:2",
    ]);
    expect(scan("z.string().check(z.maxLength(3, { params: { max: 3 } }));")).toEqual([
      "z.maxLength:2",
    ]);
  });

  it("follows zod imported under another name, and functions imported by name", () => {
    expect(
      scanWith(
        'import * as zod from "zod";\nzod.email({ params: { a: 1 } });\nzod.custom(() => true, { params });',
      ),
    ).toEqual(["z.email:2"]);
    expect(scanWith('import { z as v } from "zod/v4";\nv.string({ params: { a: 1 } });')).toEqual([
      "z.string:2",
    ]);
    expect(
      scanWith(
        'import { email, minLength, refine as keep } from "zod/mini";\nemail({ params: { a: 1 } });\nminLength(3, { params });\nkeep(() => true, { params });',
      ),
    ).toEqual(["z.email:2", "z.minLength:3"]);
    // A function of another module with the same name is not zod's.
    expect(scanWith('import { email } from "./mail";\nemail({ params: { a: 1 } });')).toEqual([]);
  });

  it("leaves custom checks, encoded messages and other calls alone", () => {
    expect(
      scan(
        [
          'z.string().refine((v) => v.length < 3, { error: "x", params: { max: 3 } });',
          "z.custom(() => false, { params: { a: 1 } });",
          'z.number().superRefine((v, ctx) => ctx.addIssue({ code: "custom", params: { a: 1 } }));',
          'z.string().max(5, { error: msg("too.long", { max: 5 }) });',
          "Math.max(0, Math.min(params.limit, 3));",
          "z.string().min(1, { error: params.required });",
          "z.string().max(5, { ...options });",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads no data passed to the function forms of parse, encode, default and catch", () => {
    const data = 'route, { params: { id: "1" }, query: {} }';
    const calls = [
      "parse",
      "safeParse",
      "parseAsync",
      "safeParseAsync",
      "encode",
      "decode",
      "encodeAsync",
      "decodeAsync",
      "safeEncode",
      "safeDecode",
      "safeEncodeAsync",
      "safeDecodeAsync",
      "_default",
      "prefault",
      "catch",
    ].map((name) => `z.${name}(${data});`);
    expect(scan(calls.join("\n"))).toEqual([]);
    expect(scanWith(`import { parse } from "zod/mini";\nparse(${data});`)).toEqual([]);
    // Options of a schema are still read.
    expect(scan("z.string({ params: { a: 1 } }); z.parse(route, { params });")).toEqual([
      "z.string:2",
    ]);
  });

  it("reads a schema's options, never a shape or value with a params field", () => {
    expect(
      scan(
        [
          "export const route = z.object({ params: z.object({ id: z.string() }), query: z.object({}) });",
          "export const strict = z.strictObject({ params: z.record(z.string(), z.string()) });",
          "z.looseObject({ params }); z.interface({ params: z.string() });",
          'z.enum({ params: "params" }); z.nativeEnum({ params: 1 });',
          "z.extend(base, { params: z.string() }); z.pick(base, { params: true });",
          "z.partial(base, { params: true }); z.omit(base, { params: true });",
        ].join("\n"),
      ),
    ).toEqual([]);
    // The options after a shape are still read.
    expect(scan("z.object({ params: z.string() }, { params: { a: 1 } });")).toEqual(["z.object:2"]);
    expect(scanWith('import { object } from "zod/mini";\nobject({ params: object({}) });')).toEqual(
      [],
    );
  });

  it("reads only calls on a zod schema, not a method of the same name on another object", () => {
    expect(
      scan(
        [
          "api.max(10, { params: { a: 1 } });",
          "range.min(0, { params });",
          "builder.string({ params: { a: 1 } }).email({ params });",
        ].join("\n"),
      ),
    ).toEqual([]);
    // A schema held in a name, or read off one, is still zod's.
    expect(
      scan(
        [
          "const name = z.string().trim();",
          "name.max(5, { params: { max: 5 } });",
          "const form = z.object({ name });",
          "form.shape.name.min(1, { params });",
        ].join("\n"),
      ),
    ).toEqual(["max:3", "min:5"]);
  });

  it("is a warning of check, off like any rule", async () => {
    const sources = createMemorySourceProvider({
      "locales/en/common.ts": "export default { hi: 'Hi' };",
      "src/schema.ts":
        'import { z } from "zod";\nexport const s = z.string().max(5, { params: { max: 5 } });',
    });
    const config = {
      locales: ["en"],
      catalogs: "locales/{locale}/{namespace}.ts",
      include: ["src/**/*.ts"],
    };
    const result = await checkProject(sources, config);
    expect(
      result.diagnostics.filter((diagnostic) => diagnostic.rule === "zod-check-params"),
    ).toEqual([expect.objectContaining({ severity: "warning", file: "src/schema.ts", line: 2 })]);
    const off = await checkProject(sources, { ...config, rules: { "zod-check-params": "off" } });
    expect(off.diagnostics.some((diagnostic) => diagnostic.rule === "zod-check-params")).toBe(
      false,
    );
  });
});
