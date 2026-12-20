/** What {@link syncTabs} needs from a `defineI18n()` result. */
export interface SyncTabsI18n<TLocale extends string = string> {
  readonly locales: readonly TLocale[];
  readonly intl: {
    readonly getLocale: () => TLocale;
    readonly setLocale: (locale: TLocale) => Promise<void>;
    readonly subscribe: (listener: (locale: TLocale) => void) => () => void;
  };
}

/** Options for {@link syncTabs}. */
export interface SyncTabsOptions {
  /**
   * The channel's name: tabs with the same name follow each other. Give each app on one origin
   * its own.
   * @default "locale"
   */
  readonly name?: string | undefined;
  /** Called when a locale another tab switched to fails to load here; the current one stays. */
  readonly onLoadError?:
    | ((error: unknown, context: { readonly locale: string }) => void)
    | undefined;
}

const USER_INPUT = ["pointerdown", "keydown"] as const;

/**
 * Applies a locale the user picks in one tab to the site's other tabs: each tab that calls it
 * announces the user's locale changes over a `BroadcastChannel` and switches to the ones the others
 * announce (loading their words).
 *
 * Only changes the user made are announced: none before the page's first click or key press, so the
 * locale `ready()` picks, or the one the page is hydrated in, never switches another tab (which may
 * show a URL in its own locale). A locale this tab switched to because another announced it is not
 * announced again. Where `BroadcastChannel` is missing (or outside the browser), it does nothing.
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - The channel's name, and a handler for a locale that fails to load.
 * @returns `close()`: stops announcing and following.
 * @example
 * ```ts
 * import { syncTabs } from "@typedintl/core/tabs";
 *
 * const close = syncTabs(i18n);
 * ```
 */
export function syncTabs<TLocale extends string>(
  i18n: SyncTabsI18n<TLocale>,
  options: SyncTabsOptions = {},
): () => void {
  if (typeof BroadcastChannel === "undefined" || typeof addEventListener === "undefined") {
    return () => {};
  }
  const { intl } = i18n;
  const channel = new BroadcastChannel(`typedintl:${options.name ?? "locale"}`);
  let interacted = false;
  const interact = (): void => {
    interacted = true;
  };
  for (const type of USER_INPUT) addEventListener(type, interact, { capture: true, once: true });
  // The last locale this tab announced, followed or settled on; a switch notifies with the old
  // locale too while the new one's words load, and that notification is no change.
  let current: string = intl.getLocale();
  let following: string | undefined;
  const unsubscribe = intl.subscribe((locale) => {
    if (locale === current) return;
    current = locale;
    if (locale === following || !interacted) return;
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    channel.postMessage(locale);
  });
  const follow = async (sent: unknown): Promise<void> => {
    const locale = i18n.locales.find((known) => known === sent);
    if (locale === undefined || locale === current) return;
    following = locale;
    try {
      await intl.setLocale(locale);
    } catch (error) {
      options.onLoadError?.(error, { locale });
    } finally {
      if (following === locale) following = undefined;
    }
  };
  const onMessage = (event: MessageEvent<unknown>): void => {
    void follow(event.data);
  };
  channel.addEventListener("message", onMessage);
  return () => {
    unsubscribe();
    channel.removeEventListener("message", onMessage);
    channel.close();
    for (const type of USER_INPUT) removeEventListener(type, interact, { capture: true });
  };
}
