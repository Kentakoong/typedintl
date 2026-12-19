/** Every library row, in report order. Each one is bundled into its own worker process. */
export const ADAPTERS = [
  "typedintl-namespaces",
  "typedintl-simple",
  "typedintl-icu",
  "typedintl-icu-precompiled",
  "i18next",
  "i18next-icu",
  "formatjs",
  "formatjs-precompiled",
  "use-intl",
  "lingui",
  "paraglide",
  "typesafe-i18n",
  "rosetta",
] as const;

export type AdapterId = (typeof ADAPTERS)[number];
