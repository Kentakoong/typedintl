import { isFn, isObj } from "@typedintl/shared";
import type { ErrorBindingLike } from "./define-types.js";

/**
 * Well-known symbol holding the `errors` binding of a `defineI18n` result, read by
 * `createReactI18n(i18n)` and `createNextIntl(i18n)` for their error clients.
 */
export const ERROR_BINDING = Symbol.for("typedintl.errorBinding");

/**
 * The `errors` binding of a `defineI18n` result, if any.
 *
 * @param input - A `defineI18n` result (or anything else).
 * @returns The binding, or `undefined`.
 */
export function errorBindingOf(input: unknown): ErrorBindingLike | undefined {
  const binding: unknown = isObj(input) ? Reflect.get(input, ERROR_BINDING) : undefined;
  return isObj(binding) && isObj(binding["registry"]) && isFn(binding["create"])
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked structurally above
      (binding as unknown as ErrorBindingLike)
    : undefined;
}
