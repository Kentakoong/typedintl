import type { Locale } from "./catalogs";

type Messages = Record<string, Record<string, unknown>>;
export type Namespace = "common" | "home" | "checkout";

/**
 * One dynamic import per locale and namespace (one small chunk each). The default locale is
 * inline in the app, so it needs no loading.
 */
const loaders: Record<Exclude<Locale, "en">, Record<Namespace, () => Promise<Messages>>> = {
  de: {
    common: () => import("./locales/de/common"),
    home: () => import("./locales/de/home"),
    checkout: () => import("./locales/de/checkout"),
  },
};

/**
 * Plain, serializable catalogs for `locale`. Route loaders call this and return the result:
 * TanStack Start dehydrates loader data into the HTML, so the browser starts with exactly the
 * messages the server rendered with (no hydration mismatch, no second fetch).
 */
export async function loadMessages(
  locale: Locale,
  namespaces: readonly Namespace[],
): Promise<Messages> {
  if (locale === "en") return {};
  const modules = await Promise.all(namespaces.map((name) => loaders[locale][name]()));
  return modules.reduce<Messages>((all, module) => ({ ...all, ...module }), {});
}

/** Merge the `messages` that the loaders of all active routes returned. */
export function mergeMessages(loaderData: readonly unknown[]): Messages {
  const merged: Messages = {};
  for (const data of loaderData) {
    if (typeof data !== "object" || data === null || !("messages" in data)) continue;
    const { messages } = data;
    if (typeof messages === "object" && messages !== null) Object.assign(merged, messages);
  }
  return merged;
}
