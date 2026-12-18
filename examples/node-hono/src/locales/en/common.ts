import { defineMessages } from "@typedintl/core";

// The default locale is the source of truth: `defineMessages` types keys and ICU parameters from
// the words, and its import is the namespace (`intl.loadNamespace(common)`). Other locales are
// checked against its shape.
export default defineMessages({
  greeting: "Hello, {name}!",
  cart: "{count, plural, =0 {Your cart is empty} one {# item in your cart} other {# items in your cart}}",
});
