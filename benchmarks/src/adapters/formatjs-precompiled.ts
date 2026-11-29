import { formatjsAdapter } from "./formatjs-shared.ts";

export default formatjsAdapter({
  id: "formatjs-precompiled",
  label: "@formatjs/intl (`formatjs compile --ast`)",
  packages: ["@formatjs/intl", "@formatjs/cli", "intl-messageformat"],
});
