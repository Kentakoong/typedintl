import { errorMessages } from "@typedintl/core/errors";
import type { apiErrors } from "./api-errors.ts";

// Checked from the registry's type alone: this module never imports the registry's value.
export const errors = errorMessages<typeof apiErrors, "icu", true>({ part: true })({
  billing: { card_declined_marker: { message: "Card {brand} was declined." } },
});
