import type { LocaleShape } from "@typedintl/core";
import type { home as enHome } from "../en/home";

export const home: LocaleShape<typeof enHome> = {
  title: "Willkommen",
  form: { required: "Pflichtfeld" },
};
