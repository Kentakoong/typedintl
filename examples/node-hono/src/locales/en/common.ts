// The default locale is the source of truth: `as const` keeps every message a string literal,
// so keys and ICU parameters are inferred from it. Other locales are checked against its shape.
export const common = {
  greeting: "Hello, {name}!",
  cart: "{count, plural, =0 {Your cart is empty} one {# item in your cart} other {# items in your cart}}",
} as const;
