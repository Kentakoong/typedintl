import type { LocaleShape } from "@typedintl/core";
import type { Catalog } from "virtual:typedintl/catalogs";

export default {
  title: "ชำระเงิน",
  payment: {
    title: "การชำระเงิน",
    card: { number: "หมายเลขบัตร", expired: "บัตรหมดอายุ" },
  },
  steps: { cart: { title: "ตะกร้า" }, pay: { title: "จ่าย" } },
} satisfies LocaleShape<Catalog["checkout"]>;
