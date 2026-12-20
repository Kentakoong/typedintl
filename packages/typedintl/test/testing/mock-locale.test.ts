import { useLocale } from "@typedintl/core/providers/react";
import { createUseLocaleMock } from "@typedintl/core/testing";
import { expect, it, vi } from "vitest";

// The form the README gives for a test that changes the mocked locale while it runs.

type Locale = "en" | "th";
const state = vi.hoisted((): { locale: Locale } => ({ locale: "en" }));

vi.mock(import("@typedintl/core/providers/react"), async (importOriginal) => {
  const testing = await import("@typedintl/core/testing");
  return {
    ...(await importOriginal()),
    useLocale: testing.createUseLocaleMock<Locale>(() => state.locale),
  };
});

it("answers the locale of the moment", () => {
  expect(useLocale()[0]).toBe("en");
  state.locale = "th";
  expect(useLocale()[0]).toBe("th");
});

// The function form: one mock for the whole file, reading the locale each time the hook is called.
const live = vi.hoisted((): { locale: Locale } => ({ locale: "en" }));
const mock = createUseLocaleMock<Locale>(() => live.locale);

it("reads the locale from a function at each call, and keeps setLocale stable while it is the same", () => {
  const [first, setFirst] = mock();
  expect(first).toBe("en");
  const again = mock();
  expect(again[1]).toBe(setFirst);
  expect(mock()).toBe(again);
  live.locale = "th";
  const [next, setNext] = mock();
  expect(next).toBe("th");
  expect(setNext).toBe(setFirst);
  live.locale = "en";
});

it("calls onChange with the locale a component asks for, from the function form too", async () => {
  const asked: Locale[] = [];
  const hook = createUseLocaleMock<Locale>(
    () => live.locale,
    (locale) => {
      asked.push(locale);
    },
  );
  await expect(hook()[1]("th")).resolves.toBeUndefined();
  expect(asked).toEqual(["th"]);
});

it("still takes a locale as it did", () => {
  const hook = createUseLocaleMock<Locale>("th");
  expect(hook()[0]).toBe("th");
  expect(hook()).toBe(hook());
});

it("keeps the getter form working: each read is a mock of the locale of that moment", () => {
  const holder = {
    get useLocale() {
      return createUseLocaleMock<Locale>(live.locale);
    },
  };
  expect(holder.useLocale()[0]).toBe("en");
  live.locale = "th";
  expect(holder.useLocale()[0]).toBe("th");
  live.locale = "en";
});
