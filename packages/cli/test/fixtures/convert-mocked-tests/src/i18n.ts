import { defineI18n, lazyMessages } from "@typedintl/core";
import { createReactI18n } from "@typedintl/core/providers/react";
import { splitNamespaces } from "@typedintl/core/split";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import catalogs, { type Catalog } from "virtual:typedintl/catalogs";
import config from "../typedintl.config";

export const i18n = createReactI18n(
  defineI18n({
    config,
    messages: lazyMessages<Catalog>(),
    syntax: icuSyntax,
    load: splitNamespaces(catalogs),
  }),
);
export const { useTranslations } = i18n;
