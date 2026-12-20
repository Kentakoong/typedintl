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
    heard.push(event.data);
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
    const closeFirst = syncTabs(first);
    const closeSecond = syncTabs(second);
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
    const close = syncTabs(i18n);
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
    const close = syncTabs(i18n, { name: "app" });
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
    const close = syncTabs(i18n);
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
    const close = syncTabs(tab());
    expect(close).toBeTypeOf("function");
    close();
  });
});
