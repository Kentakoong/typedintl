import { describe, expectTypeOf, it } from "vitest";
import {
  createLocaleMiddleware,
  detectLocale,
  detectLocaleDetails,
  getRequestLocale,
  isValidLocale,
  runWithLocale,
} from "../../src/server/index.js";

const request = new Request("https://example.com/");
const pick = (): "en" | "th" => "th";

describe("typedintl/server type-level guards", () => {
  it("narrows isValidLocale to the supported locale union without collapsing string to never", () => {
    const raw: string = "en";
    if (isValidLocale(raw, ["en", "th"])) {
      expectTypeOf(raw).toEqualTypeOf<"en" | "th">();
    } else {
      expectTypeOf(raw).toEqualTypeOf<string>();
    }
    if (isValidLocale(raw)) {
      expectTypeOf(raw).toEqualTypeOf<string>();
    } else {
      expectTypeOf(raw).toEqualTypeOf<string>();
    }
    const input: unknown = "en";
    if (isValidLocale(input)) {
      expectTypeOf(input).toEqualTypeOf<string>();
    }
    const wide: readonly string[] = ["en"];
    if (isValidLocale(raw, wide)) {
      expectTypeOf(raw).toEqualTypeOf<string>();
    } else {
      expectTypeOf(raw).toEqualTypeOf<string>();
    }
  });

  it("constrains defaultLocale to the locales union and narrows the result", () => {
    expectTypeOf(
      detectLocale(request, { locales: ["en", "th"], defaultLocale: "en" }),
    ).toEqualTypeOf<"en" | "th">();
    expectTypeOf(
      detectLocaleDetails(request, { locales: ["en", "th"], defaultLocale: "th" }).locale,
    ).toEqualTypeOf<"en" | "th">();
    // @ts-expect-error -- "fr" is not one of the configured locales
    detectLocale(request, { locales: ["en", "th"], defaultLocale: "fr" });
    // @ts-expect-error -- "fr" is not one of the configured locales
    detectLocaleDetails(request, { locales: ["en", "th"], defaultLocale: "fr" });
    // @ts-expect-error -- "fr" is not one of the configured locales
    createLocaleMiddleware({ locales: ["en", "th"], defaultLocale: "fr" });

    const middleware = createLocaleMiddleware({ locales: ["en", "th"], defaultLocale: "en" });
    void middleware(request, (_req, locale) => {
      expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
      return new Response(locale);
    });

    const dynamic: readonly string[] = ["en"];
    expectTypeOf(
      detectLocale(request, { locales: dynamic, defaultLocale: "x" }),
    ).toEqualTypeOf<string>();
  });

  it("returns the locale union from the request context", () => {
    runWithLocale(pick(), (current) => {
      expectTypeOf(current).toEqualTypeOf<"en" | "th">();
      expectTypeOf(getRequestLocale()).toEqualTypeOf<string | undefined>();
      expectTypeOf(getRequestLocale(["en", "th"])).toEqualTypeOf<"en" | "th" | undefined>();
    });
    expectTypeOf(runWithLocale("en", () => 1)).toEqualTypeOf<number>();
  });
});
