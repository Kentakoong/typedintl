import type { TranslationOf } from "@typedintl/core";
import type cart from "#locales/cart";

export default {
  title: "ตะกร้าของคุณ",
  summary: { total: { label: "รวม {amount}" }, items: "{count} ชิ้น" },
} satisfies TranslationOf<typeof cart>;
