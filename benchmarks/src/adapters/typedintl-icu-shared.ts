import { createIntl, type SyntaxAdapter } from "@typedintl/core";
import { type Adapter, type Cases, lengthOf, type ScaleInstance } from "../adapter.ts";
import type { icu, ScaleMessage } from "../messages.ts";
import { type CatalogSet, loadCatalog } from "../paths.ts";
import { INPUT, strong } from "../scenarios.ts";

type En = (typeof icu)["en"];

export interface IcuVariant {
  /** Generated catalog directory: plain modules, or modules with the plugin's registration. */
  readonly catalogs: string;
  /** The shared adapter, as apps use it (`syntax: icuSyntax`). */
  readonly syntax: SyntaxAdapter<"icu">;
  /** A fresh adapter with empty caches, for the cold-start scenario. */
  readonly freshSyntax: () => SyntaxAdapter<"icu">;
  /** Extra cold-start work (re-registering the precompiled payload). */
  readonly beforeColdStart?: () => void;
}

export async function icuCases(variant: IcuVariant): Promise<Cases> {
  const en = await loadCatalog<En>(variant.catalogs, "scenario", "en");
  const de = await loadCatalog<Partial<En>>(variant.catalogs, "scenario", "de");
  const locales = { en, de };
  const { syntax } = variant;
  const intl = createIntl({ defaultLocale: "en", locales, syntax });
  const deIntl = createIntl({ defaultLocale: "en", locale: "de", locales, syntax });
  const { t } = intl;
  const before = variant.beforeColdStart ?? (() => {});
  return {
    simple: () => t("simple"),
    nested: () => t("nested.deep.title"),
    interpolation: () => t("greeting", INPUT.greeting),
    plural: () => t("items", { count: INPUT.count }),
    select: () => t("invite", { gender: INPUT.gender }),
    numberDate: () => t("payment", { amount: INPUT.amount, date: INPUT.date }),
    rich: () => t("terms", { b: strong }) as string,
    missing: () => deIntl.t("onlyEn"),
    switchLocale: () => {
      void intl.setLocale("de");
      const first = t("simple");
      void intl.setLocale("en");
      return `${first}|${t("simple")}`;
    },
    coldStart: () => {
      before();
      return createIntl({ defaultLocale: "en", locales, syntax: variant.freshSyntax() }).t(
        "greeting",
        INPUT.greeting,
      );
    },
  };
}

export async function icuScale(
  variant: IcuVariant,
  set: CatalogSet,
  messages: readonly ScaleMessage[],
): Promise<ScaleInstance> {
  const en = await loadCatalog(variant.catalogs, set, "en");
  const de = await loadCatalog(variant.catalogs, set, "de");
  const intl = createIntl({ defaultLocale: "en", locales: { en, de }, syntax: variant.syntax });
  const t = intl.t as unknown as (key: string, params?: object) => string;
  const formatAll = (): number => {
    let total = 0;
    for (const locale of ["en", "de"] as const) {
      void intl.setLocale(locale);
      for (const message of messages) {
        total += lengthOf(
          message.kind === "text"
            ? t(message.key)
            : t(message.key, message.kind === "interp" ? INPUT.greeting : { count: INPUT.count }),
        );
      }
    }
    void intl.setLocale("en");
    return total;
  };
  return { retain: intl, formatAll };
}

export function icuAdapter(
  meta: Pick<Adapter, "id" | "label" | "notes">,
  variant: () => Promise<IcuVariant>,
): Adapter {
  return {
    ...meta,
    packages: ["@typedintl/core"],
    cases: async () => icuCases(await variant()),
    scale: async (set, messages) => icuScale(await variant(), set, messages),
  };
}
