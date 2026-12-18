import { apiErrors } from "@typedintl-examples/api-contract";
import { defineI18n } from "@typedintl/core";
import { bindErrors, createProblems } from "@typedintl/core/errors";
import { namespaces } from "@typedintl/core/namespace";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config.ts";
import errors from "./locales/en/errors.ts";

// One shared instance, and no catalog here: each namespace is its catalog module. Code imports the
// English module (`import common from "./locales/en/common.ts"`) and loads it in the request locale
// (`await c.var.intl.loadNamespace(common)`). `node --import @typedintl/cli/register` (the start
// script) turns that import into a namespace with a loader per locale; without it, English only.
export const i18n = defineI18n({
  config,
  syntax: icuSyntax,
  load: namespaces(),
  errors: bindErrors(apiErrors, { namespace: errors }), // a missing or wrong message is a compile error
});

// Problems are localized as they are thrown, synchronously: their words load once, at startup.
await Promise.all(i18n.locales.map((locale) => i18n.intl.loadNamespace(errors, locale)));

// Typed problems; `title` and `detail` are localized from the catalog in the request locale.
export const problems = createProblems(apiErrors, {
  localize: i18n,
  onInternal: (error, requestId) => console.error(requestId, error),
});
