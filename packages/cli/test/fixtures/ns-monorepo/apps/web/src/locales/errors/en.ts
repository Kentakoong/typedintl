import { errorMessages } from "@typedintl/core/errors";
import { registry } from "../../registry";

export const errors = errorMessages(
  registry,
  "icu",
)({
  auth: { email_taken: { message: "{email} is already registered." } },
  generic: { client: "Check and try again.", server: "Something went wrong.", network: "Offline." },
  support: "Error ID: {id}",
});
