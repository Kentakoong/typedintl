import { errorMessages } from "@typedintl/core/errors";
import { apiErrors } from "./api-errors.ts";

// The value form: the call keeps `apiErrors`, so the registry is imported with the catalog.
export const errors = errorMessages(apiErrors, "icu", { part: true })({
  billing: { card_declined_marker: { message: "Card {brand} was declined." } },
});
