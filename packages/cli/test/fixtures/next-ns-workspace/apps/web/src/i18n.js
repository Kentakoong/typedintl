/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
import { defineI18n } from "@typedintl/core";
import { namespaces } from "@typedintl/core/namespace";

// No catalog: each namespace is the catalog module a module imports.
export const i18n = defineI18n({ locales: ["en", "de"], load: namespaces() });

const HANDLE = Symbol.for("typedintl.namespace");

/**
 * `<id> <locales>` of what an import of a namespace module became, for the tests to read.
 *
 * @param {object} value - The import.
 * @returns {string} Its id and the locales it has a loader for.
 */
export function describeNamespace(value) {
  /** @type {{ id?: string, loaders?: object }} */
  const state = Reflect.get(value, HANDLE) ?? {};
  return `${state.id ?? "none"} ${Object.keys(state.loaders ?? {})
    .toSorted()
    .join(",")}`;
}
