import { apiErrors } from "@typedintl-examples/api-contract";
import { defineErrors, p } from "@typedintl/core/errors/registry";

/**
 * The browser's view of the shop API's error contract: the API's codes, plus context params that
 * the browser fills in and the server never sends. Any message, title, action or generic message
 * may use `{appName}`; the error client reads its value (`bindErrors(..., { context })`). The
 * API's registry stays as it is: this one extends it.
 */
export const appErrors = defineErrors({
  name: apiErrors.name,
  version: apiErrors.version,
  domains: [],
  extends: [apiErrors],
  codes: {},
  context: { appName: p.string() },
});

export type AppErrors = typeof appErrors;
