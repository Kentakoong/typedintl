import type { LocaleShape } from "@typedintl/core";
import type en from "../en/product";

export default {
  title: "Produkt {id}",
  description: "Ein sehr gut typisiertes Produkt.",
} satisfies LocaleShape<typeof en>;
