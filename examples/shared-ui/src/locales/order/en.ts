import { defineMessages } from "@typedintl/core";

export default defineMessages({
  heading: "Your order",
  status:
    "{status, select, pending {Waiting for payment} shipped {On its way} delivered {Delivered} other {Unknown}}",
  items: "{count, plural, =0 {No items} one {# item} other {# items}}",
  next: "Next step",
  help: "Questions? <help>Contact support</help>.",
});
