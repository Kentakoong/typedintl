import { defineMessages } from "../../../../src/core/index.js";

/** A default-locale catalog module: its default export is the namespace. */
export default defineMessages({
  title: "Checkout",
  total: "Total: {amount}",
  items_one: "{count} item",
  items_other: "{count} items",
  payment: {
    card: {
      label: "Card number",
      expired: "Expired {days} days ago",
    },
  },
});
