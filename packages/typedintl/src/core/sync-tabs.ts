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
export interface SyncTabsOptions<TLocale extends string = string> {
  /**
   * The channel's name: tabs with the same name follow each other. Give each app on one origin
   * its own, and each account its own when a locale belongs to an account
   * (`name: \`account:${userId}\``).
   * @default "locale"
   */
  readonly name?: string | undefined;
  /**
   * What is announced. `"changes"`: every locale change the user makes. `"manual"`: only what the
   * app hands to `announce()`, for an app that tells its other tabs only once it has saved the
   * locale.
   * @default "changes"
   */
  readonly announce?: "changes" | "manual" | undefined;
  /**
   * Replaces the switch to a locale another tab announced, for a tab that does more than
   * `setLocale` (it loads the account again, or opens the page's URL in that locale). Resolve once
   * the tab has switched. It runs one at a time, and of the announcements that arrive meanwhile
   * only the newest is followed. It is handed every announced locale of the app, also the one the
   * instance is in: the page may show another one.
   * @default The instance's `setLocale`
   */
  readonly follow?: ((locale: TLocale) => unknown) | undefined;
  /**
   * Called when a locale another tab switched to fails to load here, or `follow` throws; the
   * current one stays.
   */
  readonly onLoadError?:
    | ((error: unknown, context: { readonly locale: string }) => void)
    | undefined;
}

/** What {@link syncTabs} returns. */
export interface TabSync<TLocale extends string = string> {
  /**
   * Tells the other tabs to switch to `locale`, whatever `announce` is and before any click. This
   * tab does not switch.
   */
  readonly announce: (locale: TLocale) => void;
  /** Stops announcing and following; `announce()` does nothing after it. */
  readonly close: () => void;
}

const USER_INPUT = ["pointerdown", "keydown"] as const;

/** The realm, as a holder of this tab's id under `Symbol.for("typedintl.tab")`. */
const realm: { [id: symbol]: unknown } = globalThis;
/**
 * This tab's id, the same for every copy of this module in the page: sent with each announcement,
 * so a tab's own handles do not follow each other.
 */
const TAB = (realm[Symbol.for("typedintl.tab")] ??= Math.random());

/**
 * Applies a locale the user picks in one tab to the site's other tabs: each tab that calls it
 * announces the user's locale changes over a `BroadcastChannel` and switches to the ones the others
 * announce (loading their words).
 *
 * Only changes the user made are announced: none before the page's first click or key press, so the
 * locale `ready()` picks, or the one the page is hydrated in, never switches another tab (which may
 * show a URL in its own locale). A locale this tab switched to because another announced it is not
 * announced again, and a second handle in the same tab does not follow the first. Where
 * `BroadcastChannel` is missing (or outside the browser), it does nothing.
 *
 * An app that saves the locale to an account announces it itself (`announce: "manual"`, then
 * `announce(locale)` once it is saved) and switches its own way (`follow`).
 *
 * @param i18n - The `defineI18n()` result.
 * @param options - The channel's name, what is announced, how a tab follows, and a handler for a
 *   locale that fails to load.
 * @returns `announce(locale)` and `close()`.
 * @example
 * ```ts
 * import { syncTabs } from "@typedintl/core/tabs";
 *
 * const tabs = syncTabs(i18n);
 * // Later: tabs.close();
 * ```
 */
export function syncTabs<TLocale extends string>(
  i18n: SyncTabsI18n<TLocale>,
  options: SyncTabsOptions<TLocale> = {},
): TabSync<TLocale> {
  if (typeof BroadcastChannel === "undefined" || typeof addEventListener === "undefined") {
    return { announce: () => {}, close: () => {} };
  }
  const { intl } = i18n;
  const { follow: custom } = options;
  const known = (sent: unknown): TLocale | undefined =>
    i18n.locales.find((locale) => locale === sent);
  const channel = new BroadcastChannel(`typedintl:${options.name ?? "locale"}`);
  let closed = false;
  const announce = (locale: TLocale): void => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    if (!closed && known(locale) !== undefined) channel.postMessage([locale, TAB]);
  };
  // The last locale this tab announced, followed or settled on; a switch notifies with the old
  // locale too while the new one's words load, and that notification is no change.
  let current: string = intl.getLocale();
  /** The locale being followed, marked until the instance reaches it: it is not announced back. */
  let following: string | undefined;
  /** A `follow` is running. */
  let running = false;
  let interacted = false;
  // For the handle's life: what the user does after a `follow` ended is the user's own change, so
  // the mark of a `follow` that never switched cannot hide it. A bounce is harmless; a lost
  // announcement is not.
  const interact = (): void => {
    interacted = true;
    if (!running) following = undefined;
  };
  for (const type of USER_INPUT) addEventListener(type, interact, { capture: true });
  const unsubscribe = intl.subscribe((locale) => {
    if (locale === current) return;
    current = locale;
    const followed = locale === following;
    following = undefined;
    if (followed || !interacted || options.announce === "manual") return;
    announce(locale);
  });
  /** The newest announcement, and the `follow` calls before it (one runs at a time). */
  let newest = 0;
  let queue: Promise<void> = Promise.resolve();
  const follow = async (locale: TLocale, id: number): Promise<void> => {
    // Closed, or a newer announcement arrived while a `follow` ran.
    if (id !== newest) return;
    following = locale;
    running = true;
    try {
      await (custom === undefined ? intl.setLocale(locale) : custom(locale));
    } catch (error) {
      following = undefined;
      options.onLoadError?.(error, { locale });
    } finally {
      running = false;
      // A `follow` of the app's may switch after it resolved (a navigation): that switch is the
      // followed one, so the locale stays marked until the instance reaches it.
      if (custom === undefined && following === locale) following = undefined;
    }
  };
  const onMessage = (event: MessageEvent<unknown>): void => {
    // `[locale, tab]`: another handle of this tab (a second `syncTabs` with the name) is not followed.
    const sent: unknown = event.data;
    const parts: readonly unknown[] = Array.isArray(sent) ? sent : [sent];
    const [code, from] = parts;
    const locale = from === TAB ? undefined : known(code);
    if (locale === undefined) return;
    if (custom === undefined) {
      if (locale !== current) void follow(locale, newest);
      return;
    }
    const id = ++newest;
    queue = queue.then(() => follow(locale, id));
  };
  channel.addEventListener("message", onMessage);
  return {
    announce,
    close: () => {
      closed = true;
      newest = -1;
      unsubscribe();
      channel.removeEventListener("message", onMessage);
      channel.close();
      for (const type of USER_INPUT) removeEventListener(type, interact, { capture: true });
    },
  };
}
