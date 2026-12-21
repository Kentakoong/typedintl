import { createErrorClient } from "@typedintl/core/errors";
import { apiErrors } from "./api-errors.ts";
import { intl, wire } from "./intl.js";

const errors = createErrorClient(apiErrors, { intl });

Reflect.set(globalThis, "eagerApp", {
  ready: () => errors.ready,
  show: async () => errors.present(await errors.parse(wire)),
});
