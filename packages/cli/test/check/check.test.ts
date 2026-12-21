import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFiles } from "../../src/check/scan-worker.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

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
  // The first test in the file pays for building the TypeScript program (over 5 s on a cold
  // Windows runner); the rest take well under a second.
  it(
    "passes cleanly on valid multi-locale TS/JSON catalogs and code",
    { timeout: 30_000 },
    async () => {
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
        import type { LocaleShape } from "@typedintl/core";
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
    },
  );

  it("1 & 2. detects missing keys and extra/orphaned keys across locales", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ hello: "Hello", save: "Save" }),
      "locales/es.ts": catalogModule({ hello: "Hola", legacy: "Antiguo" }),
      "src/app.ts": `t("hello"); t("save");`,
    });

    const result = await checkProject(sources);
    expect(result.passed).toBe(false);
    expect(hasDiagnostic(result.diagnostics, "missing-key", "save", "es")).toBe(true);
    expect(hasDiagnostic(result.diagnostics, "extra-key", "legacy", "es")).toBe(true);
  });

  it("3. detects undefined keys across t(), t.scope(), t.list(), t.map(), t.match(), msg(), and selectors", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({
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

  it("3b. reads tiError() codes as full keys, and leaves registry calls alone", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({
        signup: { name: { required: "Enter a name" } },
        validation: { tooShort: "Too short" },
      }),
      "src/schema.ts": `
        const CODE = "validation.tooShort";
        z.string().min(1, encodeError(tiError("signup.name.required")));
        z.string().min(3, encodeError(tiError(CODE)));
        tiError("signup.name.missing");
        tiError(apiErrors, "auth.email_taken");
        tiError(code);
      `,
    });

    const result = await checkProject(sources);
    const keysOf = (rule: string) =>
      result.diagnostics.filter((d) => d.rule === rule).map((d) => d.key);

    expect(keysOf("undefined-key")).toEqual(["signup.name.missing"]);
    expect(keysOf("unused-key")).toEqual([]);
    expect(keysOf("dynamic-key")).toEqual([]);
  });

  it("4. detects unused keys while respecting dynamicPrefixes, ignoreUnused, and template prefixes", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({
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
      "locales/en.ts": catalogModule({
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
      "locales/en.ts": catalogModule({
        welcome: "Hi <bold>{user}</bold>, {count, number}",
      }),
      "locales/de.ts": catalogModule({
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
      "locales/en.ts": catalogModule({
        apples: "{count, plural, one {# apple} other {# apples}}",
      }),
      "locales/ar.ts": catalogModule({
        // Arabic requires zero, one, two, few, many, other
        apples: "{count, plural, one {تفاحة} other {# تفاحات}}",
      }),
      "locales/ja.ts": catalogModule({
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
    expect(pluralErr.severity).toBe("warning");
  });

  it("5/7. a template shared by keys and locales is parsed once but reported at every site", async () => {
    const plural = "{count, plural, one {# x} other {# xs}}";
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ a: "{broken", b: "{broken", c: plural }),
      "locales/ru.ts": catalogModule({ a: "{broken", b: "{broken", c: plural }),
      "src/app.ts": `t("a"); t("b"); t("c", { count: 1 });`,
    });
    const result = await checkProject(sources, { workers: false });
    const sites = (rule: string): string[] =>
      result.diagnostics.filter((d) => d.rule === rule).map((d) => `${d.locale}:${d.key}`);
    expect(sites("icu-syntax")).toEqual(["en:a", "en:b", "ru:a", "ru:b"]);
    expect(sites("plural-completeness")).toEqual(["ru:c"]);
  });

  it("7. plural-completeness: an exact `=N` branch covers a category that only matches N", async () => {
    const sources = createMemorySourceProvider({
      // English and German `one` is exactly 1: `=1` makes it unreachable. English ordinal `one`
      // is 1, 21, 31, …, so `=1` does not cover it.
      "locales/en.ts": catalogModule({
        items: "{count, plural, =1 {one item} other {# items}}",
        place: "{n, selectordinal, =1 {first} two {#nd} few {#rd} other {#th}}",
        // With `offset:1`, `one` is count 2, and count 0 (`-1`, also `one`).
        shifted: "{count, plural, offset:1 =0 {nobody} =2 {you and one other} other {# more}}",
      }),
      "locales/de.ts": catalogModule({
        items: "{count, plural, =1 {ein Artikel} other {# Artikel}}",
        place: "{n, selectordinal, other {#.}}",
        shifted: "{count, plural, offset:1 =2 {du und einer} other {du und #}}",
      }),
      // French `one` takes 0 and 1.5 as well as 1, so `=1` leaves it reachable. French ordinal
      // `one` is exactly 1.
      "locales/fr.ts": catalogModule({
        items: "{count, plural, =1 {un article} many {# d'articles} other {# articles}}",
        place: "{n, selectordinal, =1 {premier} other {#e}}",
        shifted: "{count, plural, offset:1 one {x} many {x} other {x}}",
      }),
      // Russian `one` takes 1, 21, 31, …: `=1` leaves it reachable.
      "locales/ru.ts": catalogModule({
        items: "{count, plural, =1 {один} few {#} many {#} other {#}}",
        place: "{n, selectordinal, other {#-й}}",
        shifted: "{count, plural, offset:1 one {x} few {x} many {x} other {x}}",
      }),
      // Arabic `zero`, `one` and `two` are exactly 0, 1 and 2; `few` is 3-10, 103-110, ….
      "locales/ar.ts": catalogModule({
        items: "{count, plural, =0 {لا شيء} =1 {واحد} =2 {اثنان} few {#} many {#} other {#}}",
        place: "{n, selectordinal, other {#}}",
        shifted: "{count, plural, =0 {x} one {x} two {x} =3 {x} many {x} other {x}}",
      }),
      "src/app.ts": `t("items"); t("place"); t("shifted");`,
    });
    const result = await checkProject(sources, { workers: false });
    const plural = result.diagnostics
      .filter((d) => d.rule === "plural-completeness")
      .map((d) => `${d.locale}:${d.key}:${d.message.split("missing ")[1] ?? ""}`);
    expect(plural.toSorted()).toEqual([
      "ar:shifted:'few'.",
      "de:shifted:'one'.",
      "en:place:'one'.",
      "fr:items:'one'.",
      "ru:items:'one'.",
    ]);
  });

  it("7. plural-completeness: missing CLDR `many` is a warning, missing `other` an error", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ items_one: "{{count}} item", items_other: "items" }),
      "locales/fr.ts": catalogModule({ items_one: "{{count}} article", items_other: "x" }),
      "locales/de.ts": catalogModule({ items_one: "{{count}} Artikel" }),
      "src/app.ts": `t("items", { count: 1 });`,
    });
    const result = await checkProject(sources, { syntax: "i18next", workers: false });
    const plural = result.diagnostics.filter((d) => d.rule === "plural-completeness");
    expect(plural.map((d) => `${d.locale}:${d.severity}`).toSorted()).toEqual([
      "de:error",
      "fr:warning",
    ]);
    expect(result.passed).toBe(false);

    const overridden = await checkProject(sources, {
      syntax: "i18next",
      workers: false,
      rules: { "plural-completeness": "error" },
    });
    expect(
      overridden.diagnostics.find((d) => d.rule === "plural-completeness" && d.locale === "fr")
        ?.severity,
    ).toBe("error");
  });

  it("7. plural-completeness: a category only newer ICU data has is not required", async () => {
    // Vietnamese gained `one` in newer CLDR data (Node 26): a catalog with or without it passes on
    // any runtime, so the result does not depend on the host's ICU version.
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ items_one: "{{count}} item", items_other: "items" }),
      "locales/vi.ts": catalogModule({ items_other: "{{count}} mục" }),
      "src/app.ts": `t("items", { count: 1 });`,
    });
    const result = await checkProject(sources, { syntax: "i18next", workers: false });
    expect(result.diagnostics.filter((d) => d.rule === "plural-completeness")).toEqual([]);
  });

  it("reports unparsable catalogs as invalid-catalog with a line", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ title: "Title" }),
      "locales/fr.ts": 'export default {\n  title: "Titre",\n  = \n};\n',
      "src/app.ts": `t("title");`,
    });
    const result = await checkProject(sources, { workers: false });
    const invalid = onlyDiagnostic(result.diagnostics, "invalid-catalog");
    expect(invalid).toMatchObject({ severity: "error", file: "locales/fr.ts", line: 3 });
    expect(invalid.message).toContain("locales/fr.ts");
    expect(result.diagnostics.filter((d) => d.rule !== "invalid-catalog")).toEqual([]);
    expect(result.stats.totalKeys).toBe(1);
  });

  it("rejects JSON catalogs with one invalid-catalog error pointing to typedintl migrate", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ title: "Title" }),
      "src/app.ts": `t("title");`,
    });
    const result = await checkProject(sources, { workers: false });
    const invalid = onlyDiagnostic(result.diagnostics, "invalid-catalog");
    expect(result.diagnostics).toHaveLength(1);
    expect(invalid).toMatchObject({ severity: "error", file: "locales/en.json" });
    expect(invalid.message).toContain("is a JSON catalog");
    expect(invalid.message).toContain("typedintl migrate");
    expect(invalid.message).toContain("Nothing else was checked.");
    expect(result.passed).toBe(false);
    expect(result.stats.stoppedAtJsonCatalogs).toBe(true);
  });

  it("passes JSON that is no catalog, and JSON a catalog module replaced", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ title: "Title" }),
      "locales/tsconfig.json": "{}",
      "locales/package.json": "{}",
      "locales/fixtures/sample.json": '{ "a": 1 }',
      "locales/en/fixtures/greeting.json": '{ "hi": "Hi" }',
      // Left over from `typedintl migrate --in-place`: its locale has catalog modules.
      "locales/en.json": JSON.stringify({ title: "Title" }),
      "src/app.ts": `t("title");`,
    });
    const result = await checkProject(sources, { workers: false });
    expect(result.diagnostics).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("reports JSON catalogs next to catalog modules, and checks the modules", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ title: "Title" }),
      "locales/de.json": JSON.stringify({ title: "Titel" }),
      "locales/xx.json": JSON.stringify({ title: "Not a declared locale" }),
      "src/app.ts": `t("title"); t("missing");`,
    });
    const result = await checkProject(sources, { workers: false, locales: ["en", "de"] });
    const invalid = onlyDiagnostic(result.diagnostics, "invalid-catalog");
    expect(invalid).toMatchObject({ severity: "error", file: "locales/de.json" });
    expect(invalid.message).not.toContain("Nothing else was checked");
    expect(onlyDiagnostic(result.diagnostics, "undefined-key").key).toBe("missing");
    expect(result.stats.stoppedAtJsonCatalogs).toBeUndefined();
  });

  it("8. detects duplicate source values with configurable minLength and severity", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({
        ok1: "OK",
        ok2: "OK",
        savePrimary: "Save changes",
        saveSecondary: "Save changes",
      }),
      "src/app.ts": `t("ok1"); t("ok2"); t("savePrimary"); t("saveSecondary");`,
    });

    const result = await checkProject(sources, {
      duplicateMinLength: 4,
      rules: { "duplicate-value": "warning" },
    });
    const dupe = onlyDiagnostic(result.diagnostics, "duplicate-value");
    expect(dupe.message).toContain("Save changes");
  });

  it("9. detects UI-sink hardcoded static wordings while respecting all ignore rules and pragmas", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ ok: "Okay" }),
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

  it("9. hardcoded-text skips code elements, PascalCase names and host or path pieces", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ ok: "Okay" }),
      "src/Demo.tsx": `
        export function Demo({ x, id, brand }: any) {
          return (
            <main>
              <style>{\`@layer components{\${x} .card { content: "Hello there" }}\`}</style>
              <script>{"window.Hello = 'Hello world'"}</script>
              <code>{\`document.getElementById('\${id}')\`}</code>
              <pre>Raw output line</pre>
              <kbd>Ctrl Shift P</kbd>
              <samp>Segmentation fault</samp>
              <DemoGroup title="DateField">MultiSelectField</DemoGroup>
              <DemoGroup title={"SensitiveInput"} />
              <a>preview.{brand}.example</a>
              <a>/docs/{id}/edit</a>
              <section title="Save">Courses</section>
              <p>Saved.</p>
              <p>preview</p>
              <p>Open DateField settings</p>
              <code>Copy</code>
              <pre><span>Nested copy</span></pre>
              <p>{\`Hello \${x}\`}</p>
            </main>
          );
        }
      `,
    });
    const result = await checkProject(sources, { workers: false });
    const hardcoded = result.diagnostics
      .filter((d) => d.rule === "hardcoded-text")
      .map((d) => d.message.split('"')[1]);
    // A single capitalised word, a sentence, a bare lowercase word and text in an element nested
    // in a pre are still copy; the text of a code element is code, whatever it says.
    expect(hardcoded).toEqual([
      "Save",
      "Courses",
      "Saved.",
      "preview",
      "Open DateField settings",
      "Nested copy",
      "Hello",
    ]);
  });

  it("scans multiple files via disk SourceProvider and worker_threads pool", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-cli-"));
    try {
      const disk = createDiskSourceProvider(dir);
      await disk.writeFile("locales/en.ts", catalogModule({ title: "Dashboard" }));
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

      const debug: string[] = [];
      const result = await checkProject(
        disk,
        { workers: 2 },
        {
          onDebug: (message) => {
            debug.push(message);
          },
        },
      );
      expect(result.passed).toBe(true);
      expect(result.stats.filesScanned).toBe(18);
      // Small batches stay in-thread: worker start-up costs more than it saves.
      expect(debug).toEqual(["Scanning 18 files in-thread (below the 500-file worker threshold)."]);

      const items = Array.from({ length: 18 }, (_, i) => ({ file: `src/Page${i}.tsx` }));
      const pooled = await scanSourceFiles(items, {
        root: dir,
        useWorkers: true,
        maxWorkers: 2,
        workerThreshold: 1,
        translationFunctions: ["custom"],
        onDebug: (message) => {
          debug.push(message);
        },
      });
      // From src the bootstrap cannot load the TS scanner, so this exercises the logged fallback;
      // the pool itself runs from the built dist.
      expect(debug).toContain("Scanning 18 files on 2 worker threads.");
      expect(pooled.map((scan) => scan.references[0]?.key)).toEqual(
        Array.from({ length: 18 }, () => "title"),
      );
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
        ".tanstack/tmp/h.ts",
        "src/build/d.ts",
        "src/node_modules/f.ts",
        "build/g.ts",
        "other/e.ts",
        "locales/en.json",
      ];
      await Promise.all(files.map((file) => disk.writeFile(file, "x")));
      // build/out/dist are pruned only at the root; nested src/build is source code.
      expect(await disk.listFiles(["src/**/*.ts"])).toEqual([
        "src/a.ts",
        "src/build/d.ts",
        "src/nested/b.ts",
      ]);
      expect(await disk.listFiles(["**/*.ts"], ["**/other/**"])).toEqual([
        "src/a.ts",
        "src/build/d.ts",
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

  it.skipIf(process.platform === "win32")(
    "follows symlinks inside the root, skips escaping ones with a warning, survives cycles",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "typedintl-links-"));
      const outside = await mkdtemp(path.join(tmpdir(), "typedintl-outside-"));
      try {
        const warnings: string[] = [];
        const disk = createDiskSourceProvider(dir, {
          onWarning: (message) => {
            warnings.push(message);
          },
        });
        await disk.writeFile("packages/ui/Button.tsx", "x");
        await disk.writeFile("src/real.ts", "x");
        await mkdir(path.join(outside, "lib"), { recursive: true });
        await writeFile(path.join(outside, "lib", "secret.ts"), "x");
        await symlink(path.join(dir, "packages/ui"), path.join(dir, "src/ui"), "dir");
        await symlink(path.join(dir, "src/real.ts"), path.join(dir, "src/alias.ts"), "file");
        await symlink(path.join(outside, "lib"), path.join(dir, "src/external"), "dir");
        await symlink(path.join(dir, "src"), path.join(dir, "src/ui/loop"), "dir");

        expect(await disk.listFiles(["src/**/*.{ts,tsx}"])).toEqual([
          "src/alias.ts",
          "src/real.ts",
          "src/ui/Button.tsx",
        ]);
        expect(warnings).toEqual([
          "Skipping symlink src/external: it points outside the project root.",
        ]);
      } finally {
        await rm(dir, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    },
  );
});

describe("disk provider symlink warnings", () => {
  it.skipIf(process.platform === "win32")(
    "warns only about skipped symlinks the patterns could have read",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "typedintl-noise-"));
      const outside = await mkdtemp(path.join(tmpdir(), "typedintl-outside-"));
      try {
        const warnings: string[] = [];
        const disk = createDiskSourceProvider(dir, {
          onWarning: (message) => {
            warnings.push(message);
          },
        });
        await disk.writeFile("src/real.ts", "x");
        await mkdir(path.join(outside, "lib"), { recursive: true });
        await writeFile(path.join(outside, ".oxfmtrc.json"), "{}");
        await writeFile(path.join(outside, "lib.ts"), "x");
        const link = (target: string, at: string, type: "dir" | "file"): Promise<void> =>
          symlink(path.join(outside, target), path.join(dir, at), type);
        // A config file no pattern reads, a source file the include glob matches, one the ignore
        // list excludes, a directory the ignore list excludes whole and one the glob reaches.
        await link(".oxfmtrc.json", "src/.oxfmtrc.json", "file");
        await link("lib.ts", "src/shared.ts", "file");
        await link("lib.ts", "src/types.gen.ts", "file");
        await link("lib", "generated", "dir");
        await link("lib", "linked", "dir");
        await link("lib", "node_modules", "dir");

        const ignore = ["**/*.gen.ts", "generated/**"];
        expect(await disk.listFiles(["**/*.ts"], ignore)).toEqual(["src/real.ts"]);
        expect(await disk.listFiles(["**/*.ts"], ignore)).toEqual(["src/real.ts"]);
        expect(await disk.listFiles(["src/*.{ts,tsx}"], ["**/*.gen.ts"])).toEqual(["src/real.ts"]);
        expect(warnings).toEqual([
          "Skipping symlink linked: it points outside the project root.",
          "Skipping symlink src/shared.ts: it points outside the project root.",
        ]);
        // A listing whose patterns match the config file does warn about it.
        expect(await disk.listFiles(["src/*.json"])).toEqual([]);
        expect(warnings.at(-1)).toBe(
          "Skipping symlink src/.oxfmtrc.json: it points outside the project root.",
        );
        expect(warnings).toHaveLength(3);
      } finally {
        await rm(dir, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    },
  );
});

describe("disk provider walks", () => {
  const unix = process.platform !== "win32" && process.getuid?.() !== 0;

  it.skipIf(!unix)(
    "finds a named file with a stat, and prunes directories the ignore list excludes whole",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "typedintl-stat-"));
      try {
        const warnings: string[] = [];
        const disk = createDiskSourceProvider(dir, {
          onWarning: (message) => {
            warnings.push(message);
          },
        });
        await disk.writeFile("package.json", "{}");
        await disk.writeFile("src/a.ts", "x");
        await disk.writeFile("vendor/locked/b.ts", "x");
        // An unreadable directory: a walk that enters it warns.
        await chmod(path.join(dir, "vendor/locked"), 0o000);
        try {
          expect(await disk.listFiles(["package.json", "missing.json"])).toEqual(["package.json"]);
          expect(await disk.listFiles(["**/*.ts"], ["vendor/**"])).toEqual(["src/a.ts"]);
          expect(warnings).toEqual([]);
        } finally {
          await chmod(path.join(dir, "vendor/locked"), 0o755);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it("skips package-manager and tool caches at any depth", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-skip-"));
    try {
      const disk = createDiskSourceProvider(dir);
      for (const file of [
        "src/a.ts",
        ".yarn/cache/x.ts",
        ".pnpm-store/v3/y.ts",
        "apps/web/.cache/z.ts",
        "apps/web/.nuxt/w.ts",
        "node_modules/pkg/package.json",
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- Written one by one.
        await disk.writeFile(file, "x");
      }
      expect(await disk.listFiles(["**/*.ts"])).toEqual(["src/a.ts"]);
      expect(await disk.listFiles(["node_modules/pkg/package.json"])).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "does not follow a symlinked base directory or named file that leaves the root",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "typedintl-base-"));
      const outside = await mkdtemp(path.join(tmpdir(), "typedintl-outside-"));
      try {
        const warnings: string[] = [];
        const disk = createDiskSourceProvider(dir, {
          onWarning: (message) => {
            warnings.push(message);
          },
        });
        await mkdir(path.join(outside, "locales"), { recursive: true });
        await writeFile(path.join(outside, "locales", "en.json"), "{}");
        await writeFile(path.join(outside, "secret.json"), "{}");
        await symlink(path.join(outside, "locales"), path.join(dir, "locales"), "dir");
        await symlink(path.join(outside, "secret.json"), path.join(dir, "config.json"), "file");
        expect(await disk.listFiles(["locales/*.json"])).toEqual([]);
        expect(await disk.listFiles(["config.json"])).toEqual([]);
        expect(warnings).toEqual([
          "Skipping symlink locales: it points outside the project root.",
          "Skipping symlink config.json: it points outside the project root.",
        ]);
      } finally {
        await rm(dir, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    },
  );
});
