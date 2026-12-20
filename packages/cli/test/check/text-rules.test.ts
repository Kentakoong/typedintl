/**
 * The rules added with the catalog API: `untranslated`, `hand-formatted-value`,
 * `cjk-latin-spacing`, `key-case`, `namespace-size`, `non-nfc`, custom rules, `pure-catalog-module`,
 * `space-joined-translations`, the suppression rules and `stale-config-entry`, plus `duplicate-key`
 * inside one TypeScript literal. Over JSON catalogs, catalog modules and namespace modules, the
 * three syntaxes, memory and disk sources, with and without scan workers.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CjkLatinSpacingOptions } from "@typedintl/core/config";
import { afterAll, describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { checkWorkspace } from "../../src/check/workspace.js";
import type { CheckMessage, CheckResult, CustomCheckRule, Diagnostic } from "../../src/index.js";
import { loadCliConfig, parseCliConfig, type CliConfigInput } from "../../src/project/config.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";

type Catalogs = Record<string, Record<string, unknown>>;

function run(
  catalogs: Catalogs,
  options: CliConfigInput = {},
  extra: Record<string, string> = {},
): Promise<CheckResult> {
  const files: Record<string, string> = { "src/app.ts": "export {};", ...extra };
  for (const [locale, messages] of Object.entries(catalogs)) {
    files[`locales/${locale}.json`] = JSON.stringify(messages);
  }
  return checkProject(createMemorySourceProvider(files), {
    catalogs: "locales/{locale}.json",
    defaultLocale: "en",
    locales: Object.keys(catalogs),
    workers: false,
    ...options,
    rules: { "unused-key": "off", ...options.rules },
  });
}

const of = (result: CheckResult, rule: string): Diagnostic[] =>
  result.diagnostics.filter((d) => d.rule === rule);

const sites = (result: CheckResult, rule: string): string[] =>
  of(result, rule)
    .map((d) => `${d.locale ?? ""}:${d.key ?? ""}`)
    .toSorted();

const loadRules = (rules: unknown): Promise<unknown> =>
  loadCliConfig(createMemorySourceProvider({ "typedintl.config.json": JSON.stringify({ rules }) }));

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function onDisk(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "typedintl-text-rules-"));
  temps.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

describe("untranslated", () => {
  const catalogs = {
    en: { title: "Your orders", brand: "Google Analytics", one: "Status", code: "{n} / {m}" },
    de: { title: "Your orders", brand: "Google Analytics", one: "Status", code: "{n} / {m}" },
    ja: { title: "ご注文", brand: "Google Analytics", one: "Status", code: "{n} / {m}" },
    "en-GB": { title: "Your orders", brand: "Google Analytics", one: "Status", code: "{n} / {m}" },
  };

  it("warns on a translation equal to the default locale's, from two words up", async () => {
    const result = await run(catalogs);
    expect(sites(result, "untranslated")).toEqual(["de:brand", "de:title", "ja:brand"]);
    expect(of(result, "untranslated").every((d) => d.severity === "warning")).toBe(true);
    expect(result.passed).toBe(true);
  });

  it("takes allowed texts, key globs and a word minimum, and reports a stale key glob", async () => {
    const result = await run(catalogs, {
      rules: {
        untranslated: [
          "error",
          { allow: ["Google Analytics"], keys: ["title", "gone.*"], minWords: 1 },
        ],
      },
    });
    expect(sites(result, "untranslated")).toEqual(["de:one", "ja:one"]);
    expect(of(result, "untranslated")[0]?.severity).toBe("error");
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "keys" entry "gone.*" of rule "untranslated" matches no key: remove it.',
    ]);
  });

  it("reads TypeScript catalog modules and the simple syntax", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.ts": 'export const a = t("a");',
        "locales/en.ts": 'export default { a: "Hello {name}, welcome" };',
        "locales/fr.ts": 'export default { a: "Hello {name}, welcome" };',
      }),
      { catalogs: ["locales/*.ts"], defaultLocale: "en", syntax: "simple", workers: false },
    );
    expect(sites(result, "untranslated")).toEqual(["fr:a"]);
  });

  it("counts prose words only: not URLs, emails, markup, codes or another script", async () => {
    const same = {
      url: "https://example.com/a-b",
      email: "name@example.com",
      markup: '<section class="py-12">…</section>',
      code: "MATH-A7K9-3XQ2 enrollment-codes",
      classes: "flex gap-4 p-6",
      shortcut: "Ctrl K",
      thai: "บริษัท ตัวอย่าง จำกัด",
      prose: "Visit https://example.com today",
    };
    const result = await run({ en: same, de: same });
    expect(sites(result, "untranslated")).toEqual(["de:prose"]);
  });

  it("skips a language's name in itself, as a language switcher lists it", async () => {
    const names = {
      de: "Deutsch",
      "de-CH": "Deutsch (Schweiz)",
      ja: "日本語",
      other: "Deutsch Kurs",
    };
    const result = await run({ en: { language: names }, fr: { language: names } });
    expect(sites(result, "untranslated")).toEqual(["fr:language.other"]);
  });

  it("can be turned off", async () => {
    expect(sites(await run(catalogs, { rules: { untranslated: "off" } }), "untranslated")).toEqual(
      [],
    );
  });
});

describe("hand-formatted-value", () => {
  const messages = {
    range: "{start, date} – {end, date}",
    namedRange: "Open {from}–{until}",
    pages: "{from}–{to} of {total}",
    unit: "Takes {minutes} min",
    unitTight: "{hours}h left",
    price: "Only ${price}",
    euro: "{amount} €",
    code: "Pay {amount} USD",
    date: "Since 2024-01-15",
    time: "Opens at 9:30 AM",
    grouped: "Over 10,000 users",
    fine: "{n, number} items on {d, date}",
    plural: "{n, plural, one {# minute} other {# minutes}}",
    ratio: "Use 16:9 video",
    year: "Since 1999",
  };

  it("warns on hand-built ranges, units, currencies, dates, times and grouped numbers", async () => {
    const result = await run({ en: messages });
    expect(sites(result, "hand-formatted-value")).toEqual(
      [
        "code",
        "date",
        "euro",
        "grouped",
        "namedRange",
        "price",
        "range",
        "time",
        "unit",
        "unitTight",
      ].map((key) => `en:${key}`),
    );
    expect(of(result, "hand-formatted-value").every((d) => d.severity === "warning")).toBe(true);
  });

  it("reads plural branches, the i18next syntax, and can be turned off", async () => {
    const plural = await run({ en: { a: "{n, plural, other {# hrs ago}}" } });
    expect(sites(plural, "hand-formatted-value")).toEqual(["en:a"]);
    const i18next = await run({ en: { a: "Costs {{price}} €" } }, { syntax: "i18next" });
    expect(sites(i18next, "hand-formatted-value")).toEqual(["en:a"]);
    const off = await run({ en: messages }, { rules: { "hand-formatted-value": "off" } });
    expect(of(off, "hand-formatted-value")).toEqual([]);
  });
});

describe("cjk-latin-spacing", () => {
  const ja = {
    spaced: "QR コード を読む",
    tight: "QRコード",
    before: "のQR",
    number: "3 件",
    tightNumber: "3件",
    placeholder: "{name} さん",
    tightPlaceholder: "{name}さん",
  };
  const en = Object.fromEntries(Object.keys(ja).map((key) => [key, key]));
  type Style = NonNullable<CjkLatinSpacingOptions["style"]>;
  const check = (style?: Style, catalogs?: Catalogs): Promise<CheckResult> =>
    run(catalogs ?? { en, ja }, {
      rules: {
        untranslated: "off",
        "cjk-latin-spacing": ["warning", style === undefined ? {} : { style }],
      },
    });

  it("is off by default", async () => {
    expect(of(await run({ en: { a: "A" }, ja: { a: "あ" } }), "cjk-latin-spacing")).toEqual([]);
  });

  it("asks for a space beside Latin words, numbers and placeholders by default", async () => {
    expect(sites(await check(), "cjk-latin-spacing")).toEqual([
      "ja:before",
      "ja:tight",
      "ja:tightNumber",
      "ja:tightPlaceholder",
    ]);
  });

  it("quotes the text around a fault with whole placeholders", async () => {
    const result = await check("space", { en: { a: "a" }, ja: { a: "{duration}後にもう一度" } });
    expect(of(result, "cjk-latin-spacing").map((d) => d.message)).toEqual([
      '"a" (ja) has no space between CJK text and a number or placeholder in "{duration}後にもう一" (style "space").',
    ]);
  });

  it("asks for a space beside Latin words only with the words style", async () => {
    expect(sites(await check("words"), "cjk-latin-spacing")).toEqual([
      "ja:before",
      "ja:number",
      "ja:placeholder",
      "ja:tight",
    ]);
  });

  it("takes a style per locale, locales and allowed substrings", async () => {
    const catalogs = {
      en: { a: "a", b: "b", c: "c" },
      ja: { a: "QR コード", b: "Wi-Fi接続", c: "QRコード" },
      zh: { a: "QR 码", b: "3个", c: "c" },
      ko: { a: "QR코드", b: "b", c: "c" },
    };
    const perLocale = await check({ ja: "none", zh: "space" }, catalogs);
    expect(sites(perLocale, "cjk-latin-spacing")).toEqual(["ja:a", "zh:b"]);
    const result = await run(catalogs, {
      rules: {
        untranslated: "off",
        "cjk-latin-spacing": ["error", { style: "none", locales: ["ja"], allow: ["Wi-Fi"] }],
      },
    });
    expect(sites(result, "cjk-latin-spacing")).toEqual(["ja:a"]);
    expect(of(result, "cjk-latin-spacing")[0]?.severity).toBe("error");
  });
});

describe("key-case and namespace-size", () => {
  it("reports each key segment out of case once, off by default", async () => {
    const catalogs = { en: { okKey: "A", Bad_Key: { one: "x", two: "y" }, list: ["a", "b"] } };
    expect(of(await run(catalogs), "key-case")).toEqual([]);
    const result = await run(catalogs, { rules: { "key-case": "warning" } });
    expect(of(result, "key-case").map((d) => d.message)).toEqual([
      'The key segment "Bad_Key" (in "Bad_Key") is not camelCase.',
    ]);
    const kebab = await run(
      { en: { "ok-key": "A", okKey: "B", skip: { Me: "x" } } },
      { rules: { "key-case": ["warning", { style: "kebab-case", ignore: ["skip.*"] }] } },
    );
    expect(sites(kebab, "key-case")).toEqual(["en:okKey"]);
  });

  it("reads the key inside its namespace", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.ts": "export {};",
        "locales/en/Admin_Panel.json": JSON.stringify({ title: "T", Sub_Title: "S" }),
      }),
      {
        catalogs: "locales/{locale}/{namespace}.json",
        workers: false,
        rules: { "key-case": "warning", "unused-key": "off" },
      },
    );
    expect(sites(result, "key-case")).toEqual(["en:Admin_Panel.Sub_Title"]);
  });

  it("warns on a namespace past the maximum, off by default", async () => {
    const en = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k${i}`, `Text ${i}`]));
    expect(of(await run({ en }), "namespace-size")).toEqual([]);
    const result = await run({ en }, { rules: { "namespace-size": ["warning", { max: 4 }] } });
    expect(of(result, "namespace-size").map((d) => d.message)).toEqual([
      "The catalog locales/en.json holds 5 messages, more than 4: split it, so pages load only the words they use.",
    ]);
  });
});

describe("non-nfc", () => {
  it("warns on a key and a locale code that are not NFC", async () => {
    const decomposed = "cafe\u0301";
    const result = await run({
      en: { [decomposed]: "Coffee", ok: "OK" },
      de: { [decomposed]: "Kaffee", ok: "OK" },
    });
    expect(sites(result, "non-nfc")).toEqual([`de:${decomposed}`, `en:${decomposed}`]);
    expect(of(result, "non-nfc")[0]?.severity).toBe("warning");
  });
});

describe("custom rules", () => {
  const vendor = {
    id: "app/no-vendor-names",
    locales: ["en", "de"],
    allow: { "billing.poweredBy": "the payment page names its processor", gone: "stale" },
    check: ({ text }: CheckMessage) => (/\bStripe\b/u.test(text) ? "names a vendor" : undefined),
  } satisfies CustomCheckRule & { locales: string[] };
  const catalogs = {
    en: { pay: "Pay with Stripe", billing: { poweredBy: "Powered by Stripe" }, ok: "Pay {amount}" },
    de: { pay: "Mit Stripe zahlen", billing: { poweredBy: "Mit Stripe" }, ok: "Zahle {amount}" },
    th: { pay: "จ่ายด้วย Stripe", billing: { poweredBy: "Stripe" }, ok: "จ่าย {amount}" },
  };

  it("reports a rule's findings with its severity, its locales, allow entries and stale ones", async () => {
    const result = await run(catalogs, { customRules: [vendor] });
    expect(sites(result, "app/no-vendor-names")).toEqual(["de:pay", "en:pay"]);
    expect(of(result, "app/no-vendor-names")[0]?.severity).toBe("error");
    expect(of(result, "app/no-vendor-names")[0]?.message).toBe('"pay" (de): names a vendor');
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "allow" entry "gone" of custom rule "app/no-vendor-names" drops no finding: remove it.',
    ]);
    expect(result.passed).toBe(false);
  });

  it("gives the message its key, locale, AST, args, text and default message", async () => {
    const seen: unknown[] = [];
    await run(
      {
        en: { a: "Hi {name}, {n, plural, one {# item} other {# items}}" },
        de: { a: "Hallo {name}" },
      },
      {
        rules: { "icu-parity": "off" },
        customRules: [
          {
            id: "app/spy",
            keys: ["a"],
            check: (message) => {
              seen.push({
                locale: message.locale,
                key: message.key,
                text: message.text,
                args: message.args.map((arg) => `${arg.name}:${arg.kind}`),
                ast: message.ast?.length,
                defaultMessage: message.defaultMessage,
                namespace: message.namespace,
              });
            },
          },
        ],
      },
    );
    expect(seen).toEqual([
      {
        locale: "de",
        key: "a",
        text: "Hallo",
        args: ["name:plain"],
        ast: 2,
        defaultMessage: "Hi {name}, {n, plural, one {# item} other {# items}}",
        namespace: "",
      },
      {
        locale: "en",
        key: "a",
        text: "Hi ,\nitem\nitems",
        args: ["name:plain", "n:plural"],
        ast: 4,
        defaultMessage: "Hi {name}, {n, plural, one {# item} other {# items}}",
        namespace: "",
      },
    ]);
  });

  it("takes rules and overrides severities, finding severities, several findings and a throw", async () => {
    const result = await run(catalogs, {
      rules: { "app/no-vendor-names": "info" },
      customRules: [
        { ...vendor, allow: undefined },
        {
          id: "app/many",
          severity: "warning",
          keys: ["ok"],
          check: () => ["one", { message: "two", severity: "info" }],
        },
        {
          id: "app/throws",
          keys: ["ok"],
          locales: ["en"],
          check: () => {
            throw new Error("boom");
          },
        },
      ],
    });
    expect(of(result, "app/no-vendor-names").map((d) => d.severity)).toEqual([
      "info",
      "info",
      "info",
      "info",
    ]);
    expect(
      of(result, "app/many")
        .map((d) => `${d.locale}:${d.severity}:${d.message}`)
        .toSorted(),
    ).toEqual([
      'de:info:"ok" (de): two',
      'de:warning:"ok" (de): one',
      'en:info:"ok" (en): two',
      'en:warning:"ok" (en): one',
      'th:info:"ok" (th): two',
      'th:warning:"ok" (th): one',
    ]);
    expect(of(result, "app/throws").map((d) => d.message)).toEqual([
      '"ok" (en): The rule threw: boom',
    ]);
  });

  it("rejects a rules entry for an undeclared custom rule, a bad ID and a duplicate", () => {
    expect(() => parseCliConfig({ rules: { "app/nope": "off" } })).toThrow(
      'rules: unknown custom rule "app/nope": no customRules entry declares it',
    );
    expect(() => parseCliConfig({ customRules: [{ id: "nope", check: () => undefined }] })).toThrow(
      'expected a custom rule ID \\"scope/name\\"',
    );
    expect(() =>
      parseCliConfig({
        customRules: [
          { id: "a/b", check: () => undefined },
          { id: "a/b", check: () => undefined },
        ],
      }),
    ).toThrow('the custom rule "a/b" is declared twice');
  });

  it("loads from a TypeScript config, and a JSON config cannot hold one", async () => {
    const root = onDisk({
      "typedintl.config.ts": `export default {
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "locales/{locale}.json",
  include: ["src/**/*.ts"],
  rules: { "app/loud": "warning", "unused-key": "off" },
  customRules: [{ id: "app/loud", check: (m: { message: string }) => (m.message.includes("!") ? "shouts" : undefined) }],
};
`,
      "locales/en.json": JSON.stringify({ a: "Go!" }),
      "locales/de.json": JSON.stringify({ a: "Los" }),
      "src/app.ts": "export {};",
    });
    const sources = createDiskSourceProvider(root);
    const config = await loadCliConfig(sources);
    const result = await checkProject(sources, config);
    expect(sites(result, "app/loud")).toEqual(["en:a"]);
    expect(of(result, "app/loud")[0]?.severity).toBe("warning");
    const json = onDisk({ "typedintl.config.json": JSON.stringify({ rules: { "app/x": "off" } }) });
    await expect(loadCliConfig(createDiskSourceProvider(json))).rejects.toThrow(
      "custom rules are declared in a TypeScript config",
    );
  });

  it("rejects a misspelt rule option, options on a rule without any, and a misspelt rule", async () => {
    await expect(loadRules({ untranslated: ["warning", { alow: [] }] })).rejects.toThrow(
      'unknown option "alow" (did you mean "allow"?); valid options: allow, keys, minWords',
    );
    await expect(loadRules({ "unused-key": ["warning", {}] })).rejects.toThrow(
      '"unused-key" takes no options: set a severity',
    );
    await expect(loadRules({ "missing-keys": "off" })).rejects.toThrow(
      'unknown rule "missing-keys" (did you mean "missing-key"?)',
    );
  });
});

describe("duplicate-key inside one TypeScript literal", () => {
  it("reports a key written twice in one object, not one a spread defines", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.ts": "export {};",
        "locales/en.ts":
          'const base = { a: "A" };\nexport default {\n  ...base,\n  a: "A2",\n  b: "B",\n  nested: { c: "1", "c": "2" },\n  b: "B2",\n};\n',
      }),
      { catalogs: ["locales/*.ts"], workers: false, rules: { "unused-key": "off" } },
    );
    expect(of(result, "duplicate-key").map((d) => `${d.key}@${d.line}:${d.column}`)).toEqual([
      "b@7:6",
      "b@5:6",
      "nested.c@6:26",
      "nested.c@6:16",
    ]);
  });

  it("reports it in a namespace module", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "package.json": JSON.stringify({ imports: { "#locales/*": "./locales/en/*.ts" } }),
        "src/app.ts": 'import home from "#locales/home";\nuseTranslations(home)("title");',
        "locales/en/home.ts":
          'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ title: "One", title: "Two" });\n',
      }),
      { catalogs: "locales/{locale}/{namespace}.ts", workers: false },
    );
    expect(of(result, "duplicate-key").map((d) => d.key)).toEqual(["home.title", "home.title"]);
  });
});

describe("pure-catalog-module", () => {
  const files = {
    "src/app.ts": "export {};",
    "locales/en/home.ts":
      'import { defineMessages } from "@typedintl/core";\nimport type { X } from "./x";\nexport default defineMessages({ title: "Home", list: ["a", "b"] }, { bundled: true });\n',
    "locales/de/home.ts":
      'import type home from "../en/home";\nimport type { TranslationOf } from "@typedintl/core";\nexport default { title: "Start", list: ["a", "b"] } satisfies TranslationOf<typeof home>;\n',
    "locales/en/bad.ts":
      'import { helper } from "./helper";\nconst shared = { a: "A" };\nexport default { ...shared, [`k`]: "x", n: 1, t: `a${helper()}`, o: { c: helper() } } as const;\n',
    "locales/en/notes.md": "# not a catalog",
  };

  it("is off by default", async () => {
    const result = await checkProject(createMemorySourceProvider(files), {
      catalogs: "locales/{locale}/{namespace}.ts",
      workers: false,
    });
    expect(of(result, "pure-catalog-module")).toEqual([]);
  });

  it("reports what a catalog module holds besides data, and stray files", async () => {
    const result = await checkProject(createMemorySourceProvider(files), {
      catalogs: "locales/{locale}/{namespace}.ts",
      workers: false,
      rules: { "pure-catalog-module": "error" },
    });
    const found = of(result, "pure-catalog-module").map((d) => `${d.file}:${d.line}`);
    expect(found).toEqual([
      "locales/en/bad.ts:1",
      "locales/en/bad.ts:2",
      ...Array.from({ length: 6 }, () => "locales/en/bad.ts:3"),
      "locales/en/notes.md:1",
    ]);
    const messages = of(result, "pure-catalog-module")
      .map((d) => d.message)
      .join("\n");
    expect(messages).toContain('a value import of "./helper"');
    expect(messages).toContain("a named constant");
    expect(messages).toContain("`as const`");
    expect(messages).toContain("is in a catalog folder but is not a catalog");
  });

  it("reads each problem of an exported literal", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.ts": "export {};",
        "locales/en.ts":
          'export default { ...x, [`k`]: "x", n: 1, t: `a${y}`, get g() { return "g"; }, ok: "fine" };\n',
      }),
      { catalogs: ["locales/*.ts"], workers: false, rules: { "pure-catalog-module": "warning" } },
    );
    expect(of(result, "pure-catalog-module").map((d) => d.message.split(": a catalog")[0])).toEqual(
      [
        "locales/en.ts holds a spread",
        "locales/en.ts holds a key that is not a plain name or string (computed, a method, an accessor or shorthand)",
        "locales/en.ts holds a value that is not text (Literal)",
        "locales/en.ts holds a template literal with a value in it",
        "locales/en.ts holds a key that is not a plain name or string (computed, a method, an accessor or shorthand)",
      ],
    );
  });
});

describe("space-joined-translations", () => {
  const source = `const t = useTranslations();
export const a = t("a") + " " + t("b");
export const b = \`\${t("a")} \${t("b")}\`;
export const c = [t("a"), t("b")].join(" ");
export const d = [t("a"), name].join(" ");
export const e = t("a") + " " + name;
export const f = () => <p>{t("a")} {t("b")}</p>;
export const g = () => <p>{t("a")}{" "}{ok ? t("b") : t("c")}</p>;
export const h = () => (
  <p>
    {t("a")}
    {t("b")}
  </p>
);
`;
  const catalog = JSON.stringify({ a: "A", b: "B", c: "C" });

  it("warns when the project has a locale written without spaces", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.tsx": source,
        "locales/en.json": catalog,
        "locales/ja.json": catalog,
      }),
      { catalogs: ["locales/*.json"], workers: false, rules: { untranslated: "off" } },
    );
    expect(of(result, "space-joined-translations").map((d) => `${d.line}:${d.column}`)).toEqual([
      "2:27",
      "3:28",
      "4:40",
      "7:35",
      "8:35",
    ]);
    expect(of(result, "space-joined-translations")[0]?.severity).toBe("warning");
  });

  it("is silent without such a locale", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.tsx": source,
        "locales/en.json": catalog,
        "locales/de.json": catalog,
      }),
      { catalogs: ["locales/*.json"], workers: false, rules: { untranslated: "off" } },
    );
    expect(of(result, "space-joined-translations")).toEqual([]);
  });

  it("finds them with scan workers on disk", async () => {
    const root = onDisk({
      "src/app.tsx": source,
      "locales/en.json": catalog,
      "locales/th.json": catalog,
    });
    const result = await checkProject(createDiskSourceProvider(root), {
      catalogs: ["locales/*.json"],
      include: ["src/**/*.tsx"],
      workers: 2,
      rules: { untranslated: "off" },
    });
    expect(of(result, "space-joined-translations")).toHaveLength(5);
  });
});

describe("suppressions", () => {
  const source = `export const A = () => (
  <div>
    {/* typedintl-ignore-next-line -- a product name */}
    <p>Acme Cloud</p>
    {/* typedintl-ignore-next-line */}
    <p>Hello there</p>
    {/* typedintl-ignore-next-line: nothing here */}
    <p>{"   "}</p>
  </div>
);
`;

  it.each([false, 2] as const)(
    "asks for a reason and reports a comment that silences nothing (workers: %s)",
    async (workers) => {
      const root = onDisk({ "src/a.tsx": source, "locales/en.json": "{}" });
      const result = await checkProject(createDiskSourceProvider(root), {
        catalogs: ["locales/*.json"],
        include: ["src/**/*.tsx"],
        workers,
      });
      expect(of(result, "hardcoded-text")).toEqual([]);
      expect(of(result, "suppression-without-reason").map((d) => d.line)).toEqual([5]);
      expect(of(result, "stale-suppression").map((d) => d.line)).toEqual([7]);
      expect(of(result, "stale-suppression")[0]?.severity).toBe("warning");
    },
  );
});

describe("stale-config-entry", () => {
  it("reports ignoreUnused and dynamicPrefixes entries no key falls under", async () => {
    const result = await run(
      { en: { a: { b: "B" }, c: "C" } },
      {
        rules: { "unused-key": "warning" },
        ignoreUnused: ["c", "a.", "gone.*", "nope"],
        dynamicPrefixes: ["a", "zzz."],
      },
    );
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "ignoreUnused" entry "gone.*" matches no key of the "en" catalog: remove it.',
      'The "ignoreUnused" entry "nope" matches no key of the "en" catalog: remove it.',
      'The "dynamicPrefixes" entry "zzz." covers no key of the "en" catalog: remove it.',
    ]);
  });

  it("names the package's config in a workspace", async () => {
    const sources = createMemorySourceProvider({
      "package.json": JSON.stringify({ name: "root" }),
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "apps/web/package.json": JSON.stringify({ name: "web" }),
      "apps/web/.typedintlrc.json": JSON.stringify({ ignoreUnused: ["gone"] }),
      "apps/web/locales/en.json": JSON.stringify({ a: "A" }),
      "apps/web/src/app.ts": 't("a");',
    });
    const result = await checkWorkspace(sources);
    expect(of(result, "stale-config-entry").map((d) => d.file)).toEqual([
      "apps/web/.typedintlrc.json",
    ]);
  });
});
