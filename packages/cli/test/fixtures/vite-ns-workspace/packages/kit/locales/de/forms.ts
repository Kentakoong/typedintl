import type { LocaleShape } from "@typedintl/core";
import type en from "../en/forms";

export default {
  email: { label: "E-Mail-Adresse", required: "Gib deine E-Mail-Adresse ein" },
} satisfies LocaleShape<typeof en>;
