import { createErrorClient } from "@typedintl/core/errors";
import { errors as catalog } from "./catalog-value.ts";
import { intl, wire } from "./intl.js";

const errors = createErrorClient(() => import("./api-errors.ts"), { intl });

Reflect.set(globalThis, "catalogValueApp", {
  catalog,
  ready: () => errors.ready,
  show: async () => errors.present(await errors.parse(wire)),
});
