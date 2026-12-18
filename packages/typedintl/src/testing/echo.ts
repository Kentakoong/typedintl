import { isObj } from "@typedintl/shared";
import type { NamespacesSource } from "../core/define-types.js";
import type { CatalogLoader } from "../core/types.js";
import { type NamespaceRuntimeOptions, namespaceSource } from "../namespace/runtime.js";

/** `words` with every message replaced by its dotted path below `prefix` (deep, bounded). */
function keysOf(
  words: Readonly<Record<string, unknown>>,
  prefix = "",
  depth = 0,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(words)) {
    const path = prefix + key;
    if (isObj(value)) {
      if (depth < 64) out[key] = keysOf(value, `${path}.`, depth + 1);
    } else if (typeof value === "string") out[key] = path;
  }
  return out;
}

/**
 * The `load` of a test instance whose namespaces read as their keys: `defineI18n({ load:
 * echoNamespaces() })` loads each namespace through its import (the bundler plugin's handle, or the
 * words it carries without one) as `namespaces()` does, then replaces every message with its path
 * in the namespace. A test asserts which message code chose, through the same runtime the product
 * renders with: `t("payment.card.label")` reads `"payment.card.label"` in every locale, and a key
 * the namespace lacks reads as the runtime writes a missing one (its full key), never as a key of it.
 *
 * @param options - As for `namespaces()`.
 * @returns The `load` source.
 * @example
 * ```ts
 * const i18n = defineI18n({ config, load: echoNamespaces() });
 * const t = await i18n.intl.loadNamespace(checkout);
 * expect(t("payment.title")).toBe("payment.title");
 * ```
 */
export function echoNamespaces(options: NamespaceRuntimeOptions = {}): NamespacesSource {
  return {
    kind: "typedintl/namespaces",
    resolve: (locales, defaultLocale) => {
      const source = namespaceSource(locales, defaultLocale, options);
      const inner = source.load;
      if (inner === undefined) return source;
      const load: CatalogLoader = async (locale, namespace) => {
        const words = await inner(locale, namespace);
        return namespace !== undefined && isObj(words) ? keysOf(words) : words;
      };
      return { ...source, load };
    },
  };
}
