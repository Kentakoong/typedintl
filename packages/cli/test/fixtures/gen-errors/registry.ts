import { defineErrors, p, validationCodes } from "@typedintl/core/errors";

export const contractErrors = defineErrors({
  name: "module-api",
  version: "2.0.0",
  extends: [validationCodes],
  domains: ["auth"],
  codes: { "auth.email_taken": { status: 409, surface: "field", params: { email: p.string() } } },
});
