import type { LocaleShape } from "@typedintl/core";
import type en from "./en";

export default { hello: "สวัสดี" } satisfies LocaleShape<typeof en>;
