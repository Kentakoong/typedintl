import { defineMessages } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";
import { appErrors } from "../../app-errors";

// The copy of every API error code, checked against the registry where it is written: an undeclared
// {param}, a wrong placeholder type or a code the contract lacks is a compile error naming the key.
// It is one part (`part: true`) of the error messages: the generic copy, support text and enum
// labels are the `errorWords` namespace, and `bindErrors` in ../index.ts checks that the two
// together hold every code. Every locale's errors catalog uses errorMessages the same way.
export default defineMessages(
  errorMessages(appErrors, "icu", { part: true })({
    auth: {
      email_taken: { message: "{email} is already registered.", title: "Email already registered" },
    },
    credits: {
      not_found: { message: "We could not find credit account {id}." },
      insufficient: {
        message:
          "You need {required, plural, one {# credit} other {# credits}}; you have {balance}.",
      },
    },
    validation: {
      failed: { message: "Please fix the highlighted fields." },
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
      malformed: { message: "The request was malformed." },
      not_found: { message: "Not found." },
      body_too_large: { message: "The request is too large." },
    },
  }),
);
