import { defineMessages } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";
import type { apiErrors } from "../../api-errors";

// Checked from the registry's type alone: `import type` keeps the registry module out of the
// first load, and a missing code, an undeclared {param} or a stale key is still a compile error.
export default defineMessages(
  errorMessages<typeof apiErrors, "icu">()({
    cart: {
      limit: { message: "You can add at most {max, number} items.", title: "Cart is full" },
      busy: { message: "The cart is busy. Try again in a moment." },
    },
    generic: {
      client: { message: "That did not work. Check your input and try again." },
      server: { message: "Something went wrong on our side." },
      network: { message: "You seem to be offline." },
    },
    support: "Error ID: {id}",
  }),
);
