import { lazyMessages } from "@typedintl/core";
import { createReactI18n } from "@typedintl/core/providers/react";
import { splitNamespaces } from "@typedintl/core/split";
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config";
import type { Catalog } from "./catalog";
import { splitOptions } from "./split-options";

export const i18n = createReactI18n(
  defineI18n({
    config,
    messages: lazyMessages<Catalog>(),
    load: splitNamespaces(
      {
        en: () => import("./locale-catalogs/en"),
        th: () => import("./locale-catalogs/th"),
      },
      splitOptions,
    ),
  }),
);
export const { useTranslations } = i18n;
