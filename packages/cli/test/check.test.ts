import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../src/checker.js";
import { createDiskSourceProvider, createMemorySourceProvider } from "../src/source-provider.js";
import type { Diagnostic } from "../src/types.js";

function hasDiagnostic(
  diagnostics: readonly Diagnostic[],
  rule: string,
  key: string,
  locale: string,
): boolean {
  return diagnostics.some((d) => d.rule === rule && d.key === key && d.locale === locale);
}

function onlyDiagnostic(diagnostics: readonly Diagnostic[], rule: string): Diagnostic {
  const matched = diagnostics.filter((d) => d.rule === rule);
  expect(matched).toHaveLength(1);
  const first = matched[0];
  if (!first) throw new Error(`Expected 1 diagnostic for rule ${rule}`);
  return first;
}

describe("checkProject (9-point stateless validator)", () => {
  it("passes cleanly on valid multi-locale TS/JSON catalogs and code", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": `
        export const en = {
          greeting: "Hello, <bold>{name}</bold>!",
          items: "{count, plural, one {# item} other {# items}}",
          steps: ["Step one", "Step two"],
          statuses: { open: "Open", closed: "Closed" },
          common: { something: { "123": { aaaa: "Deep selector" } } },
          errors: { notFound: "Not found", forbidden: "Forbidden" },
          auth: { login: "Sign in" },
        } as const;
        export default en;
      `,
      "locales/fr.ts": `
        import type { LocaleShape } from "typedintl";
        import type en from "./en.js";
        export const fr = {
          greeting: "Bonjour, <bold>{name}</bold> !",
          items: "{count, plural, one {# élément} many {# d'éléments} other {# éléments}}",
          steps: ["Étape un", "Étape deux"],
          statuses: { open: "Ouvert", closed: "Fermé" },
          common: { something: { "123": { aaaa: "Sélecteur profond" } } },
          errors: { notFound: "Introuvable", forbidden: "Interdit" },
          auth: { login: "Connexion" },
        } as const satisfies LocaleShape<typeof en>;
        export default fr;
      `,
      "src/App.tsx": `
        export function App({ t, msg, code, status }: any) {
          const tAuth = t.scope("auth");
          const d = msg("greeting", { name: "Ada", bold: (c: string) => c });
          const countText = t("items", { count: 2 });
          const stepList = t.list("steps");
          const statusMap = t.map("statuses");
          const matched = t.match("statuses", status);
          const deep = t(($: any) => $.common.something[123].aaaa);
          const errMsg = t(\`errors.\${code}\`);
          return <div>{t(d)}{tAuth("login")}{countText}{stepList}{statusMap.open}{matched}{deep}{errMsg}</div>;
        }
      `,
    });

    const result = await checkProject(sources);
    expect(result.diagnostics).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.errors).toBe(0);
    expect(result.warnings).toBe(0);
    expect(result.stats.locales).toEqual(["en", "fr"]);
  });

  it("1 & 2. detects missing keys and extra/orphaned keys across locales", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ hello: "Hello", save: "Save" }),
      "locales/es.json": JSON.stringify({ hello: "Hola", legacy: "Antiguo" }),
      "src/app.ts": `t("hello"); t("save");`,
    });

    const result = await checkProject(sources);
    expect(result.passed).toBe(false);
    expect(hasDiagnostic(result.diagnostics, "missing-key", "save", "es")).toBe(true);
    expect(hasDiagnostic(result.diagnostics, "extra-key", "legacy", "es")).toBe(true);
  });

  it("3. detects undefined keys across t(), t.scope(), t.list(), t.map(), t.match(), msg(), and selectors", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({
        auth: { login: "Login" },
        statuses: { open: "Open" },
      }),
      "src/view.ts": `
        const tAuth = t.scope("auth");
        tAuth("missingLogin");
        t("nope.key");
        t.list("missingList");
        t.map("missingMap");
        t.match("statuses", "unknownStatus");
        msg("missingMsg");
        t(($) => $.missing.deep[0].label);
      `,
    });

    const result = await checkProject(sources, { rules: { "unused-key": "off" } });
    const undefinedKeys = result.diagnostics
      .filter((d) => d.rule === "undefined-key")
      .map((d) => d.key);

    expect(undefinedKeys).toEqual([
      "auth.missingLogin",
      "nope.key",
      "missingList",
      "missingMap",
      "statuses",
      "missingMsg",
      "missing.deep.0.label",
    ]);
  });

  it("4. detects unused keys while respecting dynamicPrefixes, ignoreUnused, and template prefixes", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({
        used: "Used",
        dead: "Never used",
        errors: { e1: "Error 1", e2: "Error 2" },
        dynamic: { a: "Dyn A" },
        ignored: { legacy: "Old text" },
      }),
      "src/use.ts": `
        t("used");
        t(\`errors.\${code}\`);
      `,
    });

    const result = await checkProject(sources, {
      dynamicPrefixes: ["dynamic."],
      ignoreUnused: ["ignored.*"],
    });
    const unused = result.diagnostics.filter((d) => d.rule === "unused-key").map((d) => d.key);
    expect(unused).toEqual(["dead"]);
  });

  it("5. detects ICU syntax errors via typedintl/syntax/icu parseICU", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({
        brokenBrace: "Hello {name",
        missingOther: "{count, plural, one {# item}}",
        unclosedTag: "Click <bold>here",
      }),
      "src/app.ts": `t("brokenBrace"); t("missingOther"); t("unclosedTag");`,
    });

    const result = await checkProject(sources);
    const icuErrors = result.diagnostics.filter((d) => d.rule === "icu-syntax");
    expect(icuErrors).toHaveLength(3);
    expect(icuErrors.map((d) => d.key)).toEqual(["brokenBrace", "missingOther", "unclosedTag"]);
  });

  it("6. detects cross-locale ICU placeholder and rich-text tag parity mismatches", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({
        welcome: "Hi <bold>{user}</bold>, {count, number}",
      }),
      "locales/de.json": JSON.stringify({
        welcome: "Hallo {username}, <italic>willkommen</italic>",
      }),
      "src/app.ts": `t("welcome");`,
    });

    const result = await checkProject(sources);
    const parity = onlyDiagnostic(result.diagnostics, "icu-parity");
    expect(parity.message).toContain("user");
    expect(parity.message).toContain("bold");
  });

  it("7. checks CLDR plural category completeness via Intl.PluralRules", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({
        apples: "{count, plural, one {# apple} other {# apples}}",
      }),
      "locales/ar.json": JSON.stringify({
        // Arabic requires zero, one, two, few, many, other
        apples: "{count, plural, one {تفاحة} other {# تفاحات}}",
      }),
      "locales/ja.json": JSON.stringify({
        // Japanese only requires other
        apples: "{count, plural, other {#個のりんご}}",
      }),
      "src/app.ts": `t("apples");`,
    });

    const result = await checkProject(sources);
    const pluralErr = onlyDiagnostic(result.diagnostics, "plural-completeness");
    expect(pluralErr.locale).toBe("ar");
    expect(pluralErr.message).toContain("zero");
    expect(pluralErr.message).toContain("few");
  });

  it("8. detects duplicate source values with configurable minLength and severity", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({
        ok1: "OK",
        ok2: "OK",
        savePrimary: "Save changes",
        saveSecondary: "Save changes",
      }),
      "src/app.ts": `t("ok1"); t("ok2"); t("savePrimary"); t("saveSecondary");`,
    });

    const result = await checkProject(sources, {
      duplicateMinLength: 4,
      duplicateSeverity: "warning",
    });
    const dupe = onlyDiagnostic(result.diagnostics, "duplicate-value");
    expect(dupe.message).toContain("Save changes");
  });

  it("9. detects UI-sink hardcoded static wordings while respecting all ignore rules and pragmas", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ ok: "Okay" }),
      "src/Form.tsx": `
        export function Form({ t, isSaving, err, show }: any) {
          return (
            <div className="btn-primary flex-col" id="main_form" style={{ color: "red" }} data-testid="form-box" aria-hidden="true">
              <h1>User Profile</h1>
              <span>{isSaving ? "Saving profile..." : "Save profile"}</span>
              <p>{err && "Network failure"}</p>
              <input placeholder="Enter your email" aria-label="Email address" title="Email tooltip" />
              <img alt="User avatar" src="/images/avatar.png" />
              <Field label="Full name" helperText="As shown on ID" errorMessage="Required field" />
              <span>12345</span>
              <span>---</span>
              <span>https://example.com</span>
              <span>16px</span>
              <span>#ff00ff</span>
              <span>user_first_name</span>
              <span>camelCaseToken</span>
              <span>AcmeCorp</span>
              <Code>const x = "Hello World";</Code>
              <Pre>Raw text block</Pre>
              <Icon>close</Icon>
              <Svg>path</Svg>
              {/* typedintl-ignore-next-line */}
              <button>Suppressed label</button>
              {
                // typedintl-ignore-next-line
                <p>Also suppressed</p>
              }
              <span>{t("ok")}</span>
            </div>
          );
        }
      `,
      "src/Form.test.tsx": `
        export const fixture = <div>Test fixture text should be ignored</div>;
      `,
    });

    const result = await checkProject(sources, {
      allowedStrings: ["AcmeCorp"],
    });
    const hardcoded = result.diagnostics
      .filter((d) => d.rule === "hardcoded-text")
      .map((d) => d.message);

    expect(hardcoded.some((m) => m.includes('"User Profile"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Saving profile..."'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Save profile"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Network failure"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Enter your email"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Email address"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Email tooltip"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"User avatar"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Full name"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"As shown on ID"'))).toBe(true);
    expect(hardcoded.some((m) => m.includes('"Required field"'))).toBe(true);

    // Ignored cases
    expect(hardcoded.some((m) => m.includes("btn-primary"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("form-box"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("12345"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("https://example.com"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("16px"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("#ff00ff"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("user_first_name"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("camelCaseToken"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("AcmeCorp"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("Hello World"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("Raw text block"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("Suppressed label"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("Also suppressed"))).toBe(false);
    expect(hardcoded.some((m) => m.includes("Test fixture text"))).toBe(false);
    expect(hardcoded).toHaveLength(11);
  });

  it("scans multiple files via disk SourceProvider and worker_threads pool", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-cli-"));
    try {
      const disk = createDiskSourceProvider(dir);
      await disk.writeFile("locales/en.json", JSON.stringify({ title: "Dashboard" }));
      const writes: Promise<void>[] = [];
      for (let i = 0; i < 18; i++) {
        writes.push(
          disk.writeFile(
            `src/Page${i}.tsx`,
            `export function Page${i}({ t }: any) { return <div>{t("title")}</div>; }\n`,
          ),
        );
      }
      await Promise.all(writes);

      const result = await checkProject(disk, { workers: 2 });
      expect(result.passed).toBe(true);
      expect(result.stats.filesScanned).toBe(18);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    // Spawning worker threads is slow on loaded CI runners; allow more than the 5 s default.
  }, 30_000);
});

describe("disk source provider listing", () => {
  it("skips build output dirs, prunes by glob prefix and walks once", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-list-"));
    try {
      const disk = createDiskSourceProvider(dir);
      const files = [
        "src/a.ts",
        "src/nested/b.ts",
        ".next/c.ts",
        "src/build/d.ts",
        "other/e.ts",
        "locales/en.json",
      ];
      await Promise.all(files.map((file) => disk.writeFile(file, "x")));
      expect(await disk.listFiles(["src/**/*.ts"])).toEqual(["src/a.ts", "src/nested/b.ts"]);
      expect(await disk.listFiles(["**/*.ts"], ["**/other/**"])).toEqual([
        "src/a.ts",
        "src/nested/b.ts",
      ]);
      expect(await disk.listFiles(["locales/*.json", "src/a.ts"])).toEqual([
        "locales/en.json",
        "src/a.ts",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
