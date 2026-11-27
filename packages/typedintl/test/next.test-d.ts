import { describe, expectTypeOf, it } from "vitest";
import {
  createNextClientIntl,
  createNextIntl as createClientNextIntl,
  type NextIntlConfig,
  type NextRouterLike,
} from "../src/providers/next/client.js";
import {
  createNextIntl as createServerNextIntl,
  createNextServerIntl,
} from "../src/providers/next/server.js";

const en = { home: { title: "Home" } } as const;
const locales = { en, fr: en };

/** Shape of Next 15's `useRouter()` result from `next/navigation`. */
interface AppRouterInstance {
  back(): void;
  forward(): void;
  refresh(): void;
  push(href: string, options?: { scroll?: boolean }): void;
  replace(href: string, options?: { scroll?: boolean }): void;
  prefetch(
    href: string,
    options?: { kind?: "auto" | "full" | "temporary"; onInvalidate?: () => void },
  ): void;
}
const useRouter = (): AppRouterInstance => ({
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
});
describe("typedintl/providers/next types", () => {
  it("exports explicit client/server aliases with the same instance shape", () => {
    expectTypeOf(createNextClientIntl).toEqualTypeOf(createClientNextIntl);
    expectTypeOf(createNextServerIntl).toEqualTypeOf(createServerNextIntl);
    const server = createNextServerIntl({ defaultLocale: "en", locales });
    const client: ReturnType<typeof createNextClientIntl<typeof locales, "en">> = server;
    void client;
  });

  it("accepts an optional root-params locale resolver", () => {
    const config: NextIntlConfig<typeof locales, "en"> = {
      defaultLocale: "en",
      locales,
      getRootParamLocale: () => Promise.resolve<string | undefined>("fr"),
    };
    void config;

    const invalid: NextIntlConfig<typeof locales, "en"> = {
      defaultLocale: "en",
      locales,
      // @ts-expect-error must return a string (or promise of one)
      getRootParamLocale: () => 1,
    };
    void invalid;
  });

  it("types getTranslations locales and setRequestLocale", async () => {
    const { getTranslations, setRequestLocale } = createNextServerIntl({
      defaultLocale: "en",
      locales,
    });
    const t = await getTranslations({ locale: "fr", namespace: "home" });
    t("title");
    // @ts-expect-error unknown locale
    void getTranslations({ locale: "de" });
    // @ts-expect-error unknown locale
    setRequestLocale("de");
  });

  it("accepts Next's AppRouterInstance shape without a cast", () => {
    const hook: () => NextRouterLike = useRouter;
    void hook;
    createNextClientIntl({
      defaultLocale: "en",
      locales,
      navigation: { useRouter },
    });
  });
});
