import { defineErrors, p, validationCodes } from "@typedintl/core/errors/registry";

/**
 * The error contract of the shop API. The server throws these codes, the browser renders them,
 * and `errors.registry.json` (generated) lets other languages read the same contract.
 */
export const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  typeBase: "https://errors.example.com/",
  extends: [validationCodes], // validation.*, request.*
  domains: ["auth", "credits"],
  codes: {
    "auth.email_taken": {
      status: 409,
      surface: "field", // shown next to the email input
      params: { email: p.string() },
      title: "Email already registered",
    },
    "credits.not_found": {
      status: 404,
      params: { id: p.string() },
      title: "Credit account not found",
    },
    "credits.insufficient": {
      status: 402,
      params: { required: p.integer(), balance: p.integer() },
      title: "Not enough credits",
    },
  },
});

export type ApiErrors = typeof apiErrors;
