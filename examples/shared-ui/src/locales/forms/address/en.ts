import { defineMessages } from "@typedintl/core";

export default defineMessages({
  legend: "Shipping address",
  street: "Street",
  city: "City",
  errors: {
    required: "{field} is required.",
    tooLong: "Keep it under {max, number} characters.",
  },
});
