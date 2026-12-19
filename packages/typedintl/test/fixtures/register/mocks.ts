// Type-only fixture (never executed), checked by `tsc -p` from register.test.ts: a test file of an
// app that augments `Register` mocks the unbound hooks in the typed module-mock form, with no cast.
import {
  createUseLocaleMock,
  createUseTranslationsMock,
  type UseLocaleMock,
} from "@typedintl/core/testing";
import { expectTypeOf, vi } from "vitest";
import { intl } from "./intl.js";

vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock("en"),
  useTranslations: createUseTranslationsMock({ values: "echo" }),
}));

vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock("fr", (locale) => {
    expectTypeOf(locale).toEqualTypeOf<"en" | "fr">();
  }),
  useTranslations: createUseTranslationsMock({ intl }),
}));

vi.mock(import("@typedintl/core/providers/next"), async (orig) => ({
  ...(await orig()),
  useLocale: createUseLocaleMock("en"),
  useTranslations: createUseTranslationsMock(),
}));

vi.mock(import("@typedintl/core/providers/react"), async (orig) => ({
  ...(await orig()),
  // @ts-expect-error A locale the registered app lacks.
  useLocale: createUseLocaleMock("de"),
}));

// With nowhere to read a hook from, the mock answers the registered locales.
expectTypeOf(createUseLocaleMock("en")).toEqualTypeOf<UseLocaleMock<"en" | "fr">>();
expectTypeOf(createUseLocaleMock("en")()[0]).toEqualTypeOf<"en" | "fr">();
// @ts-expect-error A locale the registered app lacks.
createUseLocaleMock("de");
