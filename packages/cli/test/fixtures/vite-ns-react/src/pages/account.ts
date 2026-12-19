import { useTranslations } from "@typedintl/core/providers/react";
import { createElement, type ReactNode, useEffect } from "react";
import account from "#locales/account";

/** The account page: Thai has no words for it, so it renders the English ones there. */
export default function AccountPage({
  onReady,
}: {
  readonly onReady?: (() => void) | undefined;
}): ReactNode {
  const t = useTranslations(account);
  useEffect(() => onReady?.(), [onReady]);
  return createElement("section", null, createElement("h2", null, t("title")));
}
