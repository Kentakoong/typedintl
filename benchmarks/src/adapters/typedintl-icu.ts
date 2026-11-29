import { createICUSyntax, icuSyntax } from "typedintl/syntax/icu";
import { icuAdapter } from "./typedintl-icu-shared.ts";

export default icuAdapter(
  { id: "typedintl-icu", label: "typedintl (ICU, runtime parser)" },
  async () => ({
    catalogs: "typedintl-icu",
    syntax: icuSyntax,
    freshSyntax: () => createICUSyntax(),
  }),
);
