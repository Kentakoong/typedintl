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

/** Setting up an i18n with `persist`. */
const setup = (persist: PersistOptions) => () => tab(persist);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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

describe("persist cookie validation", () => {
  it("throws at setup for a cookie browsers reject, as the server does", () => {
    expect(setup({ storage: "cookie", sameSite: "None" })).toThrow(/SameSite=None/u);
    expect(setup({ storage: "cookie", path: "/a;b" })).toThrow(TypeError);
    expect(setup({ storage: "cookie", domain: "bad domain" })).toThrow(TypeError);
    expect(setup({ storage: "cookie", key: "a=b" })).toThrow(TypeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a JS app's value
    const injected = "Lax; Domain=evil.test" as "Lax";
    expect(setup({ storage: "cookie", sameSite: injected })).toThrow(TypeError);
    expect(setup({ storage: "cookie", sameSite: "None", secure: true })).not.toThrow();
    // Local storage writes no cookie.
    expect(setup({ storage: "localStorage", sameSite: "None" })).not.toThrow();
  });

  it("checks in development only: a production build leaves the check out", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(setup({ storage: "cookie", sameSite: "None" })).not.toThrow();
  });

  it("checks in a browser a dev server marks, which has no process", () => {
    vi.stubGlobal("process", undefined);
    // Nothing marks development: the build counts as production.
    expect(setup({ storage: "cookie", sameSite: "None" })).not.toThrow();
    vi.stubGlobal("__TYPEDINTL_DEV__", true);
    vi.stubGlobal("process", { env: { NODE_ENV: "development" } });
    expect(setup({ storage: "cookie", sameSite: "None" })).toThrow(/SameSite=None without Secure/u);
  });
});
