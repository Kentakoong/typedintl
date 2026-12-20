import {
  createTypedTranslationMock,
  createUseLocaleMock,
  createUseTranslationsMock,
} from "@typedintl/core/testing";
// Every hook stand-in of `@typedintl/core/testing` in the typed module-mock form a test file writes,
// `vi.mock(import(path), async (orig) => ({ ...(await orig()), hook: mock }))`, checked against the
// module's real export with no cast. Vitest wants `vi.mock` at the top level, so the checks are
// top-level calls; the file is type-checked only, never run.
import type { ReactNode } from "react";
import { describe, expectTypeOf, it, vi } from "vitest";
import { type en, intl } from "./app-i18n.js";

// The generic hooks of @typedintl/core/providers/react.
vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock("en"),
  useTranslations: createUseTranslationsMock({ values: "echo" }),
}));
vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock<"en" | "th">("en", (locale) => {
    expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
  }),
  useTranslations: createUseTranslationsMock({ intl }),
}));
vi.mock(import("@typedintl/core/providers/react"), () => ({
  useLocale: createUseLocaleMock("en"),
  useTranslations: createUseTranslationsMock<typeof en, "simple", ReactNode>(),
}));

// The same hooks re-exported by @typedintl/core/providers/next.
vi.mock(import("@typedintl/core/providers/next"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock("en"),
  useTranslations: createUseTranslationsMock({ values: "echo" }),
}));

// A locale a test changes while it runs: a getter, which answers a mock of the current one.
const state: { locale: "en" | "th" } = { locale: "en" };
vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  get useLocale() {
    return createUseLocaleMock<"en" | "th">(state.locale);
  },
}));
// A function that answers the locale: no getter, and it fits the unbound and the bound hook.
vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock<"en" | "th">(() => state.locale),
}));
vi.mock(import("./app-i18n.js"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock(() => state.locale),
}));
vi.mock(import("./app-i18n.js"), async (orig) => ({
  ...(await orig()),
  get useLocale() {
    return createUseLocaleMock<"en" | "th">(state.locale);
  },
}));
// A bound hook has no type parameter: a function that calls the mock fits it too.
vi.mock(import("./app-i18n.js"), async (orig) => ({
  ...(await orig()),
  useLocale: () => createUseLocaleMock<"en" | "th">(state.locale)(),
}));

// An app module's hooks bound by createReactIntl, React's defineI18n and createNextIntl.
vi.mock(import("./app-i18n.js"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock("th"),
  useTranslations: createUseTranslationsMock({ values: "echo" }),
}));
vi.mock(import("./app-i18n.js"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock<"en" | "th">("en"),
  useTranslations: createUseTranslationsMock<typeof en, "simple", ReactNode>(),
}));
vi.mock(import("./app-i18n.js"), async (orig) => {
  const original = await orig();
  return {
    ...original,
    react: {
      ...original.react,
      // Below the module's own exports TS has no context to read the hook from: name the locales
      // and the catalog.
      useLocale: createUseLocaleMock<"en" | "th">("en"),
      useTranslations: createUseTranslationsMock<typeof en, "simple", ReactNode>(),
    },
    next: {
      ...original.next,
      useLocale: createUseLocaleMock<"en" | "th">("th"),
      useTranslations: createUseTranslationsMock({ intl }),
    },
    // A typed translator in place of an instance's `t`.
    intl: { ...original.intl, t: createTypedTranslationMock<typeof en>() },
  };
});
vi.mock(import("./app-i18n.js"), async (orig) => ({
  ...(await orig()),
  // @ts-expect-error "fr" is not one of the locales named.
  useLocale: createUseLocaleMock<"en" | "th">("fr"),
}));

describe("typed vi.mock factories", () => {
  it("type-check above, at the top level where vi.mock goes", () => {
    expectTypeOf(createUseLocaleMock).toBeFunction();
  });
});
