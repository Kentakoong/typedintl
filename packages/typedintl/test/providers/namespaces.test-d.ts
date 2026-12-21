import { describe, expectTypeOf, it } from "vitest";
import { defineConfig } from "../../src/config/index.js";
import { defineI18n, defineMessages } from "../../src/core/index.js";
import { bindErrors } from "../../src/errors/index.js";
import { formErrors } from "../../src/forms/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { defineI18n as defineReactI18n, useTranslations } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors } from "../fixtures/error-contract.js";
import checkout from "../fixtures/namespaces/checkout/en.js";

const i18n = defineReactI18n({ locales: ["en", "de"] });

describe("useTranslations over a namespace", () => {
  it("useTranslations(namespace) types keys and params by the module", () => {
    const t = i18n.useTranslations(checkout);
    expectTypeOf(t).toBeCallableWith("title");
    expectTypeOf(t).toBeCallableWith("total", { amount: 5 });
    expectTypeOf(t).toBeCallableWith("payment.card.expired", { days: 3 });
    // @ts-expect-error -- `total` needs `amount`
    t("total");
    // @ts-expect-error -- not a key of the namespace
    t("nope");
    // @ts-expect-error -- a group, not a message
    t("payment");
    expectTypeOf(useTranslations(checkout)).toBeCallableWith("items_other", { count: 2 });
  });

  it("useTranslations(namespace).scope(other) types by the other namespace's words", () => {
    const common = defineMessages({ hello: "Hello {name}" });
    const t = i18n.useTranslations(checkout).scope(common);
    expectTypeOf(t).toBeCallableWith("hello", { name: "Ada" });
    // @ts-expect-error -- a key of `checkout`, not of `common`
    t("title");
  });

  it("useTranslations(namespace).scope(namespace, subtree) types the part below it", () => {
    const card = i18n.useTranslations(checkout).scope(checkout, "payment.card");
    expectTypeOf(card).toBeCallableWith("label");
    expectTypeOf(card).toBeCallableWith("expired", { days: 1 });
    // @ts-expect-error -- a key of the whole namespace, not below `payment.card`
    card("title");
    // @ts-expect-error -- not a path of the namespace
    i18n.useTranslations(checkout).scope(checkout, "nope");
  });

  it("useTranslations(namespace, subtree) types the part below it", () => {
    const card = i18n.useTranslations(checkout, "payment.card");
    expectTypeOf(card).toBeCallableWith("label");
    expectTypeOf(card).toBeCallableWith("expired", { days: 1 });
    // @ts-expect-error -- a key outside the subtree
    card("title");
    // @ts-expect-error -- not a subtree of the namespace
    i18n.useTranslations(checkout, "payment.nope");
    // @ts-expect-error -- a message, not a subtree
    i18n.useTranslations(checkout, "title");
  });

  it("an app without messages has no string scopes or keys", () => {
    const config = defineConfig({ locales: ["en", "de"], defaultLocale: "en" });
    const fromConfig = defineReactI18n({ config });
    // @ts-expect-error -- namespaces are imports, not names
    fromConfig.useTranslations("checkout");
    // @ts-expect-error -- no catalog types a key
    fromConfig.intl.t("title");
    // @ts-expect-error -- namespaces are imports, not names
    fromConfig.intl.t.scope("checkout");
    expectTypeOf(fromConfig.useTranslations(checkout)).toBeCallableWith("title");
    // @ts-expect-error -- a namespace, not a name
    i18n.useTranslations("checkout");
    const core = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    // @ts-expect-error -- namespaces are imports, not names
    core.intl.t.scope("checkout");
  });
});

describe("forms and errors over a namespace", () => {
  it("formErrors(namespace) encodes the namespace's codes with their params", () => {
    const error = formErrors(checkout);
    error("title");
    error("total", { amount: "1" });
    error("payment.card.expired", { days: "2" });
    // @ts-expect-error -- a placeholder takes a string, not a number
    error("total", { amount: 1 });
    // @ts-expect-error -- `total` needs `amount`
    error("total");
    // @ts-expect-error -- not a key of the namespace
    error("nope");
    const sameError = formErrors<typeof checkout>();
    sameError("total", { amount: "1" });
    // @ts-expect-error -- `total` needs `amount`
    sameError("total");
  });

  it("formErrors(namespace, subtree) encodes the codes below the subtree", () => {
    const error = formErrors(checkout, "payment.card");
    error("label");
    error("expired", { days: "2" });
    // @ts-expect-error -- `expired` needs `days`
    error("expired");
    // @ts-expect-error -- a key of the namespace, not below `payment.card`
    error("title");
    // @ts-expect-error -- not a path of the namespace
    formErrors(checkout, "nope");
    // @ts-expect-error -- a message, not a group
    formErrors(checkout, "title");
  });

  it("bindErrors with a namespace checks its words against the registry", () => {
    const errors = defineMessages(enErrors);
    const bound = defineI18n({
      load: namespaces(),
      locales: ["en"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: errors }),
    });
    expectTypeOf(bound.errors.registry).toEqualTypeOf(apiErrors);
    const partial = defineMessages({ auth: { email_taken: { message: "Taken" } } });
    // @ts-expect-error -- the namespace lacks messages of the registry's codes
    defineI18n({
      load: namespaces(),
      locales: ["en"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: partial }),
    });
  });
});
