import { defineI18n, type Namespace } from "@typedintl/core";
import { defineNamespace, namespaces } from "@typedintl/core/namespace";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import { type Adapter, lengthOf } from "../adapter.ts";
import type { icu } from "../messages.ts";
import {
  type CatalogSet,
  importGenerated,
  namespaceFile,
  SCENARIO_NAMESPACE,
  scaleNamespaceOf,
} from "../paths.ts";
import { INPUT, strong } from "../scenarios.ts";

type En = (typeof icu)["en"];
type Translate = (key: string, params?: object) => string;

/**
 * The namespace an import of `#locales/<namespace>` resolves to under `@typedintl/cli/register`
 * (Node) or the `typedintl()` plugins: an id and a lazy module per locale (`defineCode`).
 */
function handle(set: CatalogSet, namespace: string): Namespace<never> {
  const load = (locale: string) => () => importGenerated(namespaceFile(set, namespace, locale));
  return defineNamespace(`bench/${set}/${namespace}`, { en: load("en"), de: load("de") });
}

const create = () => defineI18n({ locales: ["en", "de"], syntax: icuSyntax, load: namespaces() });

const adapter: Adapter = {
  id: "typedintl-namespaces",
  label: "typedintl (namespace modules)",
  packages: ["@typedintl/core"],
  notes: {
    switchLocale:
      "`forLocale(locale).t.scope(namespace)`, the per-locale view a request renders with (`setLocale` waits for the new locale's namespaces, so it is asynchronous)",
  },
  na: {
    coldStart:
      "a fresh instance loads its namespaces asynchronously (`await intl.loadNamespace(namespace)`), so the first format follows an await",
  },
  async cases() {
    // `t` from the handle, in each locale: `await intl.loadNamespace(namespace, locale)`.
    const namespace = handle("scenario", SCENARIO_NAMESPACE) as Namespace<En>;
    const i18n = create();
    const t = await i18n.intl.loadNamespace(namespace);
    const de = await i18n.intl.loadNamespace(namespace, "de");
    const view = (locale: "en" | "de") => i18n.forLocale(locale).t.scope(namespace);
    return {
      simple: () => t("simple"),
      nested: () => t("nested.deep.title"),
      interpolation: () => t("greeting", INPUT.greeting),
      plural: () => t("items", { count: INPUT.count }),
      select: () => t("invite", { gender: INPUT.gender }),
      numberDate: () => t("payment", { amount: INPUT.amount, date: INPUT.date }),
      rich: () => t("terms", { b: strong }) as string,
      missing: () => de("onlyEn"),
      switchLocale: () => `${view("de")("simple")}|${view("en")("simple")}`,
    };
  },
  async scale(set, messages) {
    // One namespace per section (`s3_k7` is `k7` of `s3`), both locales loaded.
    const names = [...new Set(messages.map((message) => scaleNamespaceOf(message.key)[0]))];
    const i18n = create();
    const loaded = await Promise.all(
      names.map(async (name) => {
        const namespace = handle(set, name);
        const [en, de] = await Promise.all([
          i18n.intl.loadNamespace(namespace),
          i18n.intl.loadNamespace(namespace, "de"),
        ]);
        return [name, { en, de } as unknown as Record<"en" | "de", Translate>] as const;
      }),
    );
    const byName = new Map(loaded);
    const formatAll = (): number => {
      let total = 0;
      for (const locale of ["en", "de"] as const) {
        for (const message of messages) {
          const [name, item] = scaleNamespaceOf(message.key);
          const t = byName.get(name)?.[locale];
          if (t === undefined) throw new Error(`namespace ${name} not loaded`);
          total += lengthOf(
            message.kind === "text"
              ? t(item)
              : t(item, message.kind === "interp" ? INPUT.greeting : { count: INPUT.count }),
          );
        }
      }
      return total;
    };
    return { retain: [i18n, byName], formatAll };
  },
};

export default adapter;
