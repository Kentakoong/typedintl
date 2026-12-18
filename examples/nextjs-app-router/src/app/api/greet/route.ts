import { detectLocale, runWithLocale } from "@typedintl/core/server";
import { getTranslations, routes } from "../../../i18n";
import home from "../../../i18n/locales/en/home";

/**
 * Route handlers have no React request scope, so detect the locale yourself and run the work
 * inside `runWithLocale`.
 */
export function GET(request: Request): Promise<Response> {
  const locale = detectLocale(request, {
    locales: routes.locales,
    defaultLocale: routes.defaultLocale,
  });
  return runWithLocale(locale, async () => {
    const t = await getTranslations(home);
    return Response.json(
      { locale, message: t("title", { name: "Ada" }) },
      { headers: { Vary: "Accept-Language, Cookie" } },
    );
  });
}
