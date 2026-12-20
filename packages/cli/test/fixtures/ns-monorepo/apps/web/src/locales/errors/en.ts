import { errorMessages } from "@typedintl/core/errors";
import { registry } from "../../registry";

export const errors = errorMessages(
  registry,
  "icu",
)({
  auth: { email_taken: { message: "{email} is already registered." } },
  generic: {
    client: { message: "Check and try again." },
    server: { message: "Something went wrong." },
    network: { message: "Offline." },
  },
  support: "Error ID: {id}",
});
