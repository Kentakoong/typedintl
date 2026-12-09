import { createICUSyntax, icuSyntax } from "@typedintl/core/syntax/icu/precompiled";
import { type ICUPackedMessages, registerCompiled } from "@typedintl/core/syntax/icu/runtime";
import { catalogFile, importGenerated } from "../paths.ts";
import { icuAdapter } from "./typedintl-icu-shared.ts";

export default icuAdapter(
  {
    id: "typedintl-icu-precompiled",
    label: "typedintl (ICU, precompiled)",
    notes: {
      coldStart: "includes re-registering the packed payload (drops decoded IR, like a fresh load)",
    },
  },
  async () => {
    // Importing the catalog module registers its packed IR, exactly like the build plugin output.
    const module = await importGenerated<{
      __typedintl_payload: ICUPackedMessages;
      __typedintl_version: number;
    }>(catalogFile("typedintl-icu-precompiled", "scenario", "en"));
    return {
      catalogs: "typedintl-icu-precompiled",
      syntax: icuSyntax,
      freshSyntax: () => createICUSyntax(),
      beforeColdStart: () =>
        registerCompiled(module.__typedintl_payload, module.__typedintl_version),
    };
  },
);
