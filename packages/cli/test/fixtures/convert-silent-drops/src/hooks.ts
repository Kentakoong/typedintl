import * as react from "@typedintl/core/providers/react";
import { useTranslations as useT } from "@typedintl/core/providers/react";

interface Catalog {
  readonly checkout: { readonly title: string };
}

const COMMON = "common";
const { useTranslations: useWords } = react;

export function useLabels(): string[] {
  // An explicit catalog type argument: the namespace's import types the call now.
  const checkout = react.useTranslations<Catalog>("checkout");
  // The hook imported under another name.
  const card = useT("checkout.payment");
  // A const holding the namespace.
  const common = useWords(COMMON);
  return [checkout("title"), card("card"), common("hello")];
}
