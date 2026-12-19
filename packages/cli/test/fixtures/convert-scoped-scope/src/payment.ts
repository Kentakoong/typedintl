import { i18n } from "./i18n";

export function labels(): string[] {
  const t = i18n.intl.t.scope("checkout");
  // `payment` is a subtree of checkout here (and a namespace of its own too).
  const card = t.scope("payment");
  const payment = i18n.intl.t.scope("payment");
  return [t("title"), card("card"), payment("title")];
}
