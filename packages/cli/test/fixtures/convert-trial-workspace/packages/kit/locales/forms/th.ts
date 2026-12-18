import type { LocaleShape } from "@typedintl/core";
import type en from "./en";

export default { required: "จำเป็น", email: "อีเมล" } satisfies LocaleShape<typeof en>;
