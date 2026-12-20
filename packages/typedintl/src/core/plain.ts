/**
 * Set by a built-in syntax on its own `format` function: `format[PLAIN](template)` is `true` when
 * `format` returns `template` itself whatever the params, locale and context, and reports nothing.
 * `t()` then keeps the template as the message's output (see `ScopedKey` in core/intl.ts). On the
 * function, not the adapter: an adapter spread into one with another `format` does not inherit it.
 * Registered (`Symbol.for`), so the ICU engine marks its `format` without importing this module
 * (the chunk it shares would bring the core runtime into the ICU entries).
 *
 * @internal
 */
export const PLAIN: unique symbol = /*#__PURE__*/ Symbol.for("typedintl.plain");

/**
 * `format` marked with `isPlain` as its {@link PLAIN} check. A call marked pure, not an object
 * literal with a computed key, so bundlers can drop an unused adapter.
 *
 * @internal
 */
export const withPlain = <TFormat extends object>(
  format: TFormat,
  isPlain: (template: string) => boolean,
): TFormat => Object.assign(format, { [PLAIN]: isPlain });
