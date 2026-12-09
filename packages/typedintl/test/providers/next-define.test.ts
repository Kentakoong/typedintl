import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { bindErrors, createProblems } from "../../src/errors/index.js";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { defineI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors, thErrors } from "../fixtures/error-contract.js";

const en = {
  home: { title: "Home" },
  nav: { about: "About" },
} as const;

const fr = {
  home: { title: "Accueil" },
  nav: { about: "À propos" },
} as const;

const pathnames = {
  "/": "/",
  "/about": { en: "/about", fr: "/a-propos" },
};

const CustomLink = (props: Record<string, unknown>) =>
  createElement("a", { href: typeof props["href"] === "string" ? props["href"] : "" });

function unloadedLocale(): "fr" {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately unsupported locale
  return "de" as "fr";
}

describe("createNextIntl(i18n, options)", () => {
  const config = { locales: ["en", "fr"], defaultLocale: "en" } as const;

  it("reuses a defineI18n result on the server, with lazy loaders", async () => {
    const load = vi.fn<() => Promise<typeof fr>>(() => Promise.resolve(fr));
    const i18n = defineI18n({ config, messages: en, load: { fr: load } });
    const { getTranslations, routes, getPathname } = ServerNext.createNextIntl(i18n, {
      prefixMode: "always",
      pathnames,
    });
    expect(routes.locales).toEqual(["en", "fr"]);
    expect(getPathname({ href: "/about", locale: "fr" })).toBe("/fr/a-propos");
    const t = await getTranslations({ locale: "fr", namespace: "home" });
    expect(t("title")).toBe("Accueil");
    expect(load).toHaveBeenCalledTimes(1);
    const tEn = await getTranslations({ locale: "en" });
    expect(tEn("nav.about")).toBe("About");
    await expect(getTranslations({ locale: unloadedLocale() })).rejects.toThrow(
      'unsupported locale "de"',
    );
  });

  it("reuses a React defineI18n result on the client and keeps the config form working", async () => {
    const i18n = defineI18n({ config, messages: en, load: { fr } });
    const nextIntl = ClientNext.createNextIntl(i18n, { navigation: { Link: CustomLink } });
    const t = await nextIntl.getTranslations({ locale: "fr" });
    expect(t("home.title")).toBe("Accueil");
    const html = renderToString(
      createElement(
        nextIntl.IntlProvider,
        { locale: "fr" },
        createElement(nextIntl.Link, { href: "/about" }),
      ),
    );
    expect(html).toContain('href="/fr/about"');
    const legacy = ClientNext.createNextIntl({ defaultLocale: "en", locales: { en, fr } });
    expect((await legacy.getTranslations({ locale: "fr" }))("nav.about")).toBe("À propos");
  });
});

describe("createNextIntl(i18n) with an errors binding", () => {
  const i18n = defineI18n({
    locales: ["en", "th"],
    messages: { errors: enErrors },
    load: { th: () => Promise.resolve({ errors: thErrors }) },
    syntax: icuSyntax,
    errors: bindErrors(apiErrors),
  });
  const problems = createProblems(apiErrors);
  const body = problems.toBody(problems.problem("auth.email_taken", { email: "a@x" })).body;

  it("gives Server Components getErrorClient() in the request or an explicit locale", async () => {
    const { getErrorClient, useErrorClient } = ServerNext.createNextIntl(i18n);
    const english = await getErrorClient();
    expect(english.message(english.from(body))).toBe("a@x is already registered.");
    const th = await getErrorClient({ locale: "th" });
    expect(th.message(th.from(body))).toBe("a@x ถูกใช้แล้ว");
    expect(() => useErrorClient()).toThrow(/client/u);
  });

  it("gives Client Components useErrorClient() in the provider's locale", async () => {
    const nextIntl = ClientNext.createNextIntl(i18n);
    const th = await nextIntl.getErrorClient({ locale: "th" });
    expect(th.message(th.from(body))).toBe("a@x ถูกใช้แล้ว");
    vi.stubGlobal("window", {}); // the browser: setRequestLocale is a no-op during SSR
    nextIntl.setRequestLocale("th"); // loads the Thai catalog into the client instance
    vi.unstubAllGlobals();
    await vi.waitFor(async () => {
      expect(await nextIntl.getLocale()).toBe("th");
    });
    function Message() {
      const errors = nextIntl.useErrorClient();
      return createElement("p", null, errors.message(errors.from(body)));
    }
    const html = renderToString(
      createElement(nextIntl.IntlProvider, { locale: "th" }, createElement(Message)),
    );
    expect(html).toBe("<p>a@x ถูกใช้แล้ว</p>");
  });
});
