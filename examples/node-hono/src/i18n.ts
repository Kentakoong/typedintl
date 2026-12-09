import { apiErrors } from "@typedintl-examples/api-contract";
import { defineI18n } from "@typedintl/core";
import { bindErrors, createProblems } from "@typedintl/core/errors";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config.ts";
import * as de from "./locales/de/index.ts";
import * as en from "./locales/en/index.ts";

// One shared instance. Requests and emails use `forLocale(locale)`: an immutable, cached view.
export const i18n = defineI18n({
  config,
  messages: en,
  load: { de }, // inline on a server, checked against the shape of `en`
  syntax: icuSyntax,
  errors: bindErrors(apiErrors), // a missing or wrong error message is a compile error here
});

// Typed problems; `title` and `detail` are localized from the catalog in the request locale.
export const problems = createProblems(apiErrors, {
  localize: i18n,
  onInternal: (error, requestId) => console.error(requestId, error),
});
