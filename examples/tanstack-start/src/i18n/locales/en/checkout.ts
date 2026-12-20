import { defineMessages } from "@typedintl/core";

// Nested keys stay readable up to the type-level depth limit of 8 segments:
// `checkout.payment.card.errors.expired` is 5 deep.
export default defineMessages({
  stock: {
    check: "Check stock",
    left: "Only {count, plural, one {# card reader} other {# card readers}} left.",
  },
  title: "Checkout",
  delivery: "Ships in {days, plural, one {# day} other {# days}}.",
  summary: {
    items: "{count, plural, one {# item} other {# items}} in your cart",
    total: "Total: {amount, number}",
  },
  payment: {
    title: "Payment",
    card: {
      label: "Card number",
      submit: "Pay now",
      errors: {
        required: "Enter your card number.",
        expired: "This card expired {days, plural, one {# day} other {# days}} ago.",
      },
    },
  },
});
