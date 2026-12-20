import { defineMessages } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";
import { appErrors } from "../../app-errors";

// The words any error may show, whatever its code: the second part of the error messages, read
// where the `errors` namespace has no such key. `{appName}` is a context param (../../app-errors.ts):
// the browser fills it in, so any of these may use it.
export default defineMessages(
  errorMessages(appErrors, "icu", { part: true })({
    enums: { length_unit: { characters: "characters", items: "items" } },
    generic: {
      client: { message: "That didn't work. Check and try again." },
      server: { message: "Something went wrong at {appName}." },
      network: { message: "You appear to be offline." },
    },
    support: "Error ID: {id}",
  }),
);
