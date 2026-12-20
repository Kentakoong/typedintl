import { apiErrors } from "@typedintl-examples/api-contract";
import { defineMessages } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";

// Every API error code of the contract, plus the generic copy, checked against the registry where
// it is written: a missing code, an undeclared {param} or a wrong placeholder type is a compile
// error naming the key. Every locale's errors catalog uses errorMessages the same way.
export default defineMessages(
  errorMessages(
    apiErrors,
    "icu",
  )({
    auth: {
      email_taken: { message: "{email} is already registered.", title: "Email already registered" },
    },
    credits: {
      not_found: {
        message: "We could not find credit account {id}.",
        title: "Credit account not found",
      },
      insufficient: {
        message:
          "You need {required, plural, one {# credit} other {# credits}}; you have {balance}.",
        title: "Not enough credits",
      },
    },
    validation: {
      failed: { message: "Some fields need attention.", title: "Validation failed" },
      required: { message: "This field is required." },
      min: { message: "Must be at least {min, number}." },
      max: { message: "Must be at most {max, number}." },
      greater_than: { message: "Must be greater than {min, number}." },
      less_than: { message: "Must be less than {max, number}." },
      min_date: { message: "Must be {min} or later." },
      max_date: { message: "Must be {max} or earlier." },
      min_length: {
        message: "Must be at least {min, plural, one {# character} other {# characters}}.",
      },
      max_length: {
        message: "Must be at most {max, plural, one {# character} other {# characters}}.",
      },
      length: { message: "Must be exactly {length} long." },
      one_of: { message: "Choose one of {values}." },
      format: { message: "Enter a valid {format}." },
      type: { message: "Expected {expected}." },
    },
    request: {
      malformed: { message: "The request was malformed.", title: "Bad request" },
      not_found: {
        message: "We could not find what you were looking for.",
        title: "Not found",
      },
      body_too_large: { message: "The request is too large." },
    },
    enums: { length_unit: { characters: "characters", items: "items" } },
    generic: {
      client: { message: "That didn't work. Check and try again." },
      server: { message: "Something went wrong on our side." },
      network: { message: "You appear to be offline." },
    },
    support: "Error ID: {id}",
  }),
);
