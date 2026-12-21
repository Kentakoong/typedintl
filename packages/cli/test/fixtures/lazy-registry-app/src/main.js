import { createErrorClient } from "@typedintl/core/errors";
import { intl, wire } from "./intl.js";

// The registry is a loader: its module is a chunk the browser fetches on the first error.
const errors = createErrorClient(() => import("./api-errors.ts"), { intl });

Reflect.set(globalThis, "lazyApp", {
  ready: () => errors.ready,
  early: () => errors.message(errors.from(wire)),
  show: async () => errors.present(await errors.parse(wire)),
});
