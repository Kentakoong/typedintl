import { defineErrors, p } from "@typedintl/core/errors/registry";

/**
 * A registry module for code that reads error facts synchronously (status, retryable, params,
 * the legacy number of a code): it imports only the light subpath, so the error client stays out
 * of what loads this file.
 */
export const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["cart"],
  codes: {
    "cart.limit": {
      status: 409,
      surface: "field",
      params: { max: p.integer() },
      "x-acme": { legacyCode: 3002 },
    },
    "cart.busy": { status: 503, retryable: true },
  },
  extensions: {
    "x-code-list": { schemaVersion: 3, legacyNumericCodes: { "cart.limit": [3101] } },
  },
} as const);
