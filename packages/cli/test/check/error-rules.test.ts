import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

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
import { errorMessages } from "@typedintl/core/errors";
export const errors = errorMessages(apiErrors)({
  auth: { email_taken: { message: "{email} is already registered.", title: "Email taken" } },
  credits: { insufficient: { message: "You need {required, plural, one {# credit} other {# credits}}." } },
  enums: { unit: { items: "items", boxes: "boxes" } },
  generic: { client: { message: "Check and try again." }, server: { message: "Something went wrong." }, network: { message: "Offline." } },
  support: "Error ID: {id}",
});
`;

const DE = `
export const errors = {
  auth: { email_taken: { message: "{email} ist bereits registriert.", title: "E-Mail vergeben" } },
  credits: { insufficient: { message: "Du brauchst {required, plural, one {# Guthaben} other {# Guthaben}}." } },
  enums: { unit: { items: "Stück", boxes: "Kisten" } },
  generic: { client: { message: "Prüfe die Eingaben." }, server: { message: "Fehler bei uns." }, network: { message: "Offline." } },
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
        "error-message-orphan en errors.credits.gone.message",
        "error-message-orphan en errors.auth.email_taken.cta",
        "error-param-undeclared en errors.auth.email_taken.message",
        "error-param-optional-in-message de errors.credits.insufficient.message",
      ]),
    );
    // No English message prints {unit}: English needs no label for it.
    expect(rulesOf(result.diagnostics)).not.toContain(
      "error-enum-label-missing en errors.enums.unit.boxes",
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

const typedCatalog = (ok: string, bad: string): string => `export const errors = {
  billing: { ok: { message: ${JSON.stringify(ok)} }, bad: { message: ${JSON.stringify(bad)} } },
  enums: { tier: { free: "Free", pro: "Pro" } },
  generic: { client: { message: "c" }, server: { message: "s" }, network: { message: "n" } },
  support: "{id}",
};
`;

describe("error-param-type-mismatch", () => {
  const TYPED = {
    name: "typed-api",
    version: "1.0.0",
    domains: ["billing"],
    enums: { tier: ["free", "pro"] },
    codes: {
      "billing.ok": {
        status: 400,
        params: {
          n: { type: "integer" },
          x: { type: "number" },
          s: { type: "string" },
          b: { type: "boolean" },
          tier: { type: "enum", enum: "tier" },
          total: { type: "money" },
          at: { type: "datetime" },
        },
      },
      "billing.bad": {
        status: 400,
        params: {
          total: { type: "money" },
          at: { type: "datetime" },
          on: { type: "date" },
          s: { type: "string" },
          n: { type: "integer" },
          b: { type: "boolean" },
          flag: { type: "boolean" },
          tier: { type: "enum", enum: "tier" },
          size: { type: "bytes" },
        },
      },
    },
  };
  const OK =
    "{n} {n, number} {n, plural, one {#} other {#}} {n, selectordinal, other {#}} {x, number}" +
    " {s} {s, select, a {A} other {O}} {b, select, true {Y} false {N} other {?}} {tier} {total} {at}";
  const BAD =
    "{total, number} {at, date} {on, time} {s, plural, other {#}} {n, date}" +
    " {flag} {b, select, yes {Y} other {N}} {tier, select, gold {F} other {P}} {size, number}";
  const config = { ...CONFIG, locales: ["en"] };
  const check = (ok: string, bad: string) =>
    checkProject(
      createMemorySourceProvider({
        "errors.registry.json": JSON.stringify(TYPED),
        "locales/en/errors.ts": typedCatalog(ok, bad),
        "src/app.ts": "export const app = 1;",
      }),
      config,
    );

  it("checks each ICU argument against its declared param type", async () => {
    const result = await check(OK, BAD);
    const mismatches = result.diagnostics.filter((d) => d.rule === "error-param-type-mismatch");
    expect(mismatches.every((d) => d.key === "errors.billing.bad.message")).toBe(true);
    expect(mismatches.map((d) => d.message)).toEqual([
      `"errors.billing.bad.message" (en): {total} is a money param, passed to messages as a formatted string: use {total}, not {total, number}.`,
      `"errors.billing.bad.message" (en): {at} is a datetime param, passed to messages as a formatted string: use {at}, not {at, date}.`,
      `"errors.billing.bad.message" (en): {on} is a date param, passed to messages as a formatted string: use {on}, not {on, time}.`,
      `"errors.billing.bad.message" (en): {s} is a string param: use {s} or select, not {s, plural}.`,
      `"errors.billing.bad.message" (en): {n} is an integer param: use {n}, {n, number}, plural or selectordinal, not {n, date}.`,
      `"errors.billing.bad.message" (en) uses {flag} but boolean params arrive as "true" | "false": write {flag, select, true {…} false {…} other {…}}.`,
      `"errors.billing.bad.message" (en): {b} is a boolean param: use a select over true, false and other, not the case(s) yes.`,
      `"errors.billing.bad.message" (en): {tier} is an enum param: a select over it takes the values of enum "tier" and other, not the case(s) gold.`,
      `"errors.billing.bad.message" (en): {size} is a bytes param, passed to messages as a formatted string: use {size}, not {size, number}.`,
    ]);
    expect(mismatches[0]?.severity).toBe("error");
    expect(mismatches[0]?.file).toBe("locales/en/errors.ts");
  });

  it("explains why select does not fit a number param", async () => {
    const result = await check(OK, "{total} {at} {on} {s} {n, select, 0 {none} other {some}}");
    const mismatches = result.diagnostics.filter((d) => d.rule === "error-param-type-mismatch");
    expect(mismatches.map((d) => d.message)).toEqual([
      `"errors.billing.bad.message" (en): {n} is an integer param: select matches strings, so a number only ever reaches "other". Use plural (exact cases such as =0) or selectordinal, or {n}.`,
    ]);
  });

  it("passes messages that format every param as its type allows", async () => {
    const result = await check(OK, "{total} {at} {on} {s} {n} {b, select, true {Y} other {N}}");
    expect(result.diagnostics.filter((d) => d.rule === "error-param-type-mismatch")).toEqual([]);
  });
});

const catalog = (entries: {
  readonly trial?: string;
  readonly inUse?: string;
  readonly kind?: string;
  readonly enums?: string;
  readonly generic?: string;
}): string => `export const errors = {
  trial: { unavailable: { message: ${JSON.stringify(entries.trial ?? "{reason, select, expired {Ended.} used {Used.} other {Unavailable.}}")} } },
  template: {
    in_use: { message: ${JSON.stringify(entries.inUse ?? "{courses} {coursesCount, plural, one {uses} other {use}} this.")} },
    steps: { message: "Finish {steps}." },
    kind: { message: ${JSON.stringify(entries.kind ?? "{kind, select, a {A} other {B}}")} },
  },
  enums: { ${entries.enums ?? `step: { about: "About", payment: "Payment" }`} },
  generic: { ${entries.generic ?? `client: { message: "c" }, server: { message: "s" }, network: { message: "n" }`} },
  support: "{id}",
};
`;
const errorRules = (diagnostics: readonly Diagnostic[]): Diagnostic[] =>
  diagnostics.filter((d) => d.rule.startsWith("error-"));

describe("enum params, list counts and labels", () => {
  const REG = {
    name: "school-api",
    version: "1.0.0",
    domains: ["trial", "template"],
    enums: { reason: ["expired", "used"], step: ["about", "payment"], kind: ["a", "b"] },
    codes: {
      "trial.unavailable": { status: 422, params: { reason: { type: "enum", enum: "reason" } } },
      "template.in_use": {
        status: 409,
        params: {
          courses: { type: "list", of: { type: "string" } },
          tags: { type: "list", of: { type: "string" }, optional: true },
          total: { type: "integer" },
        },
      },
      "template.steps": {
        status: 422,
        params: { steps: { type: "list", of: { type: "enum", enum: "step" } } },
      },
      "template.kind": { status: 422, params: { kind: { type: "enum", enum: "kind" } } },
    },
  };
  const check = (en: string, th = en) =>
    checkProject(
      createMemorySourceProvider({
        "errors.registry.json": JSON.stringify(REG),
        "locales/en/errors.ts": en,
        "locales/th/errors.ts": th,
        "src/app.ts": "export const app = 1;",
      }),
      { ...CONFIG, locales: ["en", "th"] },
    );
  it("allows a select over an enum's values, a list count, and labels only for printed enums", async () => {
    const result = await check(catalog({}));
    expect(errorRules(result.diagnostics)).toEqual([]);
  });

  it("refuses select cases that are not values of the enum, and printing and selecting at once", async () => {
    const result = await check(
      catalog({
        trial: "{reason, select, expired {Ended.} gone {Gone.} other {Unavailable.}}",
        kind: "{kind, select, a {A} other {B: {kind}}}",
        enums: `step: { about: "About", payment: "Payment" }, kind: { a: "A", b: "B" }`,
      }),
    );
    expect(errorRules(result.diagnostics).map((d) => `${d.locale ?? ""} ${d.message}`)).toEqual([
      `en "errors.template.kind.message" (en): {kind} is an enum param both printed and selected on: a select sees its wire value and printing it shows its label, so do one.`,
      `en "errors.trial.unavailable.message" (en): {reason} is an enum param: a select over it takes the values of enum "reason" and other, not the case(s) gone.`,
      `th "errors.template.kind.message" (th): {kind} is an enum param both printed and selected on: a select sees its wire value and printing it shows its label, so do one.`,
      `th "errors.trial.unavailable.message" (th): {reason} is an enum param: a select over it takes the values of enum "reason" and other, not the case(s) gone.`,
    ]);
  });

  it("requires labels in each locale whose messages print the enum, a list of it included", async () => {
    const printed = catalog({ kind: "Kind {kind}.", enums: `step: { about: "About" }` });
    const selected = catalog({ enums: `step: { about: "About" }` });
    const result = await check(selected, printed);
    expect(rulesOf(errorRules(result.diagnostics))).toEqual([
      "error-enum-label-missing th errors.enums.kind.a",
      "error-enum-label-missing th errors.enums.kind.b",
      "error-enum-label-missing en errors.enums.step.payment",
      "error-enum-label-missing th errors.enums.step.payment",
    ]);
  });

  it("checks a list count as a number and follows the list's optionality", async () => {
    const result = await check(
      catalog({
        inUse:
          "{courses} {coursesCount, select, other {x}} {tagsCount, number} {totalCount, number}",
      }),
    );
    const en = errorRules(result.diagnostics).filter((d) => d.locale === "en");
    expect(en.map((d) => d.rule)).toEqual([
      "error-param-type-mismatch",
      "error-param-optional-in-message",
      "error-param-undeclared",
    ]);
    expect(en[0]?.message).toContain(`{coursesCount} is an integer param: select matches strings`);
    expect(en[1]?.message).toContain(`optional param {tagsCount}`);
    expect(en[2]?.message).toContain(`{totalCount}, which is not a param`);
    expect(errorRules(result.diagnostics).filter((d) => d.locale === "th")).toHaveLength(3);
  });
});

describe("generic copy by status", () => {
  const REG = {
    name: "school-api",
    version: "1.0.0",
    domains: ["trial", "template"],
    enums: {
      reason: ["expired", "used"],
      step: ["about", "payment"],
      kind: ["a", "b"],
      theme: ["dark", "light"],
    },
    context: { unsavedWork: { type: "boolean" }, theme: { type: "enum", enum: "theme" } },
    codes: {
      "trial.unavailable": { status: 422, params: { reason: { type: "enum", enum: "reason" } } },
      "template.in_use": {
        status: 409,
        params: { courses: { type: "list", of: { type: "string" } }, total: { type: "integer" } },
      },
      "template.steps": {
        status: 422,
        params: { steps: { type: "list", of: { type: "enum", enum: "step" } } },
      },
      "template.kind": { status: 422, params: { kind: { type: "enum", enum: "kind" } } },
    },
  };
  const check = (generic: string) =>
    checkProject(
      createMemorySourceProvider({
        "errors.registry.json": JSON.stringify(REG),
        "locales/en/errors.ts": catalog({ generic }),
        "src/app.ts": "export const app = 1;",
      }),
      { ...CONFIG, locales: ["en"] },
    );
  const CLASSES = `client: { title: "Not processed", message: "c" }, server: { message: "s" }, network: { message: "n" }`;

  it("takes a title and a message per status class and 4xx/5xx status, with context params", async () => {
    const result = await check(
      `${CLASSES}, 404: { title: "Not found", message: "Gone." }, 409: { message: "{unsavedWork, select, true {Save first.} other {Reload.}}" }`,
    );
    expect(errorRules(result.diagnostics)).toEqual([]);
  });

  it("reports the old string form, keys that are no class or status, and code params", async () => {
    const result = await check(
      `client: "c", server: { message: "s" }, network: { message: "n" }, teapot: { message: "t" }, 404: { title: "Gone {total}", message: "Gone." }`,
    );
    expect(rulesOf(errorRules(result.diagnostics))).toEqual([
      "error-message-orphan en errors.generic.client",
      "error-message-orphan en errors.generic.teapot.message",
      "error-generic-missing en errors.generic.client.message",
      "error-title-has-params en errors.generic.404.title",
    ]);
    expect(errorRules(result.diagnostics)[0]?.message).toBe(
      `"errors.generic.client" is generic copy in the 0.5 string form: move it to "errors.generic.client.message".`,
    );
  });

  it("reports a select case a boolean or enum context param cannot take, as the types do", async () => {
    const result = await check(
      `${CLASSES}, 409: { message: "{unsavedWork, select, maybe {Maybe.} other {Reload.}}" }, 410: { title: "{theme, select, dark {Dark} bogus {Bogus} other {Gone}}", message: "{theme, select, dark {Gone.} light {Gone!} other {Gone?}}" }`,
    );
    expect(rulesOf(errorRules(result.diagnostics))).toEqual([
      "error-param-type-mismatch en errors.generic.409.message",
      "error-param-type-mismatch en errors.generic.410.title",
    ]);
    expect(errorRules(result.diagnostics).map((d) => d.message)).toEqual([
      `"errors.generic.409.message" (en): {unsavedWork} is a boolean param: use a select over true, false and other, not the case(s) maybe.`,
      `"errors.generic.410.title" (en): {theme} is an enum param: a select over it takes the values of enum "theme" and other, not the case(s) bogus.`,
    ]);
  });
  it("reports a boolean context param printed as {flag}, worded as the types word it", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "errors.registry.json": JSON.stringify(REG),
        "locales/en/errors.ts": catalog({
          generic: `${CLASSES}, 409: { message: "Unsaved: {unsavedWork}" }`,
        }).replace(
          'steps: { message: "Finish {steps}." },',
          'steps: { message: "Finish {steps}.", title: "Unsaved: {unsavedWork}" },',
        ),
        "src/app.ts": "export const app = 1;",
      }),
      { ...CONFIG, locales: ["en"] },
    );
    const write = "write {unsavedWork, select, true {…} false {…} other {…}}.";
    expect(errorRules(result.diagnostics).map((d) => d.message)).toEqual([
      `"errors.generic.409.message" (en) uses {unsavedWork} but boolean params arrive as "true" | "false": ${write}`,
      `"errors.template.steps.title" (en) uses {unsavedWork} but boolean params arrive as "true" | "false": ${write}`,
    ]);
  });

  it("reports a select case a context param cannot take in a code's title or action", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "errors.registry.json": JSON.stringify(REG),
        "locales/en/errors.ts": catalog({ generic: CLASSES }).replace(
          'steps: { message: "Finish {steps}." },',
          `steps: { message: "Finish {steps}.", title: "{unsavedWork, select, ture {Saved} other {Steps}}", action: "{theme, select, dark {Dim} light {Light} other {Open}}" },`,
        ),
        "src/app.ts": "export const app = 1;",
      }),
      { ...CONFIG, locales: ["en"] },
    );
    expect(errorRules(result.diagnostics).map((d) => d.message)).toEqual([
      `"errors.template.steps.title" (en): {unsavedWork} is a boolean param: use a select over true, false and other, not the case(s) ture.`,
    ]);
  });

  it("reports a select case a context param cannot take in the support text", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "errors.registry.json": JSON.stringify(REG),
        "locales/en/errors.ts": catalog({ generic: CLASSES }).replace(
          'support: "{id}",',
          'support: "{theme, select, dark {Ref} bogus {Bogus} other {Error ID}}: {id}",',
        ),
        "src/app.ts": "export const app = 1;",
      }),
      { ...CONFIG, locales: ["en"] },
    );
    expect(errorRules(result.diagnostics).map((d) => d.message)).toEqual([
      `"errors.support" (en): {theme} is an enum param: a select over it takes the values of enum "theme" and other, not the case(s) bogus.`,
    ]);
  });
});
