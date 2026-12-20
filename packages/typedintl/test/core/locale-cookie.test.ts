import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearLocaleCookie,
  defineI18n,
  localeCookie,
  serializeLocaleCookie,
} from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import * as server from "../../src/server/index.js";
import { namespaceModules } from "../helpers/namespaces.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("locale cookie helpers in the browser-safe core", () => {
  it("are the server's own helpers", () => {
    expect(server.serializeLocaleCookie).toBe(serializeLocaleCookie);
    expect(server.clearLocaleCookie).toBe(clearLocaleCookie);
    expect(server.localeCookie).toBe(localeCookie);
  });

  it("write a header a browser takes as document.cookie", () => {
    const options = { name: "lang", maxAge: 31_536_000, secure: true } as const;
    expect(serializeLocaleCookie("th", options)).toBe(
      "lang=th; Max-Age=31536000; Path=/; Secure; SameSite=Lax",
    );
    expect(clearLocaleCookie(options)).toBe(
      "lang=; Max-Age=0; Path=/; Secure; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
  });

  it("give a cookie collector its name, value and attributes", () => {
    expect(
      localeCookie("th", { name: "lang", maxAge: 60.9, domain: ".x.test", secure: true }),
    ).toEqual({
      name: "lang",
      value: "th",
      path: "/",
      domain: ".x.test",
      maxAge: 60,
      sameSite: "lax",
      secure: true,
      httpOnly: false,
    });
    // `null` expires it, with the name, path and domain it was written with.
    expect(localeCookie(null, { sameSite: "Strict" })).toEqual({
      name: "locale",
      value: "",
      path: "/",
      domain: undefined,
      maxAge: 0,
      expires: new Date(0),
      sameSite: "strict",
      secure: false,
      httpOnly: false,
    });
    expect(() => localeCookie("th", { name: "bad name" })).toThrow(TypeError);
    expect(() => localeCookie("th", { sameSite: "None" })).toThrow(TypeError);
  });
});

const stub = (languages: readonly string[], written: string[]) => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { languages, language: languages[0] });
  vi.stubGlobal("document", {
    documentElement: { lang: "" },
    get cookie() {
      return written.at(-1)?.split(";")[0] ?? "";
    },
    set cookie(value: string) {
      written.push(value);
    },
  });
};
const make = (initial?: boolean) =>
  defineI18n({
    messages: { title: "Hello" },
    load: { th: () => Promise.resolve({ title: "สวัสดี" }) },
    persist: { storage: "cookie", initial },
  });

/** A `defineI18n` whose `th` words load only when the test settles them. */
const slow = (initial?: boolean) => {
  let settle: { resolve: (words: { title: string }) => void; reject: (error: Error) => void } = {
    resolve: () => undefined,
    reject: () => undefined,
  };
  const th = new Promise<{ title: string }>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const i18n = defineI18n({
    messages: { title: "Hello" },
    load: {
      th: () => th,
      ja: () => Promise.resolve({ title: "こんにちは" }),
      de: () => Promise.reject(new Error("offline")),
    },
    persist: { storage: "cookie", initial },
  });
  return { i18n, settle };
};
const stored = (written: readonly string[]) => written.map((cookie) => cookie.split(";")[0]);

describe("a pick made while ready() loads the first locale", () => {
  it.each([false, undefined])("is stored once the load settles (initial: %s)", async (initial) => {
    const written: string[] = [];
    stub(["th"], written);
    const { i18n, settle } = slow(initial);
    const ready = i18n.ready();
    await i18n.intl.setLocale("ja");
    settle.resolve({ title: "สวัสดี" });
    await ready;
    expect(stored(written).at(-1)).toBe("locale=ja");
    expect(stored(written)).not.toContain(initial === false ? "locale=th" : "locale=en");
  });

  it.each([false, undefined])(
    "is stored when the first load fails (initial: %s)",
    async (initial) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const written: string[] = [];
      stub(["th"], written);
      const { i18n, settle } = slow(initial);
      const ready = i18n.ready();
      await i18n.intl.setLocale("ja");
      settle.reject(new Error("offline"));
      await ready;
      expect(stored(written)).toEqual(["locale=ja"]);
      error.mockRestore();
    },
  );
});

describe("a pick of the locale active before ready(), while the first locale loads", () => {
  it.each([
    [false, "resolve"],
    [undefined, "resolve"],
    [false, "reject"],
    [undefined, "reject"],
  ] as const)("is stored (initial: %s, the load settles: %s)", async (initial, outcome) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const written: string[] = [];
    stub(["th"], written);
    const { i18n, settle } = slow(initial);
    const ready = i18n.ready();
    await i18n.intl.setLocale("en");
    if (outcome === "resolve") settle.resolve({ title: "สวัสดี" });
    else settle.reject(new Error("offline"));
    await ready;
    expect(i18n.intl.getLocale()).toBe("en");
    expect(stored(written).at(-1)).toBe("locale=en");
    expect(stored(written)).not.toContain("locale=th");
    error.mockRestore();
  });

  it("is stored when namespaces are the catalog modules", async () => {
    const written: string[] = [];
    stub(["th"], written);
    const modules = namespaceModules();
    const home = modules.namespace("home", { en: { title: "Home" }, th: { title: "หน้าแรก" } });
    const i18n = defineI18n({
      locales: ["en", "th"],
      load: namespaces(),
      persist: { storage: "cookie", initial: false },
    });
    await i18n.intl.loadNamespace(home);
    const held = Promise.withResolvers<unknown>();
    modules.intercept((path) => (path === "home/th" ? held.promise : undefined));
    const ready = i18n.ready();
    await i18n.intl.setLocale("en");
    held.resolve({ default: { title: "หน้าแรก" } });
    await ready;
    expect(i18n.intl.getLocale()).toBe("en");
    expect(stored(written)).toEqual(["locale=en"]);
  });
});

/** Silences the load failure `ready()` reports. */
const quietly = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

describe("a pick that never becomes the locale, while the first locale loads", () => {
  it.each([false, undefined])(
    "stores no unknown locale, and keeps the valid pick before it (initial: %s)",
    async (initial) => {
      const error = quietly();
      const written: string[] = [];
      stub(["th"], written);
      const { i18n, settle } = slow(initial);
      const ready = i18n.ready();
      await i18n.intl.setLocale("ja");
      // @ts-expect-error -- a locale outside `locales`, as a cookie or a URL could carry
      await i18n.intl.setLocale("xx").catch(() => undefined);
      settle.resolve({ title: "สวัสดี" });
      await ready;
      expect(stored(written)).not.toContain("locale=xx");
      expect(stored(written).at(-1)).toBe("locale=ja");
      error.mockRestore();
    },
  );

  it.each([false, undefined])(
    "stores no locale whose load failed (initial: %s)",
    async (initial) => {
      const error = quietly();
      const written: string[] = [];
      stub(["th"], written);
      const { i18n, settle } = slow(initial);
      const ready = i18n.ready();
      await i18n.intl.setLocale("de").catch(() => undefined);
      settle.resolve({ title: "สวัสดี" });
      await ready;
      // The later switch cancelled the first one's, and failed: the locale stays.
      expect(i18n.intl.getLocale()).toBe("en");
      expect(stored(written)).not.toContain("locale=de");
      error.mockRestore();
    },
  );

  it.each([false, undefined])(
    "stores no pick of the first locale when its load fails (initial: %s)",
    async (initial) => {
      const error = quietly();
      const written: string[] = [];
      stub(["th"], written);
      const { i18n, settle } = slow(initial);
      const ready = i18n.ready();
      const picked = i18n.intl.setLocale("th").catch(() => undefined);
      settle.reject(new Error("offline"));
      await Promise.all([ready, picked]);
      expect(i18n.intl.getLocale()).toBe("en");
      expect(stored(written)).toEqual([]);
      error.mockRestore();
    },
  );
});

describe("persist initial: false", () => {
  it("stores only a later change, not the locale ready() starts in", async () => {
    const written: string[] = [];
    stub(["th"], written);
    const i18n = make(false);
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("th");
    expect(written).toEqual([]);
    await i18n.intl.setLocale("en");
    expect(written).toEqual(["locale=en; path=/; max-age=31536000; samesite=Lax"]);
  });

  it("still reads the stored choice, and stores the start locale by default", async () => {
    const written: string[] = ["locale=th"];
    stub(["en"], written);
    const i18n = make(false);
    await i18n.ready();
    expect(i18n.intl.getLocale()).toBe("th");
    expect(written).toEqual(["locale=th"]);

    const fresh: string[] = [];
    stub(["th"], fresh);
    await make().ready();
    expect(fresh).toEqual(["locale=th; path=/; max-age=31536000; samesite=Lax"]);
  });
});
