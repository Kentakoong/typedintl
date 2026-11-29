/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defineConfig } from "../../src/config/index.js";
import { defineI18n } from "../../src/core/index.js";
import { bindErrors, createProblems } from "../../src/errors/index.js";
import { defineI18n as defineReactI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors, thErrors } from "../fixtures/error-contract.js";

const options = {
  locales: ["en", "th"],
  messages: { errors: enErrors },
  // The Thai fixture is partial, so it is loaded lazily (no parity check).
  load: { th: () => Promise.resolve({ errors: thErrors }) },
  syntax: icuSyntax,
  errors: bindErrors(apiErrors, { timeZone: "UTC" }),
} as const;

const problems = createProblems(apiErrors);
const emailTaken = problems.toBody(problems.problem("auth.email_taken", { email: "a@x" })).body;

describe("defineI18n({ errors })", () => {
  it("binds i18n.errors to the instance and follows its locale", async () => {
    const i18n = defineI18n(options);
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
    await i18n.intl.setLocale("th");
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x ถูกใช้แล้ว");
  });

  it("gives forLocale() views an error client in their locale", async () => {
    const i18n = defineI18n(options);
    await i18n.intl.preloadLocale("th");
    const client = i18n.forLocale("th").errors;
    expect(client.present(client.from(emailTaken))).toMatchObject({
      title: "อีเมลถูกใช้แล้ว",
      message: "a@x ถูกใช้แล้ว",
    });
    expect(i18n.forLocale("th").errors).toBe(client);
    expect(i18n.intl.getLocale()).toBe("en");
  });

  it("reads messages from the binding's custom namespace", () => {
    const i18n = defineI18n({
      messages: { apiErrors: enErrors },
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: "apiErrors" }),
    });
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
  });

  it("throws in development when config.errors.namespace and the binding disagree", () => {
    const config = defineConfig({
      locales: ["en"],
      syntax: "icu",
      errors: { namespace: "apiErrors" },
    });
    const create = (): unknown =>
      // @ts-expect-error -- the binding reads "errors" but the config names "apiErrors"
      defineI18n({
        config,
        messages: { apiErrors: enErrors },
        syntax: icuSyntax,
        errors: bindErrors(apiErrors),
      });
    expect(create).toThrow('config.errors.namespace is "apiErrors"');
    const i18n = defineI18n({
      config,
      messages: { apiErrors: enErrors },
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: "apiErrors" }),
    });
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
  });

  it("has no errors client without a binding", () => {
    expect("errors" in defineI18n({ messages: { hi: "Hi" } })).toBe(false);
  });

  it("localizes problem responses through createProblems({ localize: i18n })", async () => {
    const i18n = defineI18n(options);
    await i18n.intl.preloadLocale("th");
    const localized = createProblems(apiErrors, { localize: i18n });
    const error = localized.problem("auth.email_taken", { email: "a@x" });
    const thai = localized.toBody(error, { locale: "th" });
    expect(thai.body).toMatchObject({ title: "อีเมลถูกใช้แล้ว", detail: "a@x ถูกใช้แล้ว" });
    expect(thai.headers.get("Content-Language")).toBe("th");
    for (const locale of [undefined, "xx"]) {
      const fallback = localized.toBody(error, { locale });
      expect(fallback.body).toMatchObject({
        title: "Email taken",
        detail: "a@x is already registered.",
      });
      expect(fallback.headers.get("Content-Language")).toBe("en");
    }
  });
});

describe("defineI18n syntax", () => {
  it("throws in development when config.syntax needs an adapter that was not passed", () => {
    const config = defineConfig({ locales: ["en"], syntax: "icu" });
    // @ts-expect-error -- config.syntax is "icu": the syntax option is required
    expect(() => defineI18n({ config, messages: { hi: "Hi" } })).toThrow(
      /config\.syntax is "icu" but defineI18n uses the "simple" syntax/u,
    );
    expect(defineI18n({ config, messages: { hi: "Hi" }, syntax: icuSyntax }).intl.t("hi")).toBe(
      "Hi",
    );
  });

  it("renders ICU plurals only with the ICU adapter", () => {
    const inbox = { inbox: "{count, plural, one {# message} other {# messages}}" } as const;
    expect(defineI18n({ messages: inbox, syntax: icuSyntax }).intl.t("inbox", { count: 2 })).toBe(
      "2 messages",
    );
  });
});

describe("useErrorClient", () => {
  it("renders through the provider's locale", async () => {
    const { IntlProvider, useErrorClient, intl } = defineReactI18n(options);
    await intl.preloadLocale("th");
    function Message() {
      const errors = useErrorClient();
      return <p>{errors.message(errors.from(emailTaken))}</p>;
    }
    expect(
      renderToString(
        <IntlProvider locale="th">
          <Message />
        </IntlProvider>,
      ),
    ).toBe("<p>a@x ถูกใช้แล้ว</p>");
    expect(
      renderToString(
        <IntlProvider>
          <Message />
        </IntlProvider>,
      ),
    ).toBe("<p>a@x is already registered.</p>");
  });
});
