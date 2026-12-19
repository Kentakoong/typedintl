import { defineMessages, type LocaleShape } from "@typedintl/core";
import type en from "./en.js";

export default defineMessages({
  done: "เสร็จ",
} as const satisfies LocaleShape<typeof en>);
