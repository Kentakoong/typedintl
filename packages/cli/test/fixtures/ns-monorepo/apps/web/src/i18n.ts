import { defineI18n, lazyMessages } from "@typedintl/core";
import { bindErrors } from "@typedintl/core/errors";
import { createReactI18n } from "@typedintl/core/providers/react";
import { splitNamespaces } from "@typedintl/core/split";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import catalogs, { type Catalog } from "virtual:typedintl/catalogs";
import config from "../typedintl.config";
import { registry } from "./registry";

export const i18n = createReactI18n(
  defineI18n({
    config,
    // Types `t()` from the English catalog without bundling it.
    messages: lazyMessages<Catalog>(),
    syntax: icuSyntax,
    load: splitNamespaces(catalogs),
    errors: bindErrors(registry),
  }),
);
export type Locale = (typeof i18n.locales)[number];
export const { useTranslations, useErrorClient } = i18n;
export const usePageTranslations = useTranslations;
