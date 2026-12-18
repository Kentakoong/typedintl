import { createNamespaceSet } from "@typedintl/core/namespace";
import { useTranslations } from "@typedintl/core/providers/react";
import { i18n } from "../i18n";

export function useSection(name: string, ready: Promise<unknown>, paying: boolean): string[] {
  const nested = useTranslations("checkout.payment", ready);
  const page = useTranslations(`pages.${name}`);
  const section = useTranslations(name);
  const either = useTranslations(paying ? "checkout" : "common");
  return [nested("card"), page("title"), section("title"), either("title")];
}

export const preloadPage = (name: string): unknown =>
  createNamespaceSet(i18n).preload("en", ["common", `pages.${name}`]);
