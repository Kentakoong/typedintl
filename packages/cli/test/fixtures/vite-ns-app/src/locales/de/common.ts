import type { LocaleShape } from "@typedintl/core";
import type en from "../en/common";

export default { appName: "Eckladen", hello: "Hallo {name}" } satisfies LocaleShape<typeof en>;
