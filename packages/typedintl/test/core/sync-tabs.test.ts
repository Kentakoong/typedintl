import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { syncTabs } from "../../src/tabs/index.js";

const en = { title: "Hello" };

/** A tab's i18n; `slow` holds the `th` words until it is released. */
const tab = (slow?: Promise<void>) =>
  defineI18n({
    messages: en,
    load: {
      th: async () => {
        await slow;
        return { title: "สวัสดี" };
      },
      de: () => Promise.resolve({ title: "Hallo" }),
    },
  });

/** Resolves once `i18n` has switched to `wanted`. */
const reaches = (i18n: ReturnType<typeof tab>, wanted: string): Promise<string> =>
  new Promise((resolve) => {
    const stop = i18n.intl.subscribe((locale) => {
      if (locale !== wanted) return;
      stop();
      resolve(locale);
    });
  });

/** Another tab that only listens: every locale announced on the channel, in order. */
function listener(name = "locale") {
  const channel = new BroadcastChannel(`typedintl:${name}`);
  const heard: unknown[] = [];
  let waiting: (() => void) | undefined;
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    const sent: unknown = event.data;
    heard.push(Array.isArray(sent) ? sent[0] : sent);
    waiting?.();
  });
  const next = (): Promise<unknown> =>
    new Promise((resolve) => {
      const count = heard.length;
      waiting = () => {
        if (heard.length > count) resolve(heard.at(-1));
      };
    });
  return {
    heard,
    next,
    close: () => {
      channel.close();
    },
  };
}

/** Runs `make` with `syncTabs` as another tab has it: its own copy of the module, its own tab id. */
async function inAnotherTab<T>(make: (sync: typeof syncTabs) => T): Promise<T> {
  vi.resetModules();
  const copy = await import("../../src/tabs/index.js");
  return make(copy.syncTabs);
}

/** Lets messages and loads in flight land. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 20);
  });

/** The page's window, where the user clicks. */
let page: EventTarget;
const click = () => page.dispatchEvent(new Event("pointerdown"));

beforeEach(() => {
  page = new EventTarget();
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("syncTabs", () => {
  it("announces the user's change, and the other tab follows without announcing it again", async () => {
    const first = tab();
    const second = tab();
    const ears = listener();
    const { close: closeFirst } = syncTabs(first);
    const { close: closeSecond } = await inAnotherTab((sync) => sync(second));
    click();
    const followed = reaches(second, "th");
    const announced = ears.next();
    await first.intl.setLocale("th");
    expect(await announced).toBe("th");
    expect(await followed).toBe("th");
    // The follower's own switch was not announced: the next thing heard is a later change.
    const later = ears.next();
    await second.intl.setLocale("de");
    expect(await later).toBe("de");
    expect(ears.heard).toEqual(["th", "de"]);
    closeFirst();
    closeSecond();
    ears.close();
  });

  it("announces nothing before the user's first click or key press", async () => {
    const i18n = tab();
    const ears = listener();
    const { close } = syncTabs(i18n);
    await i18n.intl.setLocale("th"); // what `ready()` or hydration does
    const heard = ears.next();
    page.dispatchEvent(new Event("keydown"));
    await i18n.intl.setLocale("de");
    expect(await heard).toBe("de");
    expect(ears.heard).toEqual(["de"]);
    close();
    ears.close();
  });

  it("announces a change the user makes while it follows another tab", async () => {
    const { promise: slow, resolve: release } = Promise.withResolvers<void>();
    const i18n = tab(slow);
    const ears = listener("app");
    const { close } = syncTabs(i18n, { name: "app" });
    click();
    const other = new BroadcastChannel("typedintl:app");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    other.postMessage("th");
    await vi.waitFor(() => {
      expect(ears.heard).toEqual(["th"]); // the other tab's announcement; `th` is still loading here
    });
    await i18n.intl.setLocale("de");
    await vi.waitFor(() => {
      expect(ears.heard).toEqual(["th", "de"]);
    });
    release();
    await settle();
    // Following `th` is never announced back.
    expect(ears.heard).toEqual(["th", "de"]);
    other.close();
    close();
    ears.close();
  });

  it("ignores a locale the app lacks, and stops on close()", async () => {
    const i18n = tab();
    const { close } = syncTabs(i18n);
    const other = new BroadcastChannel("typedintl:locale");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    other.postMessage("fr");
    const switched = reaches(i18n, "de");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    other.postMessage("de");
    expect(await switched).toBe("de");
    close();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    other.postMessage("th");
    await settle();
    expect(i18n.intl.getLocale()).toBe("de");
    other.close();
  });

  it("does nothing outside the browser", () => {
    vi.stubGlobal("addEventListener", undefined);
    const tabs = syncTabs(tab());
    expect(() => {
      tabs.announce("th");
      tabs.close();
    }).not.toThrow();
  });

  it('with announce: "manual", only announce() tells the other tabs', async () => {
    const first = tab();
    const second = tab();
    const ears = listener("account");
    const saver = syncTabs(first, { name: "account", announce: "manual" });
    const other = await inAnotherTab((sync) =>
      sync(second, { name: "account", announce: "manual" }),
    );
    click();
    // A switch the user made that the app did not save: nobody is told.
    await first.intl.setLocale("de");
    await settle();
    expect(ears.heard).toEqual([]);
    expect(second.intl.getLocale()).toBe("en");
    // The saved language: announced before any click too, and followed.
    const followed = reaches(second, "th");
    saver.announce("th");
    expect(await followed).toBe("th");
    expect(ears.heard).toEqual(["th"]);
    // A locale the app lacks is not announced.
    // @ts-expect-error -- "fr" is no locale of the app
    saver.announce("fr");
    await settle();
    expect(ears.heard).toEqual(["th"]);
    saver.close();
    other.close();
    ears.close();
  });

  it("announce() after close() does nothing", () => {
    const tabs = syncTabs(tab());
    tabs.close();
    expect(() => {
      tabs.announce("th");
      tabs.close();
    }).not.toThrow();
  });

  it("two handles in one tab do not follow each other; another tab follows both", async () => {
    const page1 = tab();
    const page2 = tab();
    const elsewhere = tab();
    const followed: string[] = [];
    const options = { name: "one-tab", announce: "manual" } as const;
    const saver = syncTabs(page1, options);
    const sameTab = syncTabs(page2, {
      ...options,
      follow: (locale) => {
        followed.push(`same tab: ${locale}`);
      },
    });
    const other = await inAnotherTab((sync) =>
      sync(elsewhere, {
        ...options,
        follow: (locale) => {
          followed.push(`other tab: ${locale}`);
        },
      }),
    );
    saver.announce("th");
    await settle();
    expect(followed).toEqual(["other tab: th"]);
    saver.close();
    sameTab.close();
    other.close();
  });

  it("follow replaces the switch: one at a time, the newest announcement wins", async () => {
    const i18n = tab();
    const { promise: first, resolve: release } = Promise.withResolvers<void>();
    const followed: string[] = [];
    const errors: unknown[] = [];
    const tabs = syncTabs(i18n, {
      announce: "manual",
      follow: async (locale) => {
        followed.push(locale);
        if (followed.length === 1) await first;
        if (locale === "de") throw new Error("no page");
      },
      onLoadError: (error, { locale }) => {
        errors.push([String(error), locale]);
      },
    });
    const other = new BroadcastChannel("typedintl:locale");
    const send = (locale: string): void => {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
      other.postMessage(locale);
    };
    // The locale the instance is in is handed over too: the page may show another one.
    send("en");
    await vi.waitFor(() => {
      expect(followed).toEqual(["en"]);
    });
    // Two more arrive while the first is followed: only the newest runs after it.
    send("th");
    send("de");
    await settle();
    expect(followed).toEqual(["en"]);
    release();
    await vi.waitFor(() => {
      expect(followed).toEqual(["en", "de"]);
    });
    await settle();
    // The instance was never switched by syncTabs itself, and a failing follow is reported.
    expect(i18n.intl.getLocale()).toBe("en");
    expect(errors).toEqual([["Error: no page", "de"]]);
    tabs.close();
    send("th");
    await settle();
    expect(followed).toEqual(["en", "de"]);
    other.close();
  });

  it("a locale switched to by follow is not announced back", async () => {
    const i18n = tab();
    const ears = listener("pair");
    const tabs = syncTabs(i18n, { name: "pair", follow: (locale) => i18n.intl.setLocale(locale) });
    click();
    const other = new BroadcastChannel("typedintl:pair");
    const switched = reaches(i18n, "de");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    other.postMessage("de");
    expect(await switched).toBe("de");
    await settle();
    expect(ears.heard).toEqual(["de"]);
    tabs.close();
    other.close();
    ears.close();
  });
});
