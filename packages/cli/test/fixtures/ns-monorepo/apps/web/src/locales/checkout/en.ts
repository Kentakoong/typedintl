export default {
  title: "Checkout",
  payment: {
    title: "Payment",
    card: { number: "Card number", expired: "Card expired" },
  },
  steps: { cart: { title: "Cart" }, pay: { title: "Pay" } },
} as const;
