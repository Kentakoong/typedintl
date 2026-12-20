/**
 * The rules added with the catalog API: `untranslated`, `hand-formatted-value`,
 * `cjk-latin-spacing`, `key-case`, `namespace-size`, custom rules, `space-joined-translations`, the
 * suppression rules and `stale-config-entry`, plus `duplicate-key` inside one TypeScript literal.
 * Over catalog modules and namespace modules, the three syntaxes, memory and disk sources, with
 * and without scan workers.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkProjectCached, type CheckRunOptions } from "../../src/check/checker.js";
import {
  checkProject,
  checkWorkspace,
  createDiskSourceProvider,
  createMemorySourceProvider,
  loadCliConfig,
  type CheckMessage,
  type CheckResult,
  type CliConfigInput,
  type CustomCheckRule,
  type Diagnostic,
} from "../../src/index.js";

const require = createRequire(import.meta.url);

type Catalogs = Record<string, Record<string, unknown>>;
type SpacingStyle = "space" | "words" | "none";

/** A rule the config check refuses, passed as one (the types would refuse it first). */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately invalid input
const invalidRule = (rule: object): CustomCheckRule => rule as CustomCheckRule;

/** A catalog module of `messages`. */
const catalogModule = (messages: unknown): string =>
  `export default ${JSON.stringify(messages, null, 2)};\n`;

function run(
  catalogs: Catalogs,
  options: CliConfigInput = {},
  checkOptions: CheckRunOptions = {},
): Promise<CheckResult> {
  const files: Record<string, string> = { "src/app.ts": "export {};" };
  for (const [locale, messages] of Object.entries(catalogs)) {
    files[`locales/${locale}.ts`] = catalogModule(messages);
  }
  return checkProjectCached(
    createMemorySourceProvider(files),
    {
      catalogs: "locales/{locale}.ts",
      defaultLocale: "en",
      locales: Object.keys(catalogs),
      workers: false,
      ...options,
      rules: { "unused-key": "off", ...options.rules },
    },
    checkOptions,
    { icu: new Map() },
  ).then(({ result }) => result);
}

const of = (result: CheckResult, rule: string): Diagnostic[] =>
  result.diagnostics.filter((d) => d.rule === rule);

const sites = (result: CheckResult, rule: string): string[] =>
  of(result, rule)
    .map((d) => `${d.locale ?? ""}:${d.key ?? ""}`)
    .toSorted();

/** Each message `rule` reports, once however many findings it has. */
const reported = (result: CheckResult, rule = "hand-formatted-value"): string[] => [
  ...new Set(sites(result, rule)),
];

/** `cjk-latin-spacing` with `words` for `ja`, over Japanese messages and English stand-ins. */
const spacing = (options: Record<string, unknown>, ja: Record<string, string>) =>
  run(
    { en: Object.fromEntries(Object.keys(ja).map((key) => [key, key])), ja },
    {
      rules: {
        untranslated: "off",
        "icu-parity": "off",
        "cjk-latin-spacing": ["error", { style: { ja: "words" }, ...options }],
      },
    },
  );

const loadRules = (rules: unknown): Promise<unknown> =>
  loadCliConfig(createMemorySourceProvider({ "typedintl.config.json": JSON.stringify({ rules }) }));

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function onDisk(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-text-rules-")));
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

  it("reports, at info, a translation equal to the default locale's, from two words up", async () => {
    const result = await run(catalogs);
    expect(sites(result, "untranslated")).toEqual(["de:brand", "de:title", "ja:brand"]);
    expect(of(result, "untranslated").every((d) => d.severity === "info")).toBe(true);
    expect(result.passed).toBe(true);
  });

  it("takes allowed texts, key globs and a word minimum, and reports a stale key glob", async () => {
    const result = await run(catalogs, {
      rules: {
        untranslated: [
          "error",
          { allow: ["Google Analytics"], ignore: ["title", "gone.*"], minWords: 1 },
        ],
      },
    });
    expect(sites(result, "untranslated")).toEqual(["de:one", "ja:one"]);
    expect(of(result, "untranslated")[0]?.severity).toBe("error");
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "ignore" entry "gone.*" of rule "untranslated" matches no key: remove it.',
    ]);
  });

  it("reads the simple syntax", async () => {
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

  it("reads the scripts of Japanese, Chinese and Korean, and skips Han shared by zh and ja", async () => {
    const ja = { kana: "ご注文の確認", kanji: "会議室予約", mixed: "注文 Order" };
    const result = await run(
      { ja, "zh-Hant": ja, ko: { ...ja, hangul: "주문 확인" } },
      {
        defaultLocale: "ja",
      },
    );
    // Kana is Japanese only: an untranslated kana message in Chinese or Korean is reported. A
    // message of Han characters only reads the same in Chinese.
    // `注文 Order` has one Japanese word: below the two-word minimum.
    expect(sites(result, "untranslated")).toEqual(["ko:kana", "ko:kanji", "zh-Hant:kana"]);
    const korean = await run(
      { ko: { a: "주문 확인", b: "Order now" }, en: { a: "주문 확인", b: "x" } },
      {
        defaultLocale: "ko",
      },
    );
    expect(sites(korean, "untranslated")).toEqual(["en:a"]);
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
    namedRange: "Open {opens}–{closes}",
    numbers: "{from}–{to}",
    datedRange: "{from, date} to {to, date}",
    pages: "{start}–{end} of {total}",
    unit: "Takes {minutes} min",
    unitTight: "{hours}h left",
    price: "Only ${price}",
    euro: "{amount} €",
    code: "Pay {amount} USD",
    literalPrice: "Only $5",
    top: "TOP {n}",
    php: "PHP {version}",
    all: "ALL {count}",
    date: "Since 2024-01-15",
    time: "Opens at 9:30 AM",
    clock: "Opens at 17:00",
    hour: "Opens at 9am",
    verse: "John 3:16",
    late: "Ends 24:59",
    grouped: "Over 10,000 users",
    fine: "{n, number} items on {d, date}",
    plural: "{n, plural, one {# minute} other {# minutes}}",
    ratio: "Use 16:9 video",
    year: "Since 1999",
  };

  it("reports, at info, hand-built ranges, units, currencies, dates, times and grouped numbers", async () => {
    const result = await run({ en: messages });
    expect(sites(result, "hand-formatted-value")).toEqual(
      [
        "clock",
        "code",
        "date",
        "euro",
        "grouped",
        "hour",
        "literalPrice",
        "namedRange",
        "price",
        "range",
        "time",
        "unit",
        "unitTight",
      ].map((key) => `en:${key}`),
    );
    expect(of(result, "hand-formatted-value").every((d) => d.severity === "info")).toBe(true);
  });

  it("reports the default locale only, and reads an English clock hour in English only", async () => {
    const de = { ...messages, hour: "Treffen um 1 am Montag" };
    const result = await run({ en: { hour: "x" }, de }, { defaultLocale: "de" });
    expect(sites(result, "hand-formatted-value")).not.toContain("de:hour");
    expect(sites(result, "hand-formatted-value").every((site) => site.startsWith("de:"))).toBe(
      true,
    );
  });

  it("does not double-fire with count-without-plural on a unit", async () => {
    const result = await run(
      { en: { a: "{count} mins" } },
      { rules: { "count-without-plural": "warning" } },
    );
    expect(of(result, "count-without-plural")).toEqual([]);
    expect(sites(result, "hand-formatted-value")).toEqual(["en:a"]);
  });

  it("reads plural branches, the i18next syntax, and can be turned off", async () => {
    const plural = await run({ en: { a: "{n, plural, other {# hrs ago}}" } });
    expect(sites(plural, "hand-formatted-value")).toEqual(["en:a"]);
    const i18next = await run({ en: { a: "Costs {{price}} €" } }, { syntax: "i18next" });
    expect(sites(i18next, "hand-formatted-value")).toEqual(["en:a"]);
    const off = await run({ en: messages }, { rules: { "hand-formatted-value": "off" } });
    expect(of(off, "hand-formatted-value")).toEqual([]);
  });

  // A real app's own scanner, ported: what it finds, and the copy it leaves alone.
  const en = {
    minutesLeft: "{minutes} Minutes left",
    hoursTight: "{hours}hrs",
    hoursMinutes: "{h}h {m}m",
    daysAgo: "{count} days ago",
    copyright: "© 2026 Acme",
    copyrightTight: "©2025",
    perMonth: "$5 a month",
    costs: "Costs 5$.",
    signAfter: "{amount} $",
    pluralSign: "{count, plural, one {# $} other {# $}}",
    pluralDollar: "{count, plural, other {$# a month}}",
    codeAfterNumber: "5 USD",
    pluralMinutes: "{count, plural, one {# minute} other {# minutes}}",
    pluralAgo: "{count, plural, one {# day ago} other {# days ago}}",
    ...Object.fromEntries(
      [
        "{date}",
        "Starts {date} at {time}",
        "{period}",
        "Takes {duration}",
        "Updated {relativeTime}",
        "Page {page} of {total}",
        "{current} of {duration}",
        "{count} items",
        "{count} messages",
        "{figure} classroom minutes",
        "Create an account in {minutes, number} minutes",
        "{count, number} days ago",
        "{height}p",
        "{rate}×",
        "© {year} {organization}",
        "Minimum",
        "{name} joined a while ago",
        "USDT",
        "{priceUSD}",
        "usd",
        "TRY again",
        "THBX",
        "{price} a month",
        "{currency}",
        "!@#$%^&*",
        "Use a symbol (!@#$%)",
        "Tag#$",
        "!@$#%",
      ].map((text, index) => [`fine${index}`, text]),
    ),
  };
  const th = {
    thMinutes: "{count} นาที",
    thMinutesInClass: "{count} นาทีในห้องเรียน",
    thHours: "{hours} ชม.",
    thHoursTight: "{hours}ชั่วโมง",
    thPluralSeconds: "{count, plural, other {# วินาที}}",
    thClock: "เริ่ม {time} น.",
    thEra: "ปี พ.ศ. {year}",
    thDaysAgo: "{count} วันที่ผ่านมา",
    thWeeksAgo: "{count} สัปดาห์ที่แล้ว",
    thRole: "บทบาท: {role}",
    thMembers: "จัดการสมาชิก บทบาท และสิทธิ์",
  };

  const found = [
    "copyright",
    "copyrightTight",
    "costs",
    "daysAgo",
    "hoursMinutes",
    "hoursTight",
    "minutesLeft",
    "perMonth",
    "pluralDollar",
    "pluralSign",
    "signAfter",
    "codeAfterNumber",
  ];

  it("reads unit words, relative times, years and literal prices, and leaves values passed formatted alone", async () => {
    const result = await run({ en, th: { ...en, ...th } }, { rules: { untranslated: "off" } });
    expect(reported(result)).toEqual(found.map((key) => `en:${key}`).toSorted());
  });

  it("reads a plural's unit words with pluralUnits, and the Thai units in the locales listed", async () => {
    const result = await run(
      { en, th: { ...en, ...th } },
      {
        rules: {
          untranslated: "off",
          "hand-formatted-value": ["info", { locales: ["en", "th"], pluralUnits: true }],
        },
      },
    );
    const english = [...found, "pluralAgo", "pluralMinutes"];
    expect(reported(result)).toEqual(
      [
        ...english.map((key) => `en:${key}`),
        ...english.map((key) => `th:${key}`),
        ...Object.keys(th)
          .filter((key) => key !== "thRole" && key !== "thMembers")
          .map((key) => `th:${key}`),
      ].toSorted(),
    );
  });

  it("skips ignored keys, and reports an ignore entry that matches no key", async () => {
    const result = await run(
      { en: { copyright: "© 2026", minutes: "{n} minutes" } },
      { rules: { "hand-formatted-value": ["info", { ignore: ["copyright", "legal.*"] }] } },
    );
    expect(sites(result, "hand-formatted-value")).toEqual(["en:minutes"]);
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "ignore" entry "legal.*" of rule "hand-formatted-value" matches no key: remove it.',
    ]);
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
  type Style = SpacingStyle | Record<string, SpacingStyle>;
  const check = (style?: Style, catalogs?: Catalogs, locales?: string[]): Promise<CheckResult> =>
    run(catalogs ?? { en, ja }, {
      rules: {
        untranslated: "off",
        "cjk-latin-spacing": [
          "warning",
          {
            ...(style === undefined ? {} : { style }),
            ...(locales === undefined ? {} : { locales }),
          },
        ],
      },
    });

  it("is off by default", async () => {
    expect(of(await run({ en: { a: "A" }, ja: { a: "あ" } }), "cjk-latin-spacing")).toEqual([]);
  });

  it("asks for a space beside Latin words only by default (words)", async () => {
    expect(sites(await check(), "cjk-latin-spacing")).toEqual([
      "ja:before",
      "ja:number",
      "ja:placeholder",
      "ja:tight",
    ]);
  });

  it("asks for a space beside Latin words, numbers and placeholders with space", async () => {
    expect(sites(await check("space"), "cjk-latin-spacing")).toEqual([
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

  it("takes a style per locale, with shorter forms, and listed locales beside the map", async () => {
    const catalogs = {
      en: { a: "a", b: "b", c: "c" },
      ja: { a: "QR コード", b: "Wi-Fi接続", c: "QRコード" },
      "zh-Hant-TW": { a: "QR 碼", b: "3個", c: "c" },
      "zh-CN": { a: "QR码", b: "b", c: "c" },
      ko: { a: "QR코드", b: "b", c: "c" },
    };
    const perLocale = await check({ ja: "none", "zh-Hant": "space" }, catalogs);
    expect(sites(perLocale, "cjk-latin-spacing")).toEqual(["ja:a", "zh-Hant-TW:b"]);
    // zh-CN is listed and not in the map: it takes "words".
    const listed = await check({ ja: "none" }, catalogs, ["zh-CN"]);
    expect(sites(listed, "cjk-latin-spacing")).toEqual(["ja:a", "zh-CN:a"]);
    const allowed = await run(catalogs, {
      rules: {
        untranslated: "off",
        "cjk-latin-spacing": ["error", { style: "none", locales: ["ja"], allow: ["QR "] }],
      },
    });
    expect(sites(allowed, "cjk-latin-spacing")).toEqual([]);
  });

  // A real app's Japanese copy tests, ported: its Latin-word placeholders are spaced like words.
  const latinArgs = [
    "app",
    "chargeCurrency",
    "cueName",
    "emailAddress",
    "maxQuality",
    "provider",
    "quality",
    "settlementCurrency",
    "tier",
    "url",
  ];
  const faulty = [
    "QRコード",
    "商品IDを",
    "C++を使う",
    "有効なURL",
    "パートナーID",
    "{n, plural, other {受講者 #人}}",
    "{n, plural, other {# 件}}",
    "{name} さん",
    "期限は {date}",
    "上限 {count, plural, other {#人}}",
    "{count, plural, other {#件}} を選択",
    "{cueName}の設定",
    "{url}へのリンクを追加",
    "対応する{provider}",
    "1 回あたり最大# AI ユニット",
    "最大 5 件",
    "0 より大きい",
    "1,000 円",
    "<medium>{name}</medium> の承認",
    "を <medium>{academy}</medium>",
    "このページは{app}のアプリ内ブラウザー",
    "{tier}をリクエスト済み",
    "{chargeCurrency}から{settlementCurrency}への為替レート",
    "最大{maxQuality}で再生",
    "{quality}で{duration}の授業",
    "{os} で {browser} を使用",
  ];
  const right = [
    "QR コード",
    "商品 ID を",
    "Stripe、PromptPay",
    "3件",
    "{n, plural, other {受講者#人}}",
    "{name}さん",
    "期限は{date}",
    "上限{count, plural, other {#人}}に",
    "{cueName} の設定",
    "対応する {provider} の",
    "{count}個の QR コード",
    "残り：{share}",
    "1回あたり最大# AI ユニット",
    "1,000円",
    "容量は1 GB",
    "DRM 保護動画は 360p で再生",
    "ゲーム 3D モデル",
    "slate-900 のような",
    "UTF-8 で書く",
    // A Latin word ending in a digit meets Japanese as a number does: no space.
    "UTF-8で書く",
    "h1～h6に",
    "ver2に更新",
    "x1に設定",
    "<medium>{name}</medium>の承認",
    "<key>{modifier}</key> <key>↵</key> で保存",
    "このページは {app} のアプリ内ブラウザー",
    "{tier} をリクエスト済み",
    "{chargeCurrency} から {settlementCurrency} への為替レート",
    "{emailAddress} 宛てのメールボタンを追加",
    "このページに {url} を埋め込む",
    "{address}に電話をかけるボタンを追加する",
    "最大 {maxQuality} で再生",
    "{quality} で{duration}の授業",
    "納税者番号{taxId}",
    "{os}で{browser}を使用",
  ];

  it("spaces latinArgs like a Latin word, and reads a digit inside a Latin word as part of it", async () => {
    const messages = Object.fromEntries(
      [...faulty, ...right].map((text, index) => [`m${String(index).padStart(2, "0")}`, text]),
    );
    const result = await spacing({ latinArgs }, messages);
    expect(reported(result, "cjk-latin-spacing")).toEqual(
      faulty.map((_, index) => `ja:m${String(index).padStart(2, "0")}`),
    );
    const named = await spacing({ latinArgs }, { a: "{cueName}の設定" });
    expect(of(named, "cjk-latin-spacing").map((d) => d.message)).toEqual([
      '"a" (ja) has no space beside a Latin-word placeholder in "{cueName}の設定" (style "words").',
    ]);
  });

  it("skips ignored keys, and reports an ignore entry that matches no key", async () => {
    const result = await spacing(
      { ignore: ["search.keywords.*", "terms.gone"] },
      { "search.keywords.limit": "受講者 1日の上限", other: "受講者 1日の上限" },
    );
    expect(sites(result, "cjk-latin-spacing")).toEqual(["ja:other"]);
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "ignore" entry "terms.gone" of rule "cjk-latin-spacing" matches no key: remove it.',
    ]);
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

  it("reads i18next plural, ordinal and context suffixes as no part of the key", async () => {
    const result = await run(
      {
        en: {
          item_one: "{{count}} item",
          item_other: "{{count}} items",
          place_ordinal_few: "{{count}}rd",
          friend_male: "A friend",
          friend_male_one: "{{count}} friend",
          Bad_Key: "x",
        },
      },
      { syntax: "i18next", rules: { "key-case": "warning" } },
    );
    expect(sites(result, "key-case")).toEqual(["en:Bad_Key"]);
  });

  it("reads the key inside its namespace", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.ts": "export {};",
        "locales/en/Admin_Panel.ts": catalogModule({ title: "T", Sub_Title: "S" }),
      }),
      {
        catalogs: "locales/{locale}/{namespace}.ts",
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
      "The catalog locales/en.ts holds 5 messages, more than 4: split it, so pages load only the words they use.",
    ]);
  });
});

const RULES_TS = `import type { CustomCheckRule } from "@typedintl/core/config";

export default [
  {
    id: "app/loud",
    severity: "warning",
    check: (message) => (message.message.includes("!") ? "shouts" : undefined),
  },
] satisfies CustomCheckRule[];
`;
const RULES_CJS = `module.exports = [
  { id: "app/loud", severity: "warning", check: (m) => (m.message.includes("!") ? "shouts" : undefined) },
];
`;
const project = (rulesFile: string, rules: string): Record<string, string> => ({
  "config/typedintl.config.ts": `export default {
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "locales/{locale}.ts",
  include: ["src/**/*.ts"],
  rules: { "app/loud": "error", "unused-key": "off" },
  customRules: "./${rulesFile}",
};
`,
  [`config/${rulesFile}`]: rules,
  "locales/en.ts": catalogModule({ a: "Go!" }),
  "locales/de.ts": catalogModule({ a: "Los" }),
  "src/app.ts": "export {};",
});

describe("custom rules", () => {
  const vendor = {
    id: "app/no-vendor-names",
    locales: ["en", "de"],
    check: ({ key, text }: CheckMessage) =>
      key !== "billing.poweredBy" && /\bStripe\b/u.test(text) ? "names a vendor" : undefined,
  } satisfies CustomCheckRule;
  const withAllow = (allow: unknown): CheckRunOptions => ({
    customRules: [invalidRule({ ...vendor, allow })],
  });
  const catalogs = {
    en: { pay: "Pay with Stripe", billing: { poweredBy: "Powered by Stripe" }, ok: "Pay {amount}" },
    de: { pay: "Mit Stripe zahlen", billing: { poweredBy: "Mit Stripe" }, ok: "Zahle {amount}" },
    th: { pay: "จ่ายด้วย Stripe", billing: { poweredBy: "Stripe" }, ok: "จ่าย {amount}" },
  };

  it("reports a rule's findings with its severity, in its locales", async () => {
    const result = await run(catalogs, {}, { customRules: [vendor] });
    expect(sites(result, "app/no-vendor-names")).toEqual(["de:pay", "en:pay"]);
    expect(of(result, "app/no-vendor-names")[0]?.severity).toBe("error");
    expect(of(result, "app/no-vendor-names")[0]?.message).toBe('"pay" (de): names a vendor');
    expect(result.passed).toBe(false);
  });

  it("gives the message its key, locale, args, text and default message, and no AST", async () => {
    const seen: unknown[] = [];
    await run(
      {
        en: { a: "Hi {name}, {n, plural, one {# item} other {# items}}" },
        de: { a: "Hallo {name}" },
      },
      { rules: { "icu-parity": "off" } },
      {
        customRules: [
          {
            id: "app/spy",
            check: (message) => {
              seen.push({
                locale: message.locale,
                key: message.key,
                text: message.text,
                args: message.args.map((arg) => `${arg.name}:${arg.kind}`),
                ast: "ast" in message,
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
        ast: false,
        defaultMessage: "Hi {name}, {n, plural, one {# item} other {# items}}",
        namespace: "",
      },
      {
        locale: "en",
        key: "a",
        text: "Hi ,\nitem\nitems",
        args: ["name:plain", "n:plural"],
        ast: false,
        defaultMessage: "Hi {name}, {n, plural, one {# item} other {# items}}",
        namespace: "",
      },
    ]);
  });

  it("takes rules severities, finding severities and several findings", async () => {
    const result = await run(
      catalogs,
      { rules: { "app/no-vendor-names": "info" } },
      {
        customRules: [
          vendor,
          {
            id: "app/many",
            severity: "warning",
            check: ({ key }) => (key === "ok" ? ["one", { message: "two", severity: "info" }] : []),
          },
        ],
      },
    );
    expect(of(result, "app/no-vendor-names").map((d) => d.severity)).toEqual(["info", "info"]);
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
  });

  it("reports a throwing rule once, with its stack and severity, and stops running it", async () => {
    let calls = 0;
    const result = await run(
      catalogs,
      {},
      {
        customRules: [
          {
            id: "app/throws",
            severity: "warning",
            check: () => {
              calls++;
              throw new Error("boom");
            },
          },
        ],
      },
    );
    expect(calls).toBe(1);
    const [finding, ...rest] = of(result, "app/throws");
    expect(rest).toEqual([]);
    expect(finding?.severity).toBe("warning");
    expect(finding?.message).toMatch(
      /^The rule threw on "[^"]+" \([a-z]+\) and does not run again in this check: Error: boom\n {4}at /u,
    );
  });

  it("reports a rule that returns a promise once: check must be synchronous", async () => {
    let calls = 0;
    const result = await run(
      catalogs,
      {},
      {
        customRules: [
          invalidRule({
            id: "app/async",
            // oxlint-disable-next-line typescript/require-await -- an async rule, on purpose
            check: async () => {
              calls++;
              return "late";
            },
          }),
        ],
      },
    );
    expect(calls).toBe(1);
    expect(of(result, "app/async").map((d) => d.message)).toEqual([
      "check must be synchronous: it returned a promise, so the rule does not run in this check.",
    ]);
  });

  it("rejects a rules entry for an undeclared custom rule, a bad rule and a duplicate", async () => {
    await expect(loadRules({ "app/nope": "off" })).rejects.toThrow(
      'rules: unknown custom rule "app/nope": no customRules module is set',
    );
    await expect(run(catalogs, { rules: { "app/nope": "off" } })).rejects.toThrow(
      'rules: unknown custom rule "app/nope": no customRules module is set',
    );
    await expect(
      run(catalogs, { rules: { "app/nope": "off" } }, { customRules: [vendor] }),
    ).rejects.toThrow('rules: unknown custom rule "app/nope": not in the customRules module');
    await expect(
      run(catalogs, {}, { customRules: [invalidRule({ id: "nope", check: () => undefined })] }),
    ).rejects.toThrow('0.id: expected a custom rule ID "scope/name"');
    await expect(
      run(catalogs, {}, { customRules: [invalidRule({ ...vendor, keys: ["a"] })] }),
    ).rejects.toThrow('0: unknown key "keys"; valid keys: id, severity, locales, allow, check');
    await expect(run(catalogs, {}, { customRules: [vendor, vendor] })).rejects.toThrow(
      '1.id: the custom rule "app/no-vendor-names" is declared twice',
    );
  });

  // A real app's vendor-name guard, ported: an allow list, each entry with keys, names and a
  // reason, and every key glob that allows nothing reported.
  it("lets an allow entry's findings through by key and match, and reports a key glob that lets none", async () => {
    const names = {
      id: "app/vendor-names",
      allow: [
        { keys: ["billing.stripe*"], matches: ["Stripe"], reason: "The academy's own account." },
        { keys: ["pay", "gone.*"], matches: ["Stripe"], reason: "Paying through Stripe." },
        { keys: ["ok"], reason: "Nothing here names a vendor any more." },
      ],
      check: ({ text }: CheckMessage) =>
        [...text.matchAll(/Stripe|Google/gu)].map(([name]) => ({
          message: `names ${name}`,
          match: name,
        })),
    } satisfies CustomCheckRule;
    const result = await run(
      {
        en: {
          pay: "Pay with Stripe",
          billing: { stripeConnect: "Connect Stripe or Google", card: "Stripe card" },
          ok: "Pay {amount}",
        },
      },
      { rules: { "stale-config-entry": "warning" } },
      { customRules: [names] },
    );
    expect(of(result, "app/vendor-names").map((d) => `${d.key}: ${d.message}`)).toEqual([
      'billing.stripeConnect: "billing.stripeConnect" (en): names Google',
      'billing.card: "billing.card" (en): names Stripe',
    ]);
    expect(of(result, "stale-config-entry").map((d) => d.message)).toEqual([
      'The "allow" entry "gone.*" of rule "app/vendor-names" lets no finding through: remove it.',
      'The "allow" entry "ok" of rule "app/vendor-names" lets no finding through: remove it.',
    ]);
  });

  it("asks every allow entry for its keys and a reason", async () => {
    await expect(run(catalogs, {}, withAllow([{ keys: ["pay"], reason: " " }]))).rejects.toThrow(
      "0.allow.0.reason: say why the entry allows its findings",
    );
    await expect(run(catalogs, {}, withAllow([{ keys: [], reason: "why" }]))).rejects.toThrow(
      "0.allow.0.keys: list at least one key",
    );
  });

  it.each([
    ["an ES module", "typedintl.rules.ts", RULES_TS],
    ["a CommonJS module", "typedintl.rules.cjs", RULES_CJS],
  ])("loads the rules from %s, relative to the config", async (_kind, file, rules) => {
    const root = onDisk(project(file, rules));
    const sources = createDiskSourceProvider(root);
    const config = await loadCliConfig(sources, "config/typedintl.config.ts");
    expect(config.customRules).toBe(`config/${file}`);
    const result = await checkProject(sources, config);
    expect(sites(result, "app/loud")).toEqual(["en:a"]);
    expect(of(result, "app/loud")[0]?.severity).toBe("error");
  });

  it("never imports the rules module when only the config is loaded (as the plugins do)", async () => {
    const root = onDisk(
      project("typedintl.rules.ts", 'throw new Error("the rules module was imported");\n'),
    );
    const sources = createDiskSourceProvider(root);
    const config = await loadCliConfig(sources, "config/typedintl.config.ts");
    expect(config.customRules).toBe("config/typedintl.rules.ts");
    await expect(checkProject(sources, config)).rejects.toThrow(
      "Cannot load the custom rules config/typedintl.rules.ts: the rules module was imported",
    );
  });

  it("reads a module path from a JSON config, and refuses one outside the root", async () => {
    const root = onDisk({
      "typedintl.config.json": JSON.stringify({ customRules: "./rules.mjs" }),
      "rules.mjs": "export default [];\n",
      "locales/en.ts": catalogModule({ a: "A" }),
    });
    const sources = createDiskSourceProvider(root);
    const config = await loadCliConfig(sources);
    expect((await checkProject(sources, config)).passed).toBe(true);
    await expect(
      checkProject(sources, { ...config, customRules: "../outside.mjs" }),
    ).rejects.toThrow("resolves outside the");
    await expect(
      checkProject(createMemorySourceProvider({}), { customRules: "./rules.mjs" }),
    ).rejects.toThrow('customRules "./rules.mjs" is a module, which needs a disk source');
  });

  it("rejects a misspelt rule option, options on a rule without any, a misspelt rule, and options in overrides", async () => {
    await expect(loadRules({ untranslated: ["warning", { alow: [] }] })).rejects.toThrow(
      'unknown option "alow" (did you mean "allow"?); valid options: allow, ignore, minWords',
    );
    await expect(loadRules({ "unused-key": ["warning", {}] })).rejects.toThrow(
      '"unused-key" takes no options: set a severity',
    );
    await expect(loadRules({ "missing-keys": "off" })).rejects.toThrow(
      'unknown rule "missing-keys" (did you mean "missing-key"?)',
    );
    const overrides = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({
        overrides: [{ files: ["src/**"], rules: { untranslated: ["warning", { minWords: 1 }] } }],
      }),
    });
    await expect(loadCliConfig(overrides)).rejects.toThrow(
      'overrides set a severity only: set the options of "untranslated" in rules',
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
  const catalog = catalogModule({ a: "A", b: "B", c: "C" });

  it("reports, at info, when the project has a locale written without spaces", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.tsx": source,
        "src/app.test.tsx": source,
        "locales/en.ts": catalog,
        "locales/ja.ts": catalog,
      }),
      { catalogs: ["locales/*.ts"], workers: false, rules: { untranslated: "off" } },
    );
    expect(
      of(result, "space-joined-translations").map((d) => `${d.file}:${d.line}:${d.column}`),
    ).toEqual([
      "src/app.tsx:2:27",
      "src/app.tsx:3:28",
      "src/app.tsx:4:40",
      "src/app.tsx:7:35",
      "src/app.tsx:8:35",
    ]);
    expect(of(result, "space-joined-translations")[0]?.severity).toBe("info");
  });

  it("is silent without such a locale", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.tsx": source,
        "locales/en.ts": catalog,
        "locales/de.ts": catalog,
      }),
      { catalogs: ["locales/*.ts"], workers: false, rules: { untranslated: "off" } },
    );
    expect(of(result, "space-joined-translations")).toEqual([]);
  });

  // A real app's lint rule, ported: its fixtures, with its translators bound as typedintl binds them.
  const valid: Record<string, string> = {
    joinSentences:
      'const text = joinSentences(locale, [t("help"), isOff ? t("offReason") : null]);',
    wordList: 'const className = ["flex", isOpen ? "gap-2" : "gap-1"].join(" ");',
    variableList: 'const text = lines.join(" ");',
    comma: 'const text = [t("a"), t("b")].join(", ");',
    value: 'const text = `${t("price")} ${amount}`;',
    separator:
      'const view = (\n  <>\n    {t("a", { link })}\n    {sentenceSeparator(locale)}\n    {t("b")}\n  </>\n);',
    methods: 'const text = [t.has("a"), t.raw("b")].join(" ");',
    lines: 'const view = (\n  <p>\n    {t("a")}\n    {t("b")}\n  </p>\n);',
    link: 'const view = <p>{t("a")} <Link href="/x">{label}</Link></p>;',
    spaceValue: "const text = ` ${amount}`;",
    mailSeparator:
      'const view = (\n  <BodyText>\n    {ctx.t("a")}\n    {sentenceSeparator(ctx.locale)}\n    {ctx.t("b")}\n  </BodyText>\n);',
    otherObject: 'const text = `${api.t("a")} ${om.s("b")}`;',
  };
  const invalid: Record<string, string> = {
    wrapped: 'const text = [t("a") as string, (t("b") satisfies string)].join(" ");',
    array: 'const text = [t("a"), t("b")].join(" ");',
    filtered: 'const text = [t("a"), isOff ? t("b") : undefined].filter(Boolean).join(" ");',
    named: 'const text = [tPages("title"), tPages("message")].join(" ");',
    template: 'const text = `${t("a")} ${t("b")}`;',
    jsx: 'const view = <p>{t("a")} {t("b")}</p>;',
    richText: 'const view = (\n  <>\n    {t("a", { link })}{" "}\n    {t("b")}\n  </>\n);',
    match: 'const text = `${t.match("a", status)} ${t("b")}`;',
    namedMatch: 'const parts = [tPages.match("title", status), note].join(" ");',
    jsxLines: 'const view = (\n  <>\n    {t("a")}{" "}\n    {t("b", { name })}\n  </>\n);',
    appended: 'const text = description + ` ${t("notCharged")}`;',
    plusThenTemplate: 'const text = intro + t("a") + " " + t("b");',
    mailJsx: 'const view = (\n  <BodyText>\n    {ctx.t("a")} {ctx.t("b")}\n  </BodyText>\n);',
    mailPreview: 'const preview = `${isOtp ? ctx.s("a") : ctx.s(heading)} ${ctx.s("b")}`;',
  };
  const fixtures = async (cases: Record<string, string>, extra: Record<string, string> = {}) => {
    const files: Record<string, string> = {
      ...extra,
      "locales/en.ts": catalog,
      "locales/ja.ts": catalog,
    };
    for (const [name, code] of Object.entries(cases)) {
      files[`src/${name}.tsx`] =
        `const t = useTranslations();\nconst tPages = useTranslations("pages");\nexport ${code}\n`;
    }
    const result = await checkProject(createMemorySourceProvider(files), {
      catalogs: ["locales/*.ts"],
      workers: false,
      translationFunctions: ["ctx.s"],
      rules: { untranslated: "off" },
    });
    return of(result, "space-joined-translations").map((d) => (d.file ?? "").slice(4, -4));
  };

  it("finds the joins of a real app's lint fixtures, and leaves its valid ones alone", async () => {
    expect(await fixtures(valid, { "src/x/__tests__/x.test.tsx": invalid["array"] ?? "" })).toEqual(
      [],
    );
    expect([...new Set(await fixtures(invalid))].toSorted()).toEqual(
      Object.keys(invalid).toSorted(),
    );
    const three = await fixtures({
      typed:
        'const a = t("a") + ` ` + t("b");\nexport const b = [t("a"), t("b")].join(` `);\nexport const c = t("a") + (" " as const) + t("b");',
    });
    expect(three).toEqual(["typed", "typed", "typed"]);
  });

  it("joins a translation to prose only, the same in every form", async () => {
    const quiet = {
      styles: 'const text = [styles.base, t("a")].join(" ");',
      stylesTitle: 'const text = [styles.title, t("a")].join(" ");',
      userTitle: 'const text = [t("a"), user.title].join(" ");',
      className: 'const text = [t("a"), className].join(" ");',
      spread: 'const text = [t("a"), ...rest].join(" ");',
      count: 'const text = [t("a"), count].join(" ");',
      plusValue: 'const text = t("a") + " " + count;',
      templateValue: 'const text = `${t("a")} ${name}`;',
      token: 'const text = ["flex", t("a")].join(" ");',
    };
    const loud = {
      arrayNote: 'const text = [t("a"), note].join(" ");',
      plusNote: 'const text = t("a") + " " + note;',
      templateNote: 'const text = `${t("a")} ${props.description}`;',
      plusBefore: 'const text = errorMessage + " " + t("a");',
      phrase: 'const text = [t("a"), "Try again later."].join(" ");',
    };
    expect(await fixtures(quiet)).toEqual([]);
    expect([...new Set(await fixtures(loud))].toSorted()).toEqual(Object.keys(loud).toSorted());
  });

  it("reads Thai and other spaced-sentence scripts as spacing their sentences", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "src/app.tsx": source,
        "locales/en.ts": catalog,
        "locales/th.ts": catalog,
      }),
      { catalogs: ["locales/*.ts"], workers: false, rules: { untranslated: "off" } },
    );
    expect(of(result, "space-joined-translations")).toEqual([]);
  });

  it("finds them with scan workers on disk", async () => {
    const root = onDisk({
      "src/app.tsx": source,
      "locales/en.ts": catalog,
      "locales/zh-CN.ts": catalog,
    });
    const result = await checkProject(createDiskSourceProvider(root), {
      catalogs: ["locales/*.ts"],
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
    {/* typedintl-ignore-next-line a product name, without the dashes */}
    <p>Acme Docs</p>
    {/* typedintl-ignore-next-line -- nothing here */}
    <p>{"   "}</p>
  </div>
);
`;

  it.each([false, 2] as const)(
    "asks for a reason after --, and reports a comment that silences nothing (workers: %s)",
    async (workers) => {
      const root = onDisk({ "src/a.tsx": source, "locales/en.ts": catalogModule({}) });
      const result = await checkProject(createDiskSourceProvider(root), {
        catalogs: ["locales/*.ts"],
        include: ["src/**/*.tsx"],
        workers,
      });
      expect(of(result, "hardcoded-text")).toEqual([]);
      expect(of(result, "suppression-without-reason").map((d) => d.line)).toEqual([5, 7]);
      expect(of(result, "suppression-without-reason")[0]?.severity).toBe("info");
      expect(of(result, "stale-suppression").map((d) => d.line)).toEqual([9]);
      expect(of(result, "stale-suppression")[0]?.severity).toBe("info");
    },
  );

  it("reads a directive only at the start of a comment, not one a comment names", async () => {
    const root = onDisk({
      "src/a.tsx": [
        "// Rules are silenced with typedintl-ignore-next-line -- a reason, above the line.",
        "export const note = 1;",
        "/**",
        " * typedintl-ignore-next-line -- a product name",
        " */",
        "export const A = () => <p>Acme Cloud</p>;",
        "/* See typedintl-ignore-next-line in the docs. */",
        "export const B = () => <p>Hello there</p>;",
        "",
      ].join("\n"),
      "locales/en.ts": catalogModule({}),
    });
    const result = await checkProject(createDiskSourceProvider(root), {
      catalogs: ["locales/*.ts"],
      include: ["src/**/*.tsx"],
      workers: false,
    });
    expect(of(result, "stale-suppression")).toEqual([]);
    expect(of(result, "hardcoded-text").map((d) => d.line)).toEqual([8]);
  });

  it("reports a comment on a key the types now resolve as stale", async () => {
    const root = onDisk({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler" },
        include: ["src"],
      }),
      "locales/en.ts": catalogModule({ status: { active: "Active", inactive: "Inactive" } }),
      "src/app.ts": [
        "declare function useTranslations(): (key: string) => string;",
        'export function label(status: "active" | "inactive", other: string): string[] {',
        "  const t = useTranslations();",
        "  return [",
        "    // typedintl-ignore-next-line -- the status was a plain string",
        "    t(`status.${status}`),",
        "    // typedintl-ignore-next-line -- any key at all",
        "    t(other),",
        "  ];",
        "}",
        "",
      ].join("\n"),
    });
    mkdirSync(path.join(root, "node_modules"), { recursive: true });
    symlinkSync(
      path.dirname(require.resolve("typescript/package.json")),
      path.join(root, "node_modules/typescript"),
      "junction",
    );
    const result = await checkProject(createDiskSourceProvider(root), {
      catalogs: ["locales/*.ts"],
      include: ["src/**/*.ts"],
      workers: false,
    });
    expect(of(result, "dynamic-key")).toEqual([]);
    expect(of(result, "stale-suppression").map((d) => d.line)).toEqual([5]);
  });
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
    expect(of(result, "stale-config-entry")[0]?.severity).toBe("info");
  });

  it("names the package's config in a workspace", async () => {
    const sources = createMemorySourceProvider({
      "package.json": JSON.stringify({ name: "root" }),
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "apps/web/package.json": JSON.stringify({ name: "web" }),
      "apps/web/.typedintlrc.json": JSON.stringify({ ignoreUnused: ["gone"] }),
      "apps/web/locales/en.ts": catalogModule({ a: "A" }),
      "apps/web/src/app.ts": 't("a");',
    });
    const result = await checkWorkspace(sources);
    expect(of(result, "stale-config-entry").map((d) => d.file)).toEqual([
      "apps/web/.typedintlrc.json",
    ]);
  });
});
