import { formatjsAdapter } from "./formatjs-shared.ts";

export default formatjsAdapter({
  id: "formatjs",
  label: "@formatjs/intl (runtime parse)",
  packages: ["@formatjs/intl", "intl-messageformat"],
});
