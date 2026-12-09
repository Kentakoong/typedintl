// Type-only fixture (never executed): checked by `tsc -p` from nodenext.test.ts under node16,
// nodenext and bundler resolution. Each syntax must type ICU / i18next params identically.
import { createIntl } from "@typedintl/core";
import { i18nextSyntax } from "@typedintl/core/syntax/i18next";
import { createICUSyntax, icuSyntax } from "@typedintl/core/syntax/icu";
import { ICU_COMPILED_VERSION, createICURuntimeSyntax } from "@typedintl/core/syntax/icu/runtime";

const en = {
  greeting: "Hello {name}",
  cart: { items: "{count, plural, one {# item} other {# items}}" },
} as const;

const icu = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });
icu.t("greeting", { name: "Ada" });
icu.t("cart.items", { count: 2 });
// @ts-expect-error missing ICU param
icu.t("greeting");
// @ts-expect-error ICU plural param is a number
icu.t("cart.items", { count: "2" });

const created = createIntl({ defaultLocale: "en", locales: { en }, syntax: createICUSyntax() });
created.t("greeting", { name: "Ada" });
// @ts-expect-error missing ICU param
created.t("greeting");
// @ts-expect-error ICU plural param is a number
created.t("cart.items", { count: "2" });

const runtime = createIntl({
  defaultLocale: "en",
  locales: { en },
  syntax: createICURuntimeSyntax({ compiled: { version: ICU_COMPILED_VERSION, messages: {} } }),
});
runtime.t("cart.items", { count: 2 });
// @ts-expect-error missing ICU param
runtime.t("greeting");
// @ts-expect-error ICU plural param is a number
runtime.t("cart.items", { count: "2" });

const i18n = {
  greeting: "Hello {{name}}",
  item_one: "{{count}} item",
  item_other: "{{count}} items",
} as const;
const next = createIntl({ defaultLocale: "en", locales: { en: i18n }, syntax: i18nextSyntax() });
next.t("greeting", { name: "Ada" });
next.t("item", { count: 2 });
// @ts-expect-error missing i18next placeholder
next.t("greeting");
// @ts-expect-error i18next plural count is a number
next.t("item", { count: "2" });
