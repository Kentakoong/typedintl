import { describe, expect, it } from "vitest";
import { createIntl, defineI18n } from "../../src/core/index.js";
import { createErrorClient } from "../../src/errors/index.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { localeMiddleware } from "../../src/providers/tanstack-start/index.js";
import { i18nMiddleware, type HonoContextLike } from "../../src/server/hono/index.js";
import { createLocaleMiddleware, getRequestLocale, runWithLocale } from "../../src/server/index.js";
import { apiErrors, createErrorsIntl } from "../fixtures/error-contract.js";
import { pick, randomYield, seeded } from "../helpers/complexity.js";

const LOCALES = ["en", "de", "fr", "th", "ja"] as const;
type Locale = (typeof LOCALES)[number];
const REQUESTS = 1200;

/** A catalog whose every message names its locale, so a leaked catalog is visible in the output. */
const catalogFor = (locale: string) => ({
  greet: `[${locale}] Hello {name}`,
  nav: { home: `[${locale}] Home` },
});

/** `count` request plans: a locale and a request id, spread over the locales at random. */
function plans(seed: number, count = REQUESTS): { locale: Locale; id: number }[] {
  const random = seeded(seed);
  return Array.from({ length: count }, (_, id) => ({ locale: pick(random, LOCALES), id }));
}

/** A loader that resolves each locale's catalog after a few random event-loop hops. */
function delayedLoader(seed: number, calls: Map<string, number>) {
  const random = seeded(seed);
  return async (locale: string) => {
    calls.set(locale, (calls.get(locale) ?? 0) + 1);
    await randomYield(random);
    await randomYield(random);
    return catalogFor(locale);
  };
}

/** Minimal stand-in for Hono's `Context`. */
function honoContext(request: Request) {
  const vars = new Map<string, unknown>();
  const url = new URL(request.url);
  const context: HonoContextLike & { res: Response } = {
    req: { raw: request, query: (name) => url.searchParams.get(name) ?? undefined },
    res: new Response("ok"),
    set: (key, value) => {
      vars.set(key, value);
    },
  };
  return { context, vars };
}

const formatT = (t: unknown, name: string): unknown =>
  typeof t === "function" ? Reflect.apply(t, undefined, ["greet", { name }]) : undefined;

describe("locale isolation under 1,000+ interleaved requests", () => {
  it("runWithLocale never leaks a locale across interleaved async scopes", async () => {
    const random = seeded(1);
    const seen = await Promise.all(
      plans(11).map(({ locale, id }) =>
        runWithLocale(locale, async () => {
          const reads: (string | undefined)[] = [];
          for (let hop = 0; hop < 4; hop++) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- each hop interleaves with other requests
            await randomYield(random);
            reads.push(getRequestLocale());
          }
          // A nested scope shadows the outer one and restores it afterwards.
          const nested = await runWithLocale(`${locale}-x`, async () => {
            await randomYield(random);
            return getRequestLocale();
          });
          reads.push(getRequestLocale());
          return { id, locale, reads, nested };
        }),
      ),
    );
    for (const { locale, reads, nested } of seen) {
      expect(reads).toEqual([locale, locale, locale, locale, locale]);
      expect(nested).toBe(`${locale}-x`);
    }
    expect(getRequestLocale()).toBeUndefined();
  });

  it("createLocaleMiddleware keeps each response, header and catalog on its request's locale", async () => {
    const random = seeded(2);
    const withLocale = createLocaleMiddleware({
      locales: LOCALES,
      defaultLocale: "en",
      headerName: "x-locale",
    });
    const i18n = defineI18n({
      config: { locales: [...LOCALES], defaultLocale: "en" },
      messages: catalogFor("en"),
      load: Object.fromEntries(LOCALES.map((locale) => [locale, catalogFor(locale)])),
    });
    const responses = await Promise.all(
      plans(22).map(async ({ locale, id }) => {
        const request = new Request(`http://x/${id}`, { headers: { "accept-language": locale } });
        const response = await withLocale(request, async (_req, detected) => {
          await randomYield(random);
          const current = getRequestLocale(LOCALES) ?? "none";
          await randomYield(random);
          // Pinned views share catalogs but never the active locale.
          const text = current === "none" ? "" : formatT(i18n.forLocale(current).t, String(id));
          return new Response(`${detected}|${current}|${String(text)}`);
        });
        return { locale, id, response };
      }),
    );
    for (const { locale, id, response } of responses) {
      expect(response.headers.get("x-locale")).toBe(locale);
      // oxlint-disable-next-line no-await-in-loop -- reading bodies in order keeps failures readable
      expect(await response.text()).toBe(`${locale}|${locale}|[${locale}] Hello ${id}`);
    }
  });

  it("hono i18nMiddleware gives every request its own locale, intl and t", async () => {
    const calls = new Map<string, number>();
    const i18n = defineI18n({
      config: { locales: [...LOCALES], defaultLocale: "en" },
      messages: catalogFor("en"),
      load: delayedLoader(3, calls),
    });
    const random = seeded(33);
    const middleware = i18nMiddleware(i18n);
    const results = await Promise.all(
      plans(333).map(async ({ locale, id }) => {
        const { context, vars } = honoContext(new Request(`http://x/r/${id}?lang=${locale}`));
        let inside: string | undefined;
        let text: unknown;
        await middleware(context, async () => {
          await randomYield(random);
          inside = getRequestLocale();
          await randomYield(random);
          text = formatT(vars.get("t"), String(id));
        });
        return { locale, id, inside, text, vars, res: context.res };
      }),
    );
    for (const { locale, id, inside, text, vars, res } of results) {
      expect(inside).toBe(locale);
      expect(vars.get("locale")).toBe(locale);
      expect(vars.get("intl")).toBe(i18n.forLocale(locale));
      expect(text).toBe(`[${locale}] Hello ${id}`);
      expect(res.headers.get("Content-Language")).toBe(locale);
    }
    // Concurrent first requests for a locale share one load.
    for (const locale of LOCALES.filter((name) => name !== "en")) {
      expect(calls.get(locale)).toBe(1);
    }
  });

  it("next createNextIntl (server) resolves getTranslations per request scope", async () => {
    const calls = new Map<string, number>();
    const { getTranslations, getLocale } = ServerNext.createNextIntl({
      defaultLocale: "en",
      locales: {
        en: catalogFor("en"),
        de: undefined,
        fr: undefined,
        th: undefined,
        ja: undefined,
      },
      load: delayedLoader(4, calls),
    });
    const random = seeded(44);
    const results = await Promise.all(
      plans(444).map(({ locale, id }) =>
        runWithLocale(locale, async () => {
          await randomYield(random);
          const t = await getTranslations();
          await randomYield(random);
          const nav = await getTranslations("nav");
          return {
            locale,
            text: t("greet", { name: String(id) }),
            home: nav("home"),
            resolved: await getLocale(),
            id,
          };
        }),
      ),
    );
    for (const { locale, text, home, resolved, id } of results) {
      expect(resolved).toBe(locale);
      expect(text).toBe(`[${locale}] Hello ${id}`);
      expect(home).toBe(`[${locale}] Home`);
    }
    for (const locale of LOCALES.filter((name) => name !== "en")) {
      expect(calls.get(locale)).toBe(1);
    }
  });

  it("tanstack-start localeMiddleware scopes loaders and server functions per request", async () => {
    const calls = new Map<string, number>();
    const i18n = defineI18n({
      config: { locales: [...LOCALES], defaultLocale: "en" },
      messages: catalogFor("en"),
      load: delayedLoader(5, calls),
    });
    const random = seeded(55);
    const { server } = localeMiddleware(i18n).options;
    const results = await Promise.all(
      plans(555).map(async ({ locale, id }) => {
        const result = await server({
          request: new Request(`http://x/${locale}/page/${id}`),
          next: async () => {
            await randomYield(random);
            const current = getRequestLocale(LOCALES);
            await randomYield(random);
            const text =
              current === undefined ? "" : i18n.forLocale(current).t("greet", { name: String(id) });
            return { response: new Response(text), current };
          },
        });
        return { locale, id, result };
      }),
    );
    for (const { locale, id, result } of results) {
      expect(result.current).toBe(locale);
      // oxlint-disable-next-line no-await-in-loop -- reading bodies in order keeps failures readable
      expect(await result.response.text()).toBe(`[${locale}] Hello ${id}`);
      // The path names the locale: the response does not vary on request headers.
      expect(result.response.headers.get("Vary")).toBeNull();
    }
  });
});

/** A promise plus its resolve/reject, to finish loads in a chosen order. */
const deferred = <TValue>() => Promise.withResolvers<TValue>();

/** createIntl over lazy de/fr/th whose loads finish when the test says so. */
function controlledIntl() {
  const pending = new Map<string, ReturnType<typeof deferred<Record<string, unknown>>>[]>();
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: catalogFor("en"), de: undefined, fr: undefined, th: undefined },
    load: (locale) => {
      const gate = deferred<Record<string, unknown>>();
      pending.set(locale, [...(pending.get(locale) ?? []), gate]);
      return gate.promise;
    },
  });
  const finish = (locale: string): void => {
    for (const gate of pending.get(locale) ?? []) gate.resolve(catalogFor(locale));
  };
  return { intl, pending, finish };
}

describe("lazy loading races", () => {
  it("setLocale: the last call wins even when an earlier load finishes later", async () => {
    const { intl, finish } = controlledIntl();
    const slow = intl.setLocale("de");
    const fast = intl.setLocale("fr");
    finish("fr");
    await fast;
    expect(intl.getLocale()).toBe("fr");
    finish("de");
    await slow;
    // The late de catalog is cached for later, but never activated.
    expect(intl.getLocale()).toBe("fr");
    expect(intl.t("greet", { name: "A" })).toBe("[fr] Hello A");
  });

  it("setLocale: a synchronous switch to a bundled locale beats a pending load", async () => {
    const { intl, finish } = controlledIntl();
    const pending = intl.setLocale("th");
    await intl.setLocale("en");
    finish("th");
    await pending;
    expect(intl.getLocale()).toBe("en");
    expect(intl.t("greet", { name: "A" })).toBe("[en] Hello A");
  });

  it("setLocale: random call sequences with random load order always end on the last call", async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const random = seeded(seed);
      const intl = createIntl({
        defaultLocale: "en",
        locales: { en: catalogFor("en"), de: undefined, fr: undefined, th: undefined },
        load: async (locale) => {
          await randomYield(random);
          await randomYield(random);
          return catalogFor(locale);
        },
      });
      const sequence = Array.from({ length: 6 }, () =>
        pick(random, ["en", "de", "fr", "th"] as const),
      );
      // oxlint-disable-next-line no-await-in-loop -- each seed is an independent scenario
      await Promise.all(sequence.map((locale) => intl.setLocale(locale)));
      const last = sequence.at(-1) ?? "en";
      expect(intl.getLocale(), `seed ${seed}: ${sequence.join(",")}`).toBe(last);
      expect(intl.t("greet", { name: "x" })).toBe(`[${last}] Hello x`);
    }
  });

  it("concurrent preload and forLocale of one locale share one load and one view", async () => {
    const calls = new Map<string, number>();
    const i18n = defineI18n({
      config: { locales: ["en", "de"], defaultLocale: "en" },
      messages: catalogFor("en"),
      load: delayedLoader(6, calls),
    });
    const views = await Promise.all(Array.from({ length: 200 }, () => i18n.preload("de")));
    expect(calls.get("de")).toBe(1);
    expect(new Set(views).size).toBe(1);
    expect(views[0]).toBe(i18n.forLocale("de"));
    expect(i18n.forLocale("de").t("greet", { name: "B" })).toBe("[de] Hello B");
  });

  it("a load failure rejects every concurrent caller once, and a retry loads again", async () => {
    let attempts = 0;
    const i18n = defineI18n({
      config: { locales: ["en", "de"], defaultLocale: "en" },
      messages: catalogFor("en"),
      load: async (locale) => {
        attempts++;
        await Promise.resolve();
        if (attempts === 1) throw new Error(`offline ${locale}`);
        return catalogFor(locale);
      },
    });
    const outcomes = await Promise.allSettled(
      Array.from({ length: 100 }, () => i18n.preload("de")),
    );
    expect(attempts).toBe(1);
    expect(outcomes.every((outcome) => outcome.status === "rejected")).toBe(true);
    expect(i18n.intl.getLocale()).toBe("en");
    const retried = await Promise.all(Array.from({ length: 50 }, () => i18n.preload("de")));
    expect(attempts).toBe(2);
    expect(retried[0]?.t("greet", { name: "C" })).toBe("[de] Hello C");
  });

  it("a failed setLocale keeps the previous locale and catalog", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: catalogFor("en"), de: undefined },
      load: () => Promise.reject(new Error("offline")),
    });
    const outcomes = await Promise.allSettled([intl.setLocale("de"), intl.setLocale("de")]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect(intl.getLocale()).toBe("en");
    expect(intl.t("greet", { name: "D" })).toBe("[en] Hello D");
  });

  it("namespaces finishing in reverse order are both merged (no lost update)", async () => {
    const gates = new Map<string, ReturnType<typeof deferred<Record<string, unknown>>>>();
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { base: "b" } },
      load: (_locale, namespace) => {
        const gate = deferred<Record<string, unknown>>();
        gates.set(namespace ?? "", gate);
        return gate.promise;
      },
    });
    const first = intl.loadNamespace("alpha");
    const second = intl.loadNamespace("beta");
    gates.get("beta")?.resolve({ title: "B" });
    gates.get("alpha")?.resolve({ title: "A" });
    await Promise.all([first, second]);
    expect(intl.has("alpha.title")).toBe(true);
    expect(intl.has("beta.title")).toBe(true);
    expect(intl.has("base")).toBe(true);
  });

  it("a pinned view keeps rendering its locale while the instance switches and loads mid-render", async () => {
    const random = seeded(7);
    const i18n = defineI18n({
      config: { locales: ["en", "de", "fr"], defaultLocale: "en" },
      messages: catalogFor("en"),
      load: async (locale, namespace) => {
        await randomYield(random);
        return namespace === undefined ? catalogFor(locale) : { extra: `[${locale}] ${namespace}` };
      },
    });
    const pinned = await i18n.preload("de");
    const renders = Array.from({ length: 300 }, async (_, index) => {
      await randomYield(random);
      // Switch the shared instance and merge namespaces into the shared catalogs mid-render.
      if (index % 3 === 0) void i18n.intl.setLocale(pick(random, ["en", "de", "fr"] as const));
      if (index % 5 === 0) void i18n.intl.loadNamespace(`ns${index}`, "de");
      await randomYield(random);
      return formatT(pinned.t, "Z");
    });
    expect(new Set(await Promise.all(renders))).toEqual(new Set(["[de] Hello Z"]));
  });

  it("a locale switch inside a rich-text renderer does not mix locales into the current message", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: { rich: "[en] <b>bold</b> tail", inner: "[en] inner" },
        de: { rich: "[de] <b>fett</b> ende", inner: "[de] innen" },
      },
    });
    const out = intl.t("rich", {
      b: (children: unknown) => {
        void intl.setLocale("de");
        return `(${String(children)})`;
      },
    });
    expect(out).toBe("[en] (bold) tail");
    expect(intl.t("inner")).toBe("[de] innen");
  });
});

describe("error clients used from many async contexts", () => {
  it("error clients in different locales share caches without crossing messages", async () => {
    const random = seeded(10);
    const thIntl = createErrorsIntl();
    await thIntl.setLocale("th");
    const clients = {
      en: createErrorClient(apiErrors, { intl: createErrorsIntl() }),
      th: createErrorClient(apiErrors, { intl: thIntl }),
    };
    const expected = {
      en: clients.en.message(
        clients.en.from({ code: "credits.plan", status: 403, params: { plan: "free" } }),
      ),
      th: clients.th.message(
        clients.th.from({ code: "credits.plan", status: 403, params: { plan: "free" } }),
      ),
    };
    expect(expected.en).not.toBe(expected.th);
    const messages = await Promise.all(
      Array.from({ length: 1000 }, async () => {
        const locale = pick(random, ["en", "th"] as const);
        await randomYield(random);
        const client = clients[locale];
        const problem = client.from({
          code: "credits.plan",
          status: 403,
          params: { plan: "free" },
        });
        await randomYield(random);
        return { locale, message: client.message(problem) };
      }),
    );
    for (const { locale, message } of messages) expect(message).toBe(expected[locale]);
  });
});

describe("cancellation", () => {
  it("createLocaleMiddleware propagates a rejected handler and leaks no scope", async () => {
    const withLocale = createLocaleMiddleware({ locales: ["en", "de"], defaultLocale: "en" });
    const controller = new AbortController();
    const request = new Request("http://x/", {
      headers: { "accept-language": "de" },
      signal: controller.signal,
    });
    const run = withLocale(request, async (req) => {
      controller.abort();
      await Promise.resolve();
      req.signal.throwIfAborted();
      return new Response("unreachable");
    });
    await expect(run).rejects.toThrow("aborted");
    expect(getRequestLocale()).toBeUndefined();
  });

  it("hono i18nMiddleware still sets response headers when the handler is aborted", async () => {
    const i18n = defineI18n({
      config: { locales: ["en", "de"] },
      messages: catalogFor("en"),
      load: { de: () => Promise.resolve(catalogFor("de")) },
    });
    const { context } = honoContext(new Request("http://x/?lang=de"));
    const run = i18nMiddleware(i18n)(context, async () => {
      await Promise.resolve();
      throw new DOMException("aborted", "AbortError");
    });
    await expect(run).rejects.toThrow("aborted");
    expect(context.res.headers.get("Content-Language")).toBe("de");
    expect(getRequestLocale()).toBeUndefined();
  });

  it("tanstack-start localeMiddleware propagates an aborted next() and leaks no scope", async () => {
    const i18n = defineI18n({
      config: { locales: ["en", "de"] },
      messages: catalogFor("en"),
      load: { de: () => Promise.resolve(catalogFor("de")) },
    });
    const run = localeMiddleware(i18n).options.server({
      request: new Request("http://x/de/"),
      next: () => Promise.reject(new DOMException("aborted", "AbortError")),
    });
    await expect(run).rejects.toThrow("aborted");
    expect(getRequestLocale()).toBeUndefined();
  });
});
