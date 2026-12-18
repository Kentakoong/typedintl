import type { LocaleShape } from "@typedintl/core";
import type en from "../en/common";

export default { hello: "สวัสดี {name}" } satisfies LocaleShape<typeof en>;
