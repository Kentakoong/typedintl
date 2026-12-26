import React, { Suspense, createElement } from "react";
import { renderToReadableStream, renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  createIntl,
  defineMessages,
  msg,
  type MessageDescriptor,
  type Namespace,
} from "../../src/core/index.js";
import {
  createNamespaceSet,
  hydrateNamespaces,
  type NamespaceRuntimeOptions,
  namespaces,
} from "../../src/namespace/index.js";
import {
  createReactIntl,
  defineI18n,
  IntlProvider,
  T,
  useLocale,
  useNow,
  useOnLocaleChange,
  useTranslations,
} from "../../src/providers/react/index.js";
import { asRootContainer, installMockDom, MockElement, MockText } from "../helpers/mock-dom.js";
import { namespaceModules } from "../helpers/namespaces.js";

const en = {
  greeting: "Hello {name}",
  rich: "Read <b>{topic}</b> at <link>docs</link>",
  auth: {
    title: "Sign in",
    note: "Use <em>SSO</em>",
  },
  toast: {
    saved: "Saved {count} items",
  },
  status: {
    idle: "Idle",
    busy: "Working <b>now</b>",
  },
} as const;

const fr = {
  greeting: "Bonjour {name}",
  rich: "Lisez <b>{topic}</b> sur <link>docs</link>",
  auth: {
    title: "Connexion",
    note: "Utilisez <em>SSO</em>",
  },
  toast: {
    saved: "{count} éléments enregistrés",
  },
  status: {
    idle: "Inactif",
    busy: "En cours <b>maintenant</b>",
  },
} as const;

function emptyEnCatalog(): typeof en {
  const empty: Record<string, unknown> = {};
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Empty initial catalog for async loadNamespace() Suspense test
  return empty as typeof en;
}

function renderStrong(c: string) {
  return createElement("strong", null, c);
}

function renderDocsLink(c: string) {
  return createElement("a", { href: "/docs" }, c);
}

function renderEm(c: string) {
  return createElement("em", null, c);
}

function renderBold(c: string) {
  return createElement("b", null, c);
}

function renderSpan(c: string) {
  return createElement("span", null, c);
}

function OrphanSafeView() {
  const [locale] = useLocale();
  return createElement("span", null, locale);
}

function OrphanHookConsumer() {
  useTranslations();
  return null;
}

function TranslationView() {
  const t = useTranslations<typeof en>();
  const tAuth = useTranslations<typeof en, "simple", "auth">("auth");
  const [locale] = useLocale();
  return createElement(
    "section",
    null,
    createElement("p", { id: "g" }, t("greeting", { name: "Ada" })),
    createElement(
      "p",
      { id: "sel" },
      t(($) => $.greeting, { name: "Grace" }),
    ),
    createElement(
      "p",
      { id: "rich" },
      t("rich", {
        topic: "i18n",
        b: renderStrong,
        link: renderDocsLink,
      }),
    ),
    createElement("p", { id: "auth" }, `${locale}:${tAuth("title")}`),
    createElement("p", { id: "auth-rich" }, tAuth("note", { em: renderEm })),
    createElement("p", { id: "match" }, t.match("status", "busy", { b: renderBold })),
  );
}

function LocaleHeader({
  onSetterReady,
}: {
  readonly onSetterReady: (fn: (loc: "en" | "fr") => Promise<void>) => void;
}) {
  const [locale, setLocale] = useLocale<"en" | "fr">();
  onSetterReady(setLocale);
  const t = useTranslations<typeof en>();
  return createElement("h1", null, `${locale}:${t("greeting", { name: "Ada" })}`);
}

function LocaleToastArea({ toastMsg }: { readonly toastMsg: MessageDescriptor<string, unknown> }) {
  return createElement(
    "aside",
    null,
    createElement(T, { msg: toastMsg }),
    "|",
    createElement(T<typeof en, "rich">, {
      id: "rich",
      params: {
        topic: "React",
        b: renderStrong,
        link: renderSpan,
      },
    }),
  );
}

function LocaleMonitor({
  changes,
  seenDates,
}: {
  readonly changes: string[];
  readonly seenDates: number[];
}) {
  const t = useTranslations<typeof en>();
  const now = useNow({ updateInterval: 1000 });
  seenDates.push(now.getTime());
  useOnLocaleChange((l) => {
    changes.push(l);
  });
  return createElement("div", null, `${t("auth.title")}:${now.getTime()}`);
}

function AsyncAuthConsumer({ pending }: { readonly pending: Promise<unknown> }) {
  const t = useTranslations<typeof en, "simple", "auth">("auth", pending);
  return createElement("span", null, t("title"));
}

function AsyncDirectConsumer({ nsPromise }: { readonly nsPromise: Promise<"auth"> }) {
  const t = useTranslations<typeof en>(nsPromise);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Runtime scoped key after Suspense promise resolves to "auth"
  return createElement("span", null, t("title" as never));
}

function SsrPageView() {
  const t = useTranslations<typeof en>();
  const [locale] = useLocale();
  const now = useNow();
  return createElement(
    "main",
    null,
    `${locale}|${t("greeting", { name: "Luc" })}|${now.toISOString()}`,
    createElement(T, { msg: msg("auth.title") }),
  );
}

describe("@typedintl/core/providers/react", () => {
  let dom: ReturnType<typeof installMockDom>;
  let errorSpy: MockInstance;
  let warnSpy: MockInstance;

  beforeEach(() => {
    dom = installMockDom();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
    dom.cleanup();
    vi.useRealTimers();
  });

  it("renders translations, selector API, scoped namespaces, and rich text via Fragment with zero key warnings", async () => {
    const { createRoot } = await import("react-dom/client");
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });

    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(createElement(IntlProvider, { intl }, createElement(TranslationView)));
    });

    expect(dom.container.toHTML()).toContain('<p id="g">Hello Ada</p>');
    expect(dom.container.toHTML()).toContain('<p id="sel">Hello Grace</p>');
    expect(dom.container.toHTML()).toContain(
      '<p id="rich">Read <strong>i18n</strong> at <a href="/docs">docs</a></p>',
    );
    expect(dom.container.toHTML()).toContain('<p id="auth">en:Sign in</p>');
    expect(dom.container.toHTML()).toContain('<p id="auth-rich">Use <em>SSO</em></p>');
    expect(dom.container.toHTML()).toContain('<p id="match">Working <b>now</b></p>');
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();

    React.act(() => {
      root.unmount();
    });
  });

  it("re-renders tear-free on live locale switching via useSyncExternalStore and <T />", async () => {
    const { createRoot } = await import("react-dom/client");
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const toastMsg = msg<typeof en>(($) => $.toast.saved, { count: "3" });

    let triggerSwitch: ((loc: "en" | "fr") => Promise<void>) | undefined;
    const setTriggerSwitch = (fn: (loc: "en" | "fr") => Promise<void>): void => {
      triggerSwitch = fn;
    };

    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(
        createElement(
          IntlProvider,
          { intl },
          createElement(LocaleHeader, { onSetterReady: setTriggerSwitch }),
          createElement(LocaleToastArea, { toastMsg }),
        ),
      );
    });

    expect(dom.container.textContent).toBe("en:Hello AdaSaved 3 items|Read React at docs");

    await React.act(async () => {
      await triggerSwitch?.("fr");
    });

    expect(dom.container.textContent).toBe(
      "fr:Bonjour Ada3 éléments enregistrés|Lisez React sur docs",
    );
    expect(errorSpy).not.toHaveBeenCalled();

    React.act(() => {
      root.unmount();
    });
  });

  it("hydrates a controlled locale without a mismatch or a flash of the instance's locale", async () => {
    const { hydrateRoot } = await import("react-dom/client");
    const seen: string[] = [];
    function Probe(): React.ReactNode {
      const t = useTranslations<typeof en>();
      const text = `${useLocale()[0]}:${t("auth.title")}`;
      seen.push(text);
      return createElement("p", null, text);
    }
    const serverIntl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const tree = (intl: typeof serverIntl) =>
      createElement(IntlProvider, { intl, locale: "fr" }, createElement(Probe));
    expect(renderToString(tree(serverIntl))).toBe("<p>fr:Connexion</p>");
    expect(serverIntl.getLocale()).toBe("en");

    const p = new MockElement("p");
    p.append(new MockText("fr:Connexion"));
    dom.container.append(p);
    seen.length = 0;
    const clientIntl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const recoverable: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    React.act(() => {
      root = hydrateRoot(asRootContainer(dom.container), tree(clientIntl), {
        onRecoverableError: (error) => {
          recoverable.push(error);
        },
      });
    });

    expect(clientIntl.getLocale()).toBe("fr");
    expect(dom.container.toHTML()).toContain("<p>fr:Connexion</p>");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((text) => text === "fr:Connexion")).toBe(true);
    expect(recoverable).toEqual([]);
    expect(errorSpy).not.toHaveBeenCalled();
    React.act(() => {
      root?.unmount();
    });
  });

  it("supports <IntlProvider locale={...}> controlled updates, useOnLocaleChange, and useNow", async () => {
    const { createRoot } = await import("react-dom/client");
    vi.useFakeTimers();
    const fixed = new Date("2026-05-01T12:00:00.000Z");
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const changes: string[] = [];
    const seenDates: number[] = [];

    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(
        createElement(
          IntlProvider,
          { intl, now: fixed },
          createElement(LocaleMonitor, { changes, seenDates }),
        ),
      );
    });

    expect(changes).toEqual([]);
    expect(seenDates[0]).toBe(fixed.getTime());
    expect(dom.container.textContent).toBe(`Sign in:${fixed.getTime()}`);

    React.act(() => {
      root.render(
        createElement(
          IntlProvider,
          { intl, locale: "fr", now: fixed },
          createElement(LocaleMonitor, { changes, seenDates }),
        ),
      );
    });

    expect(changes).toEqual(["fr"]);
    expect(dom.container.textContent).toContain("Connexion:");

    React.act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(seenDates.length).toBeGreaterThanOrEqual(3);

    React.act(() => {
      root.unmount();
    });

    await intl.setLocale("en");
    expect(changes).toEqual(["fr"]);
  });

  it("supports Suspense when an async namespace promise is passed to useTranslations", async () => {
    const { createRoot } = await import("react-dom/client");
    let resolveNs!: (v: Record<string, unknown>) => void;
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: emptyEnCatalog() },
      load: () =>
        new Promise((r) => {
          resolveNs = r;
        }),
    });

    const pending = intl.loadNamespace("auth");

    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          IntlProvider,
          { intl },
          createElement(
            Suspense,
            { fallback: createElement("span", null, "Loading...") },
            createElement(AsyncAuthConsumer, { pending }),
          ),
        ),
      );
      await Promise.resolve();
    });

    expect(dom.container.textContent).toBe("Loading...");

    await React.act(async () => {
      resolveNs({ title: "Loaded Sign In", note: "OK" });
      await pending;
    });

    expect(dom.container.textContent).toBe("Loaded Sign In");
    expect(errorSpy).not.toHaveBeenCalled();

    React.act(() => {
      root.unmount();
    });
  });

  it("supports Suspense when a promise resolving to a namespace string is passed directly", async () => {
    const { createRoot } = await import("react-dom/client");
    let resolveNs!: (ns: "auth") => void;
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const nsPromise = new Promise<"auth">((r) => {
      resolveNs = r;
    });

    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          IntlProvider,
          { intl },
          createElement(
            Suspense,
            { fallback: createElement("span", null, "Pending...") },
            createElement(AsyncDirectConsumer, { nsPromise }),
          ),
        ),
      );
      await Promise.resolve();
    });

    expect(dom.container.textContent).toBe("Pending...");

    await React.act(async () => {
      resolveNs("auth");
      await nsPromise;
    });

    expect(dom.container.textContent).toBe("Sign in");
    expect(errorSpy).not.toHaveBeenCalled();

    React.act(() => {
      root.unmount();
    });
  });

  it("supports SSR renderToString and renderToReadableStream without getServerSnapshot errors", async () => {
    const intl = createIntl({ defaultLocale: "fr", locales: { en, fr } });
    const fixedNow = new Date("2026-01-01T00:00:00.000Z");

    const html = renderToString(
      createElement(IntlProvider, { intl, now: fixedNow }, createElement(SsrPageView)),
    );
    expect(html).toContain("fr|Bonjour Luc|2026-01-01T00:00:00.000Z");
    expect(html).toContain("Connexion");

    const stream = await renderToReadableStream(
      createElement(IntlProvider, { intl, now: fixedNow }, createElement(SsrPageView)),
    );
    await stream.allReady;
    const streamedHtml = await new Response(stream).text();
    expect(streamedHtml).toContain("fr|Bonjour Luc|2026-01-01T00:00:00.000Z");
  });

  it("binds hooks and components to an intl instance via createReactIntl", () => {
    const intl = createIntl({ defaultLocale: "fr", locales: { en, fr } });
    const bound = createReactIntl(intl);
    function BoundView() {
      const t = bound.useTranslations();
      const tAuth = bound.useTranslations("auth");
      const [locale] = bound.useLocale();
      return createElement(
        "main",
        null,
        `${locale}|${t("greeting", { name: "Luc" })}|${tAuth("title")}`,
        createElement(bound.T<"greeting">, { id: "greeting", params: { name: "Ada" } }),
      );
    }
    const html = renderToString(createElement(bound.IntlProvider, null, createElement(BoundView)));
    expect(html).toContain("fr|Bonjour Luc|Connexion");
    expect(html).toContain("Bonjour Ada");
  });

  it("keeps t and useLocale identity stable across unrelated re-renders and changes them on setLocale", async () => {
    const { createRoot } = await import("react-dom/client");
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const seenT: unknown[] = [];
    const seenLocaleTuples: unknown[] = [];
    const seenSetters: unknown[] = [];
    function IdentityProbe({ tick }: { readonly tick: number }) {
      const t = useTranslations<typeof en>();
      const tAuth = useTranslations<typeof en, "simple", "auth">("auth");
      const localeTuple = useLocale();
      seenT.push(t, tAuth);
      seenLocaleTuples.push(localeTuple);
      seenSetters.push(localeTuple[1]);
      return createElement("p", null, `${tick}:${tAuth("title")}`);
    }

    const root = createRoot(asRootContainer(dom.container));
    const renderTick = (tick: number) => {
      React.act(() => {
        root.render(createElement(IntlProvider, { intl }, createElement(IdentityProbe, { tick })));
      });
    };
    renderTick(1);
    renderTick(2);
    expect(dom.container.textContent).toBe("2:Sign in");
    expect(seenT[2]).toBe(seenT[0]);
    expect(seenT[3]).toBe(seenT[1]);
    expect(seenLocaleTuples[1]).toBe(seenLocaleTuples[0]);
    expect(seenSetters[1]).toBe(seenSetters[0]);

    await React.act(async () => {
      await intl.setLocale("fr");
    });
    expect(dom.container.textContent).toBe("2:Connexion");
    const afterSwitch = seenT.length - 2;
    expect(seenT[afterSwitch]).not.toBe(seenT[0]);
    expect(seenT[afterSwitch + 1]).not.toBe(seenT[1]);
    expect(seenLocaleTuples.at(-1)).not.toBe(seenLocaleTuples[0]);
    expect(seenSetters.at(-1)).toBe(seenSetters[0]);

    React.act(() => {
      root.unmount();
    });
  });

  it("re-renders memoized consumers when a namespace finishes loading, without firing useOnLocaleChange", async () => {
    const { createRoot } = await import("react-dom/client");
    let resolveNamespace!: (value: Record<string, unknown>) => void;
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: emptyEnCatalog() },
      load: () =>
        new Promise((resolve) => {
          resolveNamespace = resolve;
        }),
    });
    const changes: string[] = [];
    const MemoTitle = React.memo(function MemoTitle({
      translate,
    }: {
      readonly translate: (key: "title") => unknown;
    }) {
      return createElement("span", null, String(translate("title")));
    });
    function NamespaceConsumer() {
      const tAuth = useTranslations<typeof en, "simple", "auth">("auth");
      useOnLocaleChange((locale) => {
        changes.push(locale);
      });
      return createElement(MemoTitle, { translate: tAuth });
    }

    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(createElement(IntlProvider, { intl }, createElement(NamespaceConsumer)));
    });
    expect(dom.container.textContent).not.toContain("Loaded");

    await React.act(async () => {
      const pending = intl.loadNamespace("auth");
      resolveNamespace({ title: "Loaded Sign In", note: "OK" });
      await pending;
    });
    expect(dom.container.textContent).toBe("Loaded Sign In");
    expect(changes).toEqual([]);

    React.act(() => {
      root.unmount();
    });
  });

  it("reports a failed controlled locale switch via console.error instead of an unhandled rejection", async () => {
    const { createRoot } = await import("react-dom/client");
    const failure = new Error("catalog down");
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en, fr: undefined },
      load: () => Promise.reject(failure),
    });
    const unhandled = vi.fn<(reason: unknown) => void>();
    process.on("unhandledRejection", unhandled);

    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(IntlProvider, { intl, locale: "fr" }, createElement(OrphanSafeView)),
      );
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });

    expect(errorSpy).toHaveBeenCalledWith("[typedintl] Failed to switch locale:", failure);
    expect(unhandled).not.toHaveBeenCalled();
    expect(intl.getLocale()).toBe("en");
    process.off("unhandledRejection", unhandled);

    React.act(() => {
      root.unmount();
    });
  });

  it("throws when hooks are called outside <IntlProvider>", () => {
    expect(() => renderToString(createElement(OrphanHookConsumer))).toThrow(
      "[typedintl] Missing <IntlProvider>",
    );
  });
});

/** Registers in `triggers` a function that re-renders the calling component. */
function useRerenderTrigger(triggers: (() => void)[]): void {
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    triggers.push(() => {
      setTick((tick) => tick + 1);
    });
  }, [triggers]);
}

describe("stable identities across renders", () => {
  let dom: ReturnType<typeof installMockDom>;
  beforeEach(() => {
    dom = installMockDom();
  });
  afterEach(() => {
    dom.cleanup();
  });

  it("t.scope() keeps its identity until t changes", async () => {
    const { createRoot } = await import("react-dom/client");
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const scopes: unknown[] = [];
    const rerenders: (() => void)[] = [];
    function Probe(): React.ReactNode {
      useRerenderTrigger(rerenders);
      const t = useTranslations<typeof en>();
      const auth = t.scope("auth");
      expect(t.scope("auth")).toBe(auth);
      scopes.push(auth);
      return createElement("p", null, auth("title"));
    }
    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(createElement(IntlProvider, { intl }, createElement(Probe)));
    });
    React.act(() => {
      rerenders[0]?.();
    });
    expect(scopes).toHaveLength(2);
    expect(scopes[1]).toBe(scopes[0]);
    await React.act(async () => {
      await intl.setLocale("fr");
    });
    expect(scopes.at(-1)).not.toBe(scopes[0]);
    expect(dom.container.textContent).toBe("Connexion");
    React.act(() => {
      root.unmount();
    });
  });

  it("consumers of one translator share one t, until the snapshot changes", async () => {
    const { createRoot } = await import("react-dom/client");
    const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const other = createIntl({ defaultLocale: "en", locales: { en, fr } });
    const seen: { root: unknown[]; auth: unknown[]; other: unknown[] } = {
      root: [],
      auth: [],
      other: [],
    };
    function Probe({ into }: { readonly into: "root" | "other" }): React.ReactNode {
      const t = useTranslations<typeof en>();
      const auth = useTranslations<typeof en, "simple", "auth">("auth");
      seen[into].push(t);
      seen.auth.push(auth);
      return createElement("p", null, auth("title"));
    }
    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(
        createElement(
          React.Fragment,
          null,
          createElement(IntlProvider, { intl }, createElement(Probe, { into: "root" })),
          createElement(IntlProvider, { intl }, createElement(Probe, { into: "root" })),
          createElement(IntlProvider, { intl: other }, createElement(Probe, { into: "other" })),
        ),
      );
    });
    // Two consumers (even under two providers) of one instance get the same wrappers.
    expect(seen.root).toHaveLength(2);
    expect(seen.root[1]).toBe(seen.root[0]);
    expect(seen.auth[1]).toBe(seen.auth[0]);
    expect(seen.auth[0]).not.toBe(seen.root[0]);
    // Another instance has its own.
    expect(seen.other[0]).not.toBe(seen.root[0]);
    expect(seen.auth[2]).not.toBe(seen.auth[0]);

    await React.act(async () => {
      await intl.setLocale("fr");
    });
    const [first, second] = seen.root.slice(-2);
    expect(first).not.toBe(seen.root[0]);
    expect(second).toBe(first);
    expect(dom.container.textContent).toBe("ConnexionConnexionSign in");
    React.act(() => {
      root.unmount();
    });
  });

  it("useNow() returns one Date for a numeric provider now", async () => {
    const { createRoot } = await import("react-dom/client");
    const intl = createIntl({ defaultLocale: "en", locales: { en } });
    const seen: Date[] = [];
    const rerenders: (() => void)[] = [];
    function Clock(): React.ReactNode {
      useRerenderTrigger(rerenders);
      const now = useNow();
      seen.push(now);
      return createElement("p", null, now.toISOString());
    }
    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(createElement(IntlProvider, { intl, now: 0 }, createElement(Clock)));
    });
    React.act(() => {
      rerenders[0]?.();
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    expect(dom.container.textContent).toBe("1970-01-01T00:00:00.000Z");
    React.act(() => {
      root.unmount();
    });
  });
});

/** An app with `home` and `about`; `fail` rejects the imports whose path holds it. */
function namespaceApp(fail?: string, options?: NamespaceRuntimeOptions) {
  const modules = namespaceModules();
  const home = modules.namespace("home", {
    en: { title: "Home", card: { label: "Card {n}" } },
    th: { title: "หน้าแรก", card: { label: "การ์ด {n}" } },
  });
  const about = modules.namespace("about", { en: { title: "About" }, th: { title: "เกี่ยวกับ" } });
  if (fail !== undefined) {
    modules.intercept((path) =>
      path.includes(fail) ? Promise.reject(new Error(`offline: ${path}`)) : undefined,
    );
  }
  const i18n = defineI18n({ locales: ["en", "th"], load: namespaces(options) });
  const pages: Readonly<Record<"home" | "about", Namespace<{ readonly title: string }>>> = {
    home,
    about,
  };
  function Title({ ns }: { readonly ns: keyof typeof pages }): React.ReactNode {
    const t = i18n.useTranslations(pages[ns]);
    return createElement("p", null, t("title"));
  }
  return { ...modules, about, home, i18n, Title };
}

describe("namespaces in React", () => {
  class Boundary extends React.Component<
    { readonly children?: React.ReactNode },
    { readonly error: string | undefined }
  > {
    override state: { readonly error: string | undefined } = { error: undefined };
    static getDerivedStateFromError(error: unknown): { readonly error: string } {
      return { error: error instanceof Error ? error.message : "error" };
    }
    override render(): React.ReactNode {
      return this.state.error ?? this.props.children;
    }
  }

  let dom: ReturnType<typeof installMockDom>;
  let errorSpy: MockInstance;
  let warnSpy: MockInstance;
  beforeEach(() => {
    dom = installMockDom();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
    dom.cleanup();
  });

  it("a server render loads a namespace nothing preloaded instead of rendering its keys", async () => {
    const { calls, i18n, id, Title } = namespaceApp();
    const stream = await renderToReadableStream(
      createElement(i18n.IntlProvider, { locale: "th" }, createElement(Title, { ns: "home" })),
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("<p>หน้าแรก</p>");
    expect(html).not.toContain("title");
    // The mock DOM defines `window`, so this instance loads fallbacks on demand: `th` holds every
    // key, and `en` never loads.
    expect(calls).toEqual(["home/th"]);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining(`Namespace "${id("home")}" (th)`));
  });

  it("records what each request renders on its own set, never another request's", async () => {
    const { i18n, id, Title } = namespaceApp();
    const tree = (request: ReturnType<typeof createNamespaceSet>, ns: "home" | "about") =>
      createElement(
        i18n.IntlProvider,
        { locale: "th", namespaceSet: request },
        createElement(Title, { ns }),
      );
    const home = createNamespaceSet(i18n);
    const about = createNamespaceSet(i18n);
    // Two requests in flight at once, each loading its namespace during render.
    const streams = await Promise.all([
      renderToReadableStream(tree(home, "home")),
      renderToReadableStream(tree(about, "about")),
    ]);
    await Promise.all(streams.map((stream) => stream.allReady));
    expect(home.dehydrate()).toEqual({ th: [id("home")] });
    expect(about.dehydrate()).toEqual({ th: [id("about")] });
    // Later requests render with what loaded before: each sends what it rendered, at a flat size.
    const sizes = new Set<number>();
    for (let index = 0; index < 200; index += 1) {
      const request = createNamespaceSet(i18n);
      expect(renderToString(tree(request, "home"))).toBe("<p>หน้าแรก</p>");
      expect(request.dehydrate()).toEqual({ th: [id("home")] });
      sizes.add(JSON.stringify(request.dehydrate()).length);
    }
    expect(sizes.size).toBe(1);
    expect(createNamespaceSet(i18n).dehydrate()).toEqual({});
  });

  it("hydrates the namespaces the server preloaded without a mismatch or another load", async () => {
    const { hydrateRoot } = await import("react-dom/client");
    const server = namespaceApp();
    const request = createNamespaceSet(server.i18n);
    await request.preload("th", [server.home]);
    const tree = (i18n: typeof server.i18n) =>
      createElement(
        i18n.IntlProvider,
        { locale: "th" },
        createElement(server.Title, { ns: "home" }),
      );
    expect(renderToString(tree(server.i18n))).toBe("<p>หน้าแรก</p>");
    const state: unknown = JSON.parse(JSON.stringify(request.dehydrate()));

    // The browser build: the same namespaces (ids), another instance.
    server.calls.length = 0;
    const client = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    function ClientTitle(): React.ReactNode {
      return createElement("p", null, client.useTranslations(server.home)("title"));
    }
    await hydrateNamespaces(client, state);
    // A browser instance (the mock DOM defines `window`): `th` holds every key, so no `en` loads.
    expect(server.calls).toEqual(["home/th"]);
    const p = new MockElement("p");
    p.append(new MockText("หน้าแรก"));
    dom.container.append(p);
    const recoverable: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await React.act(async () => {
      root = hydrateRoot(
        asRootContainer(dom.container),
        createElement(client.IntlProvider, { locale: "th" }, createElement(ClientTitle)),
        {
          onRecoverableError: (error) => {
            recoverable.push(error);
          },
        },
      );
      await Promise.resolve();
    });
    expect(dom.container.toHTML()).toContain("<p>หน้าแรก</p>");
    expect(recoverable).toEqual([]);
    expect(server.calls).toEqual(["home/th"]);
    expect(errorSpy.mock.calls.flat().join("\n")).not.toMatch(/hydrat|match/iu);
    React.act(() => {
      root?.unmount();
    });
  });

  it("a locale switch loads the namespaces mounted components read, not every loaded one", async () => {
    const { createRoot } = await import("react-dom/client");
    const { about, calls, home, i18n, Title } = namespaceApp();
    await i18n.preload("en", { namespaces: [home, about] });
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(createElement(i18n.IntlProvider, null, createElement(Title, { ns: "home" })));
      await Promise.resolve();
    });
    calls.length = 0;
    await React.act(async () => {
      await i18n.intl.setLocale("th");
    });
    expect(dom.container.toHTML()).toContain("<p>หน้าแรก</p>");
    expect(calls).toEqual(["home/th"]);
    // Unmounted, a namespace no longer loads with a switch.
    React.act(() => {
      root.unmount();
    });
    calls.length = 0;
    await i18n.intl.setLocale("en");
    expect(calls).toEqual([]);
  });

  it("a new controlled locale (a link to another locale's URL) starts its words before the render", async () => {
    const { createRoot } = await import("react-dom/client");
    const { calls, home, i18n, Title } = namespaceApp();
    await i18n.preload("en", { namespaces: [home] });
    const root = createRoot(asRootContainer(dom.container));
    const page = (locale: "en" | "th") =>
      createElement(
        i18n.IntlProvider,
        { locale },
        createElement(
          Suspense,
          { fallback: createElement("i", null, "fallback") },
          createElement(Title, { ns: "home" }),
        ),
      );
    await React.act(async () => {
      root.render(page("en"));
      await Promise.resolve();
    });
    expect(dom.container.toHTML()).toContain("<p>Home</p>");
    await React.act(async () => {
      root.render(page("th"));
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(dom.container.toHTML()).toContain("<p>หน้าแรก</p>");
    expect(calls).toEqual(["home/en", "home/th"]);
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining("during render"));
    React.act(() => {
      root.unmount();
    });
  });

  it("localeSwitch: loaded switches with every loaded namespace", async () => {
    const { createRoot } = await import("react-dom/client");
    const { about, calls, home, i18n, Title } = namespaceApp(undefined, { localeSwitch: "loaded" });
    await i18n.preload("en", { namespaces: [home, about] });
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(createElement(i18n.IntlProvider, null, createElement(Title, { ns: "home" })));
      await Promise.resolve();
    });
    calls.length = 0;
    await React.act(async () => {
      await i18n.intl.setLocale("th");
    });
    expect(calls.toSorted()).toEqual(["about/th", "home/th"]);
    React.act(() => {
      root.unmount();
    });
  });

  it("a loaded namespace under a deferred value keeps rendering in act with fake timers", async () => {
    const { createRoot } = await import("react-dom/client");
    const { home, i18n } = namespaceApp();
    await i18n.preload("en", { namespaces: [home] });
    vi.useFakeTimers();
    function Count({ n }: { readonly n: number }): React.ReactNode {
      const t = i18n.useTranslations(home);
      const deferred = React.useDeferredValue(n);
      return createElement("p", null, `${t("title")} ${n}:${deferred}`);
    }
    const page = (n: number) => createElement(i18n.IntlProvider, null, createElement(Count, { n }));
    const root = createRoot(asRootContainer(dom.container));
    try {
      React.act(() => {
        root.render(page(0));
      });
      // The clock moves between steps, as a test's does: React's next render yields at once.
      for (let n = 1; n <= 5; n += 1) {
        vi.advanceTimersByTime(50);
        React.act(() => {
          root.render(page(n));
        });
      }
      expect(dom.container.textContent).toBe("Home 5:5");
    } finally {
      React.act(() => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });

  it("onRenderLoad can fail a render that loads a namespace nothing preloaded", async () => {
    const { createRoot } = await import("react-dom/client");
    const seen: string[] = [];
    const { calls, home, i18n, id, Title } = namespaceApp(undefined, {
      onRenderLoad: (locale, namespace) => {
        seen.push(`${locale}:${namespace}`);
        throw new Error(`Preload "${namespace}" ahead`);
      },
    });
    await i18n.preload("en", { namespaces: [home] });
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          i18n.IntlProvider,
          null,
          createElement(Title, { ns: "home" }),
          createElement(Boundary, null, createElement(Title, { ns: "about" })),
        ),
      );
      await Promise.resolve();
    });
    expect(dom.container.toHTML()).toContain("<p>Home</p>");
    expect(dom.container.textContent).toContain(`Preload "${id("about")}" ahead`);
    expect(seen).toContain(`en:${id("about")}`);
    expect(seen).not.toContain(`en:${id("home")}`);
    expect(calls).not.toContain("about/en");
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining("during render"));
    React.act(() => {
      root.unmount();
    });
  });

  it("suspends a browser render until the namespace loads", async () => {
    const { createRoot } = await import("react-dom/client");
    const { about, home, i18n, Title } = namespaceApp();
    await i18n.preload("en", { namespaces: [home] });
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          i18n.IntlProvider,
          null,
          createElement(Title, { ns: "home" }),
          createElement(
            Suspense,
            { fallback: createElement("span", null, "…") },
            createElement(Title, { ns: "about" }),
          ),
        ),
      );
      await Promise.resolve();
    });
    expect(dom.container.toHTML()).toContain("<p>Home</p>");
    await React.act(async () => {
      await i18n.intl.loadNamespace(about);
    });
    expect(dom.container.toHTML()).toContain("<p>About</p>");
    expect(dom.container.textContent).not.toContain("title");
    React.act(() => {
      root.unmount();
    });
  });

  it("renders a preloaded namespace on the first server render, without suspending", async () => {
    const { home, i18n, Title } = namespaceApp();
    await createNamespaceSet(i18n).preload("en", [home]);
    const html = renderToString(
      createElement(
        i18n.IntlProvider,
        { locale: "en" },
        createElement(
          Suspense,
          { fallback: createElement("i", null, "fallback") },
          createElement(Title, { ns: "home" }),
        ),
      ),
    );
    expect(html).toBe("<!--$--><p>Home</p><!--/$-->");
  });

  it("a locale switch keeps mounted consumers rendered instead of suspending them", async () => {
    const { createRoot } = await import("react-dom/client");
    const { about, calls, i18n, Title } = namespaceApp();
    await i18n.preload("en", { namespaces: [about] });
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          i18n.IntlProvider,
          null,
          createElement(
            Suspense,
            { fallback: createElement("i", null, "fallback") },
            createElement(Title, { ns: "about" }),
          ),
        ),
      );
      await Promise.resolve();
    });
    expect(dom.container.toHTML()).toContain("<p>About</p>");
    await React.act(async () => {
      await i18n.intl.setLocale("th");
    });
    expect(dom.container.toHTML()).toContain("<p>เกี่ยวกับ</p>");
    expect(dom.container.toHTML()).not.toContain("fallback");
    expect(calls).toContain("about/th");
    React.act(() => {
      root.unmount();
    });
  });

  it("a namespace that fails to load reaches the error boundary", async () => {
    const { createRoot } = await import("react-dom/client");
    const { i18n, Title } = namespaceApp("about/en");
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          i18n.IntlProvider,
          null,
          createElement(
            Boundary,
            null,
            createElement(
              Suspense,
              { fallback: createElement("span", null, "…") },
              createElement(Title, { ns: "about" }),
            ),
          ),
        ),
      );
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(dom.container.textContent).toBe("offline: about/en");
    React.act(() => {
      root.unmount();
    });
  });

  it("useTranslations(namespace, subtree) reads a part of the namespace", async () => {
    const { home, i18n } = namespaceApp();
    await i18n.preload("th", { namespaces: [home] });
    function Card(): React.ReactNode {
      const t = i18n.useTranslations(home, "card");
      return createElement("p", null, t("label", { n: "2" }));
    }
    expect(
      renderToString(createElement(i18n.IntlProvider, { locale: "th" }, createElement(Card))),
    ).toBe("<p>การ์ด 2</p>");
  });

  it("useTranslations(namespace).scope(namespace, subtree) reads below the subtree", async () => {
    const { home, i18n } = namespaceApp();
    await i18n.preload("th", { namespaces: [home] });
    function Card(): React.ReactNode {
      const t = i18n.useTranslations(home);
      return createElement("p", null, t.scope(home, "card")("label", { n: "2" }));
    }
    expect(
      renderToString(createElement(i18n.IntlProvider, { locale: "th" }, createElement(Card))),
    ).toBe("<p>การ์ด 2</p>");
  });

  it("a fully translated page in the browser fetches no default-locale words, scoped or not", async () => {
    const { createRoot } = await import("react-dom/client");
    const modules = namespaceModules();
    const address = modules.namespace("address", {
      en: { street: "Street", errors: { required: "Enter {field}" } },
      th: { street: "ถนน", errors: { required: "กรอก{field}" } },
    });
    // A browser instance (the mock DOM defines `window`): fallbacks load on demand only.
    const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
    await i18n.preload("th", { namespaces: [address] });
    function Fields(): React.ReactNode {
      const t = i18n.useTranslations(address);
      return createElement(
        "p",
        null,
        t.scope(address, "errors")("required", { field: t("street") }),
      );
    }
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(createElement(i18n.IntlProvider, { locale: "th" }, createElement(Fields)));
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(dom.container.toHTML()).toContain("<p>กรอกถนน</p>");
    expect(modules.calls).toEqual(["address/th"]);
    React.act(() => {
      root.unmount();
    });
  });

  it("a locale switch to words that loaded already renders them in the same render", async () => {
    const { createRoot } = await import("react-dom/client");
    const { calls, about, home, i18n, Title } = namespaceApp();
    await i18n.preload("en", { namespaces: [home, about] });
    await i18n.preload("th", { namespaces: [home, about] });
    const loaded = [...calls];
    const page = (locale: "en" | "th"): React.ReactNode =>
      createElement(
        i18n.IntlProvider,
        { locale },
        createElement(
          Suspense,
          { fallback: createElement("span", null, "…") },
          createElement(Title, { ns: "home" }),
          createElement(Title, { ns: "about" }),
        ),
      );
    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(page("en"));
    });
    expect(dom.container.toHTML()).toBe("<div><p>Home</p><p>About</p></div>");
    // No awaited `act`: nothing may wait, the words of both locales are here.
    React.act(() => {
      root.render(page("th"));
    });
    expect(dom.container.toHTML()).toBe("<div><p>หน้าแรก</p><p>เกี่ยวกับ</p></div>");
    React.act(() => {
      root.render(page("en"));
    });
    expect(dom.container.toHTML()).toBe("<div><p>Home</p><p>About</p></div>");
    expect(calls).toEqual(loaded);
    const logged = errorSpy.mock.calls.flat().map(String).join("\n");
    expect(logged).not.toMatch(/suspended|use\(\)|uncached promise/u);
    React.act(() => {
      root.unmount();
    });
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 8, 12])(
    "a switch rendered %i ticks into a preload of the new locale never renders the earlier locale's words",
    async (ticks) => {
      const { createRoot } = await import("react-dom/client");
      const { home, i18n, intercept } = namespaceApp();
      await i18n.preload("en", { namespaces: [home] });
      const gate = Promise.withResolvers<void>();
      intercept((path) =>
        path.endsWith("/th")
          ? gate.promise.then(() => ({ default: { title: "หน้าแรก", card: { label: "การ์ด {n}" } } }))
          : undefined,
      );
      const rendered: string[] = [];
      function Probe(): React.ReactNode {
        const title = i18n.useTranslations(home)("title");
        const [locale] = i18n.useLocale();
        rendered.push(`${locale}:${title}`);
        return createElement("p", null, title);
      }
      const page = (locale: "en" | "th"): React.ReactNode =>
        createElement(
          i18n.IntlProvider,
          { locale },
          createElement(Suspense, { fallback: "…" }, createElement(Probe)),
        );
      const root = createRoot(asRootContainer(dom.container));
      React.act(() => {
        root.render(page("en"));
      });
      // Not a render's load: `<IntlProvider locale="th">` renders somewhere along it.
      const preloading = i18n.preload("th", { namespaces: [home] });
      gate.resolve();
      for (let tick = 0; tick < ticks; tick++) {
        // oxlint-disable-next-line no-await-in-loop -- one microtask at a time
        await Promise.resolve();
      }
      await React.act(async () => {
        root.render(page("th"));
        await preloading;
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
      });
      expect(dom.container.toHTML()).toContain("<p>หน้าแรก</p>");
      expect(new Set(rendered)).toEqual(new Set(["en:Home", "th:หน้าแรก"]));
      React.act(() => {
        root.unmount();
      });
    },
  );

  it("useTranslations(namespace).scope(other) reads the other namespace's words", () => {
    const page = defineMessages({ title: "Page" });
    const common = defineMessages({ hello: "Hello" });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    function Page(): React.ReactNode {
      const t = i18n.useTranslations(page);
      return createElement("p", null, `${t("title")} ${t.scope(common)("hello")}`);
    }
    expect(
      renderToString(createElement(i18n.IntlProvider, { locale: "en" }, createElement(Page))),
    ).toBe("<p>Page Hello</p>");
  });

  it("a namespace from defineMessages (no plugin) renders its words without suspending", () => {
    const words: Namespace<{ readonly title: "Words" }> = defineMessages({ title: "Words" });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    function Words(): React.ReactNode {
      return createElement("p", null, i18n.useTranslations(words)("title"));
    }
    for (const locale of ["en", "th"] as const) {
      expect(
        renderToString(createElement(i18n.IntlProvider, { locale }, createElement(Words))),
      ).toBe("<p>Words</p>");
    }
    // Whole-catalog apps read one the same way.
    const plain = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi" } } });
    function Plain(): React.ReactNode {
      return createElement("p", null, useTranslations(words)("title"));
    }
    expect(renderToString(createElement(IntlProvider, { intl: plain }, createElement(Plain)))).toBe(
      "<p>Words</p>",
    );
    // Thai renders the English words: said once, in development.
    expect(warnSpy).toHaveBeenCalledOnce();
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain('has only its "en" words, so "th"');
  });

  it("loading one namespace does not re-render or rotate t for unrelated namespaces", async () => {
    const modules = namespaceModules();
    const header = modules.namespace("header", { en: { title: "Header" }, th: { title: "หัว" } });
    const courses = modules.namespace("courses", {
      en: { title: "Courses" },
      th: { title: "คอร์ส" },
    });
    const reviews = modules.namespace("reviews", {
      en: { title: "Reviews" },
      th: { title: "รีวิว" },
    });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"], defaultLocale: "en" });
    await i18n.preload("en", { namespaces: [header] });

    const seenT: unknown[] = [];
    let headerRenders = 0;
    let headerFallbackRenders = 0;
    function Header() {
      headerRenders++;
      const t = i18n.useTranslations(header);
      seenT.push(t);
      return createElement("h1", null, t("title"));
    }

    const { createRoot } = await import("react-dom/client");
    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(createElement(i18n.IntlProvider, { locale: "en" }, createElement(Header)));
    });
    expect(headerRenders).toBe(1);
    const initialT = seenT[0];

    // Unrelated namespace load in the same locale must not re-render Header or rotate `t`.
    await React.act(async () => {
      await i18n.preload("en", { namespaces: [courses] });
    });
    expect(headerRenders).toBe(1);
    expect(seenT.at(-1)).toBe(initialT);

    // Loading a namespace in a locale outside the active chain ("th" while on "en") must not re-render Header.
    await React.act(async () => {
      await i18n.preload("th", { namespaces: [header, reviews] });
    });
    expect(headerRenders).toBe(1);
    expect(seenT.at(-1)).toBe(initialT);

    // Locale switch must still re-render Header with new words and a new `t`.
    await React.act(async () => {
      await i18n.intl.setLocale("th");
    });
    expect(headerRenders).toBeGreaterThan(1);
    expect(seenT.at(-1)).not.toBe(initialT);
    expect(dom.container.toHTML()).toContain("<h1>หัว</h1>");

    // Fallback locale load ("en" is in "th"'s chain) must still re-render a consumer of that namespace.
    const onlyEn = modules.namespace("onlyEn", { en: { note: "Fallback note" } });
    function FallbackView() {
      headerFallbackRenders++;
      return createElement("p", null, i18n.useTranslations(onlyEn)("note"));
    }
    await React.act(async () => {
      root.render(
        createElement(
          i18n.IntlProvider,
          { locale: "th" },
          createElement(Suspense, { fallback: "…" }, createElement(FallbackView)),
        ),
      );
      await i18n.preload("en", { namespaces: [onlyEn] });
    });
    expect(headerFallbackRenders).toBeGreaterThan(0);
    expect(dom.container.toHTML()).toContain("<p>Fallback note</p>");

    React.act(() => {
      root.unmount();
    });
  });

  it("nested namespace loads notify parent and child subscribers only", async () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: {}, th: {} },
      load: (_locale, ns) => {
        if (ns === "a.b") return Promise.resolve({ leaf: "Leaf" });
        if (ns === "other") return Promise.resolve({ x: "X" });
        return Promise.resolve({});
      },
    });
    let parentRenders = 0;
    let otherRenders = 0;
    function Parent() {
      parentRenders++;
      const t = useTranslations("a");
      return createElement("span", null, String(t("b.leaf")));
    }
    function Other() {
      otherRenders++;
      const t = useTranslations("other");
      return createElement("span", null, String(t("x")));
    }
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(asRootContainer(dom.container));
    React.act(() => {
      root.render(
        createElement(IntlProvider, { intl }, createElement(Parent), createElement(Other)),
      );
    });
    expect(parentRenders).toBe(1);
    expect(otherRenders).toBe(1);

    await React.act(async () => {
      await intl.loadNamespace("a.b");
    });
    expect(parentRenders).toBe(2);
    expect(otherRenders).toBe(1);
    expect(dom.container.toHTML()).toContain("<span>Leaf</span>");

    React.act(() => {
      root.unmount();
    });
  });
});
