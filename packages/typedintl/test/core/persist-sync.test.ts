import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n, type PersistOptions } from "../../src/core/index.js";

const en = { title: "Hello" };
const th = { title: "สวัสดี" };
const de = { title: "Hallo" };

/** One browser tab: its document and storage; tabs share `cookies`, as a browser does. */
function stubBrowser(
  languages: readonly string[],
  written: string[],
): { readonly html: { lang: string } } {
  const html = { lang: "" };
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { languages, language: languages[0] });
  vi.stubGlobal("document", {
    documentElement: html,
    get cookie() {
      return written.at(-1)?.split(";")[0] ?? "";
    },
    set cookie(value: string) {
      written.push(value);
    },
  });
  return { html };
}

/** A tab's i18n: `en`, `th` and `de`, persisted as `persist` says. */
const tab = (persist: PersistOptions) =>
  defineI18n({
    messages: en,
    load: { th: () => Promise.resolve(th), de: () => Promise.resolve(de) },
    persist,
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("persist cookie attributes", () => {
  it("writes the domain, path, secure and sameSite it is given", async () => {
    const written: string[] = [];
    stubBrowser(["th"], written);
    const i18n = tab({
      storage: "cookie",
      domain: ".example.com",
      path: "/app",
      secure: true,
      sameSite: "Strict",
      maxAge: 60,
    });
    await i18n.ready();
    expect(written.at(-1)).toBe(
      "locale=th; path=/app; max-age=60; domain=.example.com; secure; samesite=Strict",
    );
  });

  it("keeps the old cookie by default", async () => {
    const written: string[] = [];
    stubBrowser(["th"], written);
    await tab({ storage: "cookie" }).ready();
    expect(written.at(-1)).toBe("locale=th; path=/; max-age=31536000; samesite=Lax");
  });
});

describe("persist sync across tabs", () => {
  it("switches the other tabs that called ready(), without storing the change again", async () => {
    const written: string[] = [];
    const { html } = stubBrowser(["en"], written);
    const first = tab({ storage: "cookie", sync: true });
    const second = tab({ storage: "cookie", sync: true });
    await Promise.all([first.ready(), second.ready()]);
    const before = written.length;

    const switched = reaches(second, "th");
    await first.intl.setLocale("th");
    expect(await switched).toBe("th");
    expect(second.intl.getLocale()).toBe("th");
    // One write: the tab that made the change stored it; the follower did not write it again.
    expect(written.slice(before)).toEqual(["locale=th; path=/; max-age=31536000; samesite=Lax"]);

    // And back the other way.
    const back = reaches(first, "de");
    await second.intl.setLocale("de");
    expect(await back).toBe("de");
    expect(html.lang).toBe("de");
  });

  it("is off by default, and ignores a locale the app lacks", async () => {
    stubBrowser(["en"], []);
    const off = tab({ storage: "localStorage" });
    const on = tab({ storage: "localStorage", key: "lang", sync: true });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    await Promise.all([off.ready(), on.ready()]);
    const outsider = new BroadcastChannel("typedintl:lang");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    outsider.postMessage("fr");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A BroadcastChannel has no target origin
    outsider.postMessage("th");
    const switched = reaches(on, "th");
    expect(await switched).toBe("th");
    expect(off.intl.getLocale()).toBe("en");
    outsider.close();
  });
});
