import type { LocaleShape } from "typedintl";
import type { product as enProduct } from "../en/product";

export const product: LocaleShape<typeof enProduct> = {
  title: "Produkt {id}",
  description: "Ein sehr gut typisiertes Produkt.",
};
