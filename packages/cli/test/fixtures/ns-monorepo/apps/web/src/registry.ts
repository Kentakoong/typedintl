import { defineErrors, p } from "@typedintl/core/errors";

export const registry = defineErrors({
  name: "web",
  version: "1.0.0",
  typeBase: "https://errors.example.com/",
  domains: ["auth"],
  codes: {
    "auth.email_taken": { status: 409, params: { email: p.string() }, title: "Email taken" },
  },
});
