import type { CustomCheckRule } from "@typedintl/core/config";

// Rules of this app's own, named by `customRules` in `typedintl.config.ts`. Only `typedintl check`
// imports this file: the app and the Vite plugin read the config, never these rules.
export default [
  {
    id: "shop/no-ellipsis-dots",
    severity: "error",
    check: ({ text }) =>
      text.includes("...") ? "write the ellipsis character (…), not three dots" : undefined,
  },
] satisfies CustomCheckRule[];
