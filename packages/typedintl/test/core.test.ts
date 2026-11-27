import { isFn, isObj, own } from "@typedintl/shared";
import { describe, expect, it } from "vitest";
import {
  TYPEDINTL_VERSION,
  composeCatalogs,
  createIntl,
  createTestIntl,
  msg,
  simpleSyntax,
  variableList,
  type LocaleShape,
  type SyntaxAdapter,
} from "../src/core/index.js";

function deferred() {
  let resolve!: (v: Record<string, unknown>) => void;
  const promise = new Promise<Record<string, unknown>>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function invokeFn(fn: unknown, ...args: unknown[]): unknown {
  if (!isFn(fn)) throw new TypeError("Expected callable translation function");
  return fn(...args);
}

function invokePropFn(target: object, prop: string, ...args: unknown[]): unknown {
  return invokeFn(Reflect.get(target, prop), ...args);
}

function roundTripGreetingDescriptor(raw: string): {
  readonly $typedintl: 1;
  readonly key: "greeting";
  readonly params: { readonly name: string };
} {
  const parsed: unknown = JSON.parse(raw);
  if (
    !isObj(parsed) ||
    parsed["$typedintl"] !== 1 ||
    parsed["key"] !== "greeting" ||
    !isObj(parsed["params"]) ||
    typeof parsed["params"]["name"] !== "string"
  ) {
    throw new Error("Expected serialized greeting descriptor");
  }
  return {
    $typedintl: 1,
    key: "greeting",
    params: { name: parsed["params"]["name"] },
  };
}

function loadAsyncTestCatalog(
  loadCalls: string[],
  locale: string,
  ns: string | undefined,
  dNs: Promise<Record<string, unknown>>,
  dFr: Promise<Record<string, unknown>>,
  dTh: Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  loadCalls.push(`${locale}:${ns ?? ""}`);
  if (ns === "checkout.cart") return dNs;
  return locale === "fr" ? dFr : dTh;
}

function createRetryingLoader() {
  let attempts = 0;
  return {
    getAttempts: () => attempts,
    load: (): Promise<Record<string, unknown>> => {
      attempts++;
      if (attempts === 1) return Promise.reject(new Error("network"));
      return Promise.resolve({ hi: "Salut" });
    },
  };
}

function missingStringSlot(): string {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberate missing slot in fallback locale test
  return undefined as unknown as string;
}

function resolveCountPluralKey(
  key: string,
  _locale: string,
  params: Record<string, unknown> | undefined,
  has: (k: string) => boolean,
): string | undefined {
  const count = own(params, "count");
  if (typeof count === "number") {
    const cand = `${key}_${count === 1 ? "one" : "other"}`;
    if (has(cand)) return cand;
  }
  return undefined;
}

const en = {
  greeting: "Hello {name}!",
  plain: "Welcome",
  math: "1 < 2 and 3 > 1",
  rich: "Click <link>{label}</link> or <br/>wait",
  nested: "<a>hello <b>{name}</b></a>",
  common: {
    something: {
      123: {
        aaaa: "Numeric {val}",
      },
    },
    steps: ["Step 1", "Step 2", "Step 3"],
    tips: variableList(["Tip {n}", "Tip B"]),
    roles: {
      admin: "Admin",
      member: "Member {name}",
    },
    faq: [
      { q: "Cost for {plan}?", a: "Free forever" },
      { q: "Support?", a: "Email <link>us</link>" },
    ],
    http: {
      404: "Not Found",
      500: "Server Error",
    },
  },
} as const;

const th: LocaleShape<typeof en> = {
  greeting: "สวัสดี {name}!",
  plain: "ยินดีต้อนรับ",
  math: "1 < 2 และ 3 > 1",
  rich: "คลิก <link>{label}</link> หรือ <br/>รอ",
  nested: "<a>สวัสดี <b>{name}</b></a>",
  common: {
    something: {
      123: {
        aaaa: "ตัวเลข {val}",
      },
    },
    steps: ["ขั้น 1", "ขั้น 2", "ขั้น 3"],
    tips: variableList(["เคล็ดลับ {n}"]),
    roles: {
      admin: "ผู้ดูแล",
      member: "สมาชิก {name}",
    },
    faq: [
      { q: "ค่าใช้จ่าย {plan}?", a: "ฟรี" },
      { q: "ช่วยเหลือ?", a: "อีเมล <link>เรา</link>" },
    ],
    http: {
      404: "ไม่พบ",
      500: "เซิร์ฟเวอร์ผิดพลาด",
    },
  },
};

describe("typedintl core", () => {
  it("exports version constant", () => {
    expect(TYPEDINTL_VERSION).toBe("0.0.0");
  });

  it("supports simpleSyntax interpolation, missing params, and rich-text tags", () => {
    expect(simpleSyntax.format("Hi {name} #{n}", { name: "Ada", n: 0 }, "en")).toBe("Hi Ada #0");
    expect(simpleSyntax.format("Hi {name}", {}, "en")).toBe("Hi {name}");
    expect(simpleSyntax.format("1 < 2 and 3 > 1", undefined, "en")).toBe("1 < 2 and 3 > 1");

    expect(
      simpleSyntax.formatToParts?.("Click <link>{label}</link><br/>", { label: "here" }, "en"),
    ).toEqual([
      { type: "text", value: "Click " },
      { type: "tag", name: "link", children: [{ type: "text", value: "here" }] },
      { type: "tag", name: "br", children: [] },
    ]);

    expect(
      simpleSyntax.format(
        "<a>hi <b>{name}</b></a><br/>",
        {
          name: "Ada",
          a: (c: string) => `[${c}]`,
          b: (c: string) => `*${c}*`,
          br: () => "!",
        },
        "en",
      ),
    ).toBe("[hi *Ada*]!");

    const el = { tag: "a" };
    expect(
      simpleSyntax.format(
        "Go <link>{x}</link>",
        { x: "now", link: (c: string) => ({ el, c }) },
        "en",
      ),
    ).toEqual(["Go ", { el, c: "now" }]);

    expect(simpleSyntax.format("Plain <b>text</b>", undefined, "en")).toBe("Plain text");
  });

  it("supports Selector API, numeric keys, string keys, and scopes", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    expect(intl.t("greeting", { name: "Ada" })).toBe("Hello Ada!");
    expect(intl.t(($) => $.greeting, { name: "Ada" })).toBe("Hello Ada!");
    expect(intl.t(($) => $.common.something[123].aaaa, { val: 42 })).toBe("Numeric 42");
    expect(intl.t("common.something.123.aaaa", { val: 42 })).toBe("Numeric 42");

    const tCommon = intl.t.scope("common");
    expect(tCommon("something.123.aaaa", { val: 7 })).toBe("Numeric 7");
    expect(tCommon(($) => $.something[123].aaaa, { val: 9 })).toBe("Numeric 9");
    expect(tCommon.scope("something")("123.aaaa", { val: 1 })).toBe("Numeric 1");
  });

  it("supports JSON-serializable msg() descriptors", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    const d1 = msg("greeting", { name: "Grace" });
    expect(d1).toEqual({ $typedintl: 1, key: "greeting", params: { name: "Grace" } });
    const roundTripped = roundTripGreetingDescriptor(JSON.stringify(d1));
    expect(intl.t(roundTripped)).toBe("Hello Grace!");

    const d2 = msg<typeof en>(($) => $.common.something[123].aaaa, { val: 99 });
    expect(d2).toEqual({ $typedintl: 1, key: "common.something.123.aaaa", params: { val: 99 } });
    expect(intl.t(d2)).toBe("Numeric 99");

    const d3 = msg("plain");
    expect("params" in d3).toBe(false);
    expect(intl.t(d3)).toBe("Welcome");
  });

  it("supports t.list, t.map, t.match, variableList, and composeCatalogs", () => {
    const a = { common: { ok: "OK", onlyA: "A" } } as const;
    const b = { common: { ok: "Okay", onlyB: "B" }, auth: { login: "Login" } } as const;
    const merged = composeCatalogs(a, b);
    expect(merged).toEqual({
      common: { ok: "Okay", onlyA: "A", onlyB: "B" },
      auth: { login: "Login" },
    });
    expect(a.common.ok).toBe("OK");

    const intl = createIntl({ defaultLocale: "en", locales: { en, th } });
    expect(intl.t.list(($) => $.common.steps)).toEqual(["Step 1", "Step 2", "Step 3"]);
    expect(intl.t.list("common.tips", { n: 1 })).toEqual(["Tip 1", "Tip B"]);
    expect(intl.t.map(($) => $.common.roles, { name: "Ada" })).toEqual({
      admin: "Admin",
      member: "Member Ada",
    });
    expect(
      intl.t.map(
        ($) => $.common.faq,
        (item, i) => ({
          i,
          q: item.q({ plan: "Pro" }),
          a: item.a({ link: (c) => `[${c}]` }),
        }),
      ),
    ).toEqual([
      { i: 0, q: "Cost for Pro?", a: "Free forever" },
      { i: 1, q: "Support?", a: "Email [us]" },
    ]);
    expect(intl.t.map("common.faq", (item, i) => `${i}:${item.q({ plan: "Team" })}`)).toEqual([
      "0:Cost for Team?",
      "1:Support?",
    ]);
    expect(intl.t.match(($) => $.common.roles, "member", { name: "Ada" })).toBe("Member Ada");
    expect(intl.t.match("common.http", 404)).toBe("Not Found");
  });

  it("handles race-safe setLocale, deduplicated preloadLocale/loadNamespace, and ESM modules", async () => {
    const loadCalls: string[] = [];
    const dFr = deferred();
    const dTh = deferred();
    const dNs = deferred();

    const intl = createIntl({
      defaultLocale: "en",
      fallbackLocale: "en",
      locales: {
        en: { hello: "Hello", default: "DefaultKey" } as const,
        fr: undefined as { hello: string; default?: string } | undefined,
        th: undefined as { hello: string } | undefined,
      },
      load: (locale, ns) =>
        loadAsyncTestCatalog(loadCalls, locale, ns, dNs.promise, dFr.promise, dTh.promise),
    });

    const seenLocales: string[] = [];
    const unsub = intl.subscribe((l) => {
      seenLocales.push(l);
    });

    // Concurrent preloadLocale deduplication and no locale activation
    const pPre1 = intl.preloadLocale("th");
    const pPre2 = intl.preloadLocale("th");
    expect(loadCalls).toEqual(["th:"]);
    expect(intl.getLocale()).toBe("en");

    // Start slow fr switch, then fast th switch
    const pFr = intl.setLocale("fr");
    const pTh = intl.setLocale("th");
    expect(loadCalls).toEqual(["th:", "fr:"]);

    dTh.resolve({ hello: "สวัสดี" });
    await Promise.all([pPre1, pPre2, pTh]);
    expect(intl.getLocale()).toBe("th");
    expect(seenLocales).toEqual(["th"]);

    // Slow fr resolves later -> must NOT overwrite active th
    dFr.resolve({ [Symbol.toStringTag]: "Module", default: { hello: "Bonjour" } });
    await pFr;
    expect(intl.getLocale()).toBe("th");
    expect(seenLocales).toEqual(["th"]);
    expect(intl.t("hello")).toBe("สวัสดี");

    // Switching back to fr uses cached catalog without re-loading
    await intl.setLocale("fr");
    expect(intl.getLocale()).toBe("fr");
    expect(intl.t("hello")).toBe("Bonjour");
    expect(loadCalls).toEqual(["th:", "fr:"]);

    // Catalog key named "default" is preserved on non-module objects
    await intl.setLocale("en");
    expect(intl.t("default")).toBe("DefaultKey");

    // Deduplicated nested loadNamespace
    const n1 = intl.loadNamespace("checkout.cart");
    const n2 = intl.loadNamespace("checkout.cart");
    dNs.resolve({ total: "Total" });
    await Promise.all([n1, n2]);
    expect(loadCalls).toEqual(["th:", "fr:", "en:checkout.cart"]);
    expect(invokeFn(intl.t, "checkout.cart.total")).toBe("Total");

    unsub();
    await intl.setLocale("th");
    expect(seenLocales).toEqual(["th", "fr", "en"]);
  });

  it("allows retry if load rejects", async () => {
    const retry = createRetryingLoader();
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi" }, fr: undefined as { hi: string } | undefined },
      load: () => retry.load(),
    });

    await expect(intl.preloadLocale("fr")).rejects.toThrow("network");
    await intl.preloadLocale("fr");
    await intl.setLocale("fr");
    expect(intl.t("hi")).toBe("Salut");
    expect(retry.getAttempts()).toBe(2);
  });

  it("never throws on runtime misses, falls back, and emits onMissing", () => {
    const events: unknown[] = [];
    const intl = createIntl({
      defaultLocale: "th",
      fallbackLocale: "en",
      locales: {
        en: { onlyEn: "From EN", listEn: ["A", "B"] },
        th: { onlyEn: missingStringSlot() },
      },
      onMissing: (e) => {
        events.push(e);
      },
    });

    expect(intl.t("onlyEn")).toBe("From EN");
    expect(invokeFn(intl.t, "missing.key")).toBe("");
    expect(invokePropFn(intl.t, "list", "listEn")).toEqual(["A", "B"]);
    expect(invokePropFn(intl.t, "list", "missing.list")).toEqual([]);
    expect(invokePropFn(intl.t, "map", "missing.map")).toEqual({});

    expect(events).toEqual([
      { locale: "th", key: "onlyEn", fallbackLocale: "en" },
      { locale: "th", key: "missing.key" },
      { locale: "th", key: "listEn", fallbackLocale: "en" },
      { locale: "th", key: "missing.list" },
      { locale: "th", key: "missing.map" },
    ]);
  });

  it("supports custom SyntaxAdapter resolveKey", () => {
    const pluralSyntax: SyntaxAdapter<"plural"> = {
      id: "plural",
      resolveKey: resolveCountPluralKey,
      format: (t, p) => simpleSyntax.format(t, p, "en"),
    };

    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { items_one: "1 item", items_other: "{count} items" } },
      syntax: pluralSyntax,
    });
    expect(invokeFn(intl.t, "items", { count: 1 })).toBe("1 item");
    expect(invokeFn(intl.t, "items", { count: 5 })).toBe("5 items");
  });

  it("provides isolated instances and createTestIntl helper", () => {
    const a = createTestIntl();
    const b = createTestIntl({ locales: { th: { hi: "สวัสดี {name}" } } });
    expect(a.getLocale()).toBe("en");
    expect(b.getLocale()).toBe("th");
    expect(b.t("hi", { name: "Ada" })).toBe("สวัสดี Ada");
    expect((a.t as (k: string) => string)("nope")).toBe("");
    expect(a.missing).toEqual([{ locale: "en", key: "nope" }]);
    expect(b.missing).toEqual([]);
  });
});
