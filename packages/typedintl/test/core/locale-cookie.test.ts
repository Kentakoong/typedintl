import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearLocaleCookie,
  defineI18n,
  localeCookie,
  serializeLocaleCookie,
} from "../../src/core/index.js";
import * as server from "../../src/server/index.js";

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
