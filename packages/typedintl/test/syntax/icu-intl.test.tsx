/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { simpleSyntax, type I18nConfig } from "../../src/core/index.js";
import { bindErrors, createProblems } from "../../src/errors/index.js";
import { createReactI18n } from "../../src/providers/react/index.js";
import * as full from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { ICU_COMPILED_VERSION, registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { apiErrors, enErrors, thErrors } from "../fixtures/error-contract.js";

const items = "{count, plural, one {# item} other {# items}}";

describe("createIntl from the ICU entries", () => {
  it("defaults to the entry's icuSyntax", () => {
    const intl = full.createIntl({ defaultLocale: "en", locales: { en: { items } } });
    expect(intl.t("items", { count: 2 })).toBe("2 items");

    registerCompiled({ [items]: full.parseICU(items).ir }, ICU_COMPILED_VERSION);
    const pre = precompiled.createIntl({ defaultLocale: "en", locales: { en: { items } } });
    expect(pre.t("items", { count: 1 })).toBe("1 item");
  });

  it("still takes another syntax", () => {
    const intl = full.createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi {name}" } },
      syntax: simpleSyntax,
    });
    expect(intl.t("hi", { name: "Ada" })).toBe("Hi Ada");
  });
});

describe("defineI18n from the ICU entries", () => {
  it("defaults to icuSyntax and accepts config.syntax: icu", () => {
    const config = { locales: ["en", "de"], syntax: "icu" } as const;
    const i18n = full.defineI18n({
      config,
      messages: { items },
      load: { de: { items: "{count, plural, one {# Artikel} other {# Artikel}}" } },
    });
    expect(i18n.intl.t("items", { count: 3 })).toBe("3 items");
    expect(i18n.locales).toEqual(["en", "de"]);
  });

  it("throws in development when config.syntax names another syntax", () => {
    // Widened, so the types (which reject this, see icu.test-d.ts) leave it to the runtime check.
    const config: I18nConfig = { locales: ["en"], syntax: "i18next" };
    expect(() => full.defineI18n({ config, messages: { hi: "Hi" } })).toThrow(
      'config.syntax is "i18next" but defineI18n uses the "icu" syntax',
    );
  });

  // Review finding M4: the fix for a "simple" config is not "pass icuSyntax" (the entry already does).
  it("names the right fix when config.syntax is simple", () => {
    const config: I18nConfig = { locales: ["en"], syntax: "simple" };
    let message = "";
    try {
      full.defineI18n({ config, messages: { hi: "Hi" } });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('config.syntax is "simple" but defineI18n uses the "icu" syntax');
    expect(message).toContain('set config.syntax to "icu"');
    expect(message).not.toContain("pass syntax: icuSyntax");
  });
});

describe("createReactI18n", () => {
  const problems = createProblems(apiErrors);
  const emailTaken = problems.toBody(problems.problem("auth.email_taken", { email: "a@x" })).body;

  it("binds the hooks and the error client to a defineI18n result", async () => {
    const i18n = createReactI18n(
      full.defineI18n({
        locales: ["en", "th"],
        messages: { errors: enErrors, items },
        load: { th: () => Promise.resolve({ errors: thErrors, items }) },
        errors: bindErrors(apiErrors, { timeZone: "UTC" }),
      }),
    );
    const { IntlProvider, useTranslations, useErrorClient } = i18n;
    await i18n.preload("th");
    function View() {
      const t = useTranslations();
      const errors = useErrorClient();
      return <p>{`${t("items", { count: 2 })}|${errors.message(errors.from(emailTaken))}`}</p>;
    }
    expect(
      renderToString(
        <IntlProvider locale="th">
          <View />
        </IntlProvider>,
      ),
    ).toBe("<p>2 items|a@x ถูกใช้แล้ว</p>");
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
    expect(i18n.forLocale("th").t("items", { count: 3 })).toBe("3 items");
  });

  it("has no useErrorClient without an errors binding", () => {
    const i18n = createReactI18n(full.defineI18n({ messages: { items } }));
    expect("useErrorClient" in i18n).toBe(false);
    expect(typeof i18n.useTranslations).toBe("function");
  });
});
