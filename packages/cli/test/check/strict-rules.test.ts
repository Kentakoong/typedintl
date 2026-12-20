import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile } from "../../src/check/scanner.js";
import { runCli } from "../../src/cli.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { CheckRuleId, Diagnostic } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

const zodTexts = (source: string, file = "src/schema.ts"): string[] =>
  scanSourceFile(file, source).zodMessages.map((finding) => finding.text);

const escapes = (source: string, file = "src/page.tsx"): string[] =>
  scanSourceFile(file, source).translatorEscapes.map(
    (finding) => `${finding.name}@${finding.line}:${finding.column}`,
  );

describe("hardcoded-zod-message (scanner)", () => {
  it("finds literal messages in zod's message slots", () => {
    const source = [
      'const a = z.string().min(1, "Required");',
      'const b = z.string().max(10, { message: "Too long for a title" });',
      'const c = z.string().refine((v) => v !== "x", { error: "Pick another value" });',
      'const d = z.object({}).superRefine((v, ctx) => ctx.addIssue({ code: "custom", message: "Dates overlap" }));',
      'const e = z.string({ error: "Name is required" });',
      "const f = z.email(`Enter an email address`);",
      'const g = z.string().regex(/^\\d+$/, "กรุณากรอกตัวเลข");',
    ].join("\n");
    expect(zodTexts(source)).toEqual([
      "Required",
      "Too long for a title",
      "Pick another value",
      "Dates overlap",
      "Name is required",
      "Enter an email address",
      "กรุณากรอกตัวเลข",
    ]);
  });

  it("leaves keys, codes, values, msg() and string methods alone", () => {
    const source = [
      'const a = z.string().min(1, "errors.required");',
      'const b = z.string().min(1, { message: "too_short" });',
      'const c = z.string().min(1, { message: msg("errors.required") });',
      'const d = z.string().default("Untitled course");',
      'const e = title.includes("hello world");',
      'const f = z.literal("Draft version");',
      "// typedintl-ignore-next-line",
      'const g = z.string().min(1, "Required");',
    ].join("\n");
    expect(zodTexts(source)).toEqual([]);
  });

  it("skips test files", () => {
    expect(zodTexts('z.string().min(1, "Required");', "src/schema.test.ts")).toEqual([]);
  });
});

describe("translator-escape (scanner)", () => {
  it("reports a translator passed on as a value", () => {
    const source = [
      'const t = useTranslations("auth");',
      "format(t);",
      "const el = <Field t={t} />;",
      "const box = { t, other: t };",
      "const list = [t];",
      "const pick = ok ? t : fallback;",
      "const get = () => t;",
      "function f() { return t; }",
    ].join("\n");
    expect(escapes(source)).toEqual([
      "t@2:8",
      "t@3:22",
      "t@4:15",
      "t@4:25",
      "t@5:15",
      "t@6:19",
      "t@7:19",
      "t@8:23",
    ]);
  });

  it("allows calls, members, aliases and React dependency arrays", () => {
    const source = [
      'const t = useTranslations("auth");',
      "const { t: tr } = useTranslation();",
      't("title"); t.rich("terms", {}); t.scope("form")("label"); tr("x");',
      "const alias = t;",
      'const label = useMemo(() => t("title"), [t]);',
      "useEffect(() => {}, [locale, tr]);",
      "// typedintl-ignore-next-line",
      "format(t);",
      // A plain `t` with no translator binding is not tracked.
      "helper(other);",
    ].join("\n");
    expect(escapes(source)).toEqual([]);
  });

  it("allows a translator passed to typedintl's own form helpers", () => {
    const source = [
      'import { createFormErrorFormatter, createZodV4ErrorMap as errorMap } from "@typedintl/core/forms";',
      'import { formatError } from "./not-typedintl";',
      'const t = useTranslations("auth");',
      "const translate = createFormErrorFormatter(t, formErrorOptions);",
      "const map = errorMap({ t, prefix: 'v' });",
      "const scoped = createFormErrorFormatter(t.scope('form'));",
      "formatError(issue, t);",
      "function local(t) { return createFormErrorFormatter(t); }",
      "{ const createFormErrorFormatter = (x) => x; createFormErrorFormatter(t); }",
      'const tShared = useTranslations("shared");',
      "const both = createFormErrorFormatter([t, tShared], formErrorOptions);",
      "send([t]);",
    ].join("\n");
    // A helper of another module, a local that shadows the import, and a list passed elsewhere
    // still count.
    expect(escapes(source)).toEqual(["t@7:20", "t@9:71", "t@12:7"]);
  });

  it("reports aliases and destructured translators too", () => {
    const source = ["const { t } = useTranslation();", "const alias = t;", "send(alias);"].join(
      "\n",
    );
    expect(escapes(source)).toEqual(["alias@3:6"]);
  });
});

/** One project with a dynamic key, inline JSX text, a zod message and an escaped translator. */
function project(config: Record<string, unknown>) {
  return createMemorySourceProvider({
    ".typedintlrc.json": JSON.stringify({ defaultLocale: "en", ...config }),
    "locales/en.ts": catalogModule({ title: "Title" }),
    "src/page.tsx": [
      "const t = useTranslations();",
      't("title"); t(name);',
      "export const el = <p>Hello there</p>;",
      'export const schema = z.string().min(1, "Required");',
      "render(t);",
    ].join("\n"),
  });
}

const severities = (diagnostics: readonly Diagnostic[]): Partial<Record<CheckRuleId, string>> =>
  Object.fromEntries(
    diagnostics
      .filter((d) =>
        ["dynamic-key", "hardcoded-text", "hardcoded-zod-message", "translator-escape"].includes(
          d.rule,
        ),
      )
      .map((d) => [d.rule, d.severity]),
  );

describe("strict preset", () => {
  it("defaults: zod messages warn like hardcoded text, escapes are info", async () => {
    const result = await checkProject(project({}), {});
    expect(severities(result.diagnostics)).toEqual({
      "dynamic-key": "info",
      "hardcoded-text": "warning",
      "hardcoded-zod-message": "warning",
      "translator-escape": "info",
    });
  });

  it("strict turns the four rules into errors; rules entries still win", async () => {
    const strict = await checkProject(project({}), { strict: true });
    expect(severities(strict.diagnostics)).toEqual({
      "dynamic-key": "error",
      "hardcoded-text": "error",
      "hardcoded-zod-message": "error",
      "translator-escape": "error",
    });
    const overridden = await checkProject(project({}), {
      strict: true,
      rules: { "translator-escape": "warning", "dynamic-key": "off" },
    });
    expect(severities(overridden.diagnostics)).toEqual({
      "hardcoded-text": "error",
      "hardcoded-zod-message": "error",
      "translator-escape": "warning",
    });
  });

  it("rules turn hardcoded-text and hardcoded-zod-message off", async () => {
    const result = await checkProject(project({}), {
      rules: { "hardcoded-text": "off", "hardcoded-zod-message": "off" },
    });
    expect(Object.keys(severities(result.diagnostics)).toSorted()).toEqual([
      "dynamic-key",
      "translator-escape",
    ]);
  });

  it("typedintl check --strict fails on what only warned before", async () => {
    const io = (sources: ReturnType<typeof project>) => ({
      stdout: () => undefined,
      stderr: () => undefined,
      createProvider: () => sources,
    });
    const lenient = project({ rules: { "unused-key": "off" } });
    expect(await runCli(["check"], io(lenient))).toBe(0);
    expect(await runCli(["check", "--strict"], io(lenient))).toBe(1);
  });
});

/** A project with text in `src/` and `src/admin/`, and two keys with the same English words. */
const overridesProject = () =>
  createMemorySourceProvider({
    ".typedintlrc.json": JSON.stringify({ defaultLocale: "en" }),
    "locales/en.ts": catalogModule({ title: "Title", a: "Same words", b: "Same words" }),
    "src/page.tsx":
      'const t = useTranslations();\nt("title");\nexport const el = <p>Hello there</p>;',
    "src/admin/panel.tsx": "export const el = <p>Admin only</p>;",
  });

/** `file:severity` of each finding of `rule`. */
const found = (diagnostics: readonly Diagnostic[], rule: CheckRuleId): string[] =>
  diagnostics.filter((d) => d.rule === rule).map((d) => `${d.file ?? ""}:${d.severity}`);

/** `typedintl check` IO over a project with only `config`, collecting stderr. */
function invalidConfig(config: object) {
  const errors: string[] = [];
  return {
    errors,
    io: {
      stdout: () => undefined,
      stderr: (line: string) => {
        errors.push(line);
      },
      createProvider: () =>
        createMemorySourceProvider({
          ".typedintlrc.json": JSON.stringify(config),
          "locales/en.ts": catalogModule({}),
        }),
    },
  };
}

describe("overrides", () => {
  it("sets a rule's severity for the findings in the files they match, the last one winning", async () => {
    const result = await checkProject(overridesProject(), {
      strict: true,
      overrides: [
        { files: ["src/admin/**"], rules: { "hardcoded-text": "warning" } },
        { files: ["src/admin/*.tsx"], rules: { "hardcoded-text": "off" } },
        { files: ["locales/*.ts"], rules: { "unused-key": "info" } },
      ],
    });
    expect(found(result.diagnostics, "hardcoded-text")).toEqual(["src/page.tsx:error"]);
    expect(found(result.diagnostics, "unused-key")).toEqual([
      "locales/en.ts:info",
      "locales/en.ts:info",
    ]);
  });

  it("turns on a rule that is off elsewhere, and runs a check only an override enables", async () => {
    const result = await checkProject(overridesProject(), {
      rules: { "hardcoded-text": "off", "duplicate-value": "off" },
      overrides: [
        { files: ["src/admin/**"], rules: { "hardcoded-text": "error" } },
        { files: ["locales/**"], rules: { "duplicate-value": "error" } },
      ],
    });
    expect(found(result.diagnostics, "hardcoded-text")).toEqual(["src/admin/panel.tsx:error"]);
    expect(found(result.diagnostics, "duplicate-value").length).toBeGreaterThan(0);
  });

  it("refuses an unknown key or rule in an entry, naming it", async () => {
    const typo = invalidConfig({ overrides: [{ file: ["src/**"], rules: {} }] });
    expect(await runCli(["check"], typo.io)).not.toBe(0);
    expect(typo.errors.join("\n")).toMatch(
      /overrides\.0: unknown key "file" \(did you mean "files"\?\)/u,
    );
    const rule = invalidConfig({
      overrides: [{ files: ["src/**"], rules: { "hardcoded-txt": "off" } }],
    });
    expect(await runCli(["check"], rule.io)).not.toBe(0);
    expect(rule.errors.join("\n")).toMatch(/unknown rule "hardcoded-txt"/u);
  });
});
