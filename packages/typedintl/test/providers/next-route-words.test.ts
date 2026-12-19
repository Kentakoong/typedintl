import React, { createElement, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineBundled, namespaces } from "../../src/namespace/index.js";
import { withRouteWords } from "../../src/providers/next/server.js";
import { NamespaceWords, type NamespaceWordsProps } from "../../src/providers/next/words.js";
import { defineI18n } from "../../src/providers/react/index.js";
import { runWithLocale } from "../../src/server/context.js";
import { parseICU } from "../../src/syntax/icu/parser.js";
import { asRootContainer, installMockDom } from "../helpers/mock-dom.js";
import { namespaceModules } from "../helpers/namespaces.js";

// A route segment that `withTypedintl` wrapped sends the words of its Client Components'
// namespaces with its RSC payload; the browser's runtime reads them instead of loading them
// once the render asks (after the route's code, and warned of in development).

type Element = React.ReactElement<Record<string, unknown>>;

/** `node` as an element (what `withRouteWords` and its words return). */
function asElement(node: unknown): Element {
  if (!React.isValidElement<Record<string, unknown>>(node)) throw new TypeError("Not an element");
  return node;
}

/** The children of the fragment `withRouteWords` renders: its words, then the segment. */
function childrenOf(node: unknown): [words: Element, segment: Element] {
  const children: unknown = asElement(node).props["children"];
  if (!Array.isArray(children)) throw new TypeError("No children");
  return [asElement(children[0]), asElement(children[1])];
}

/** What `withRouteWords` renders ahead of the segment, rendered as a Server Component would be. */
async function routeWords(node: unknown): Promise<Element | null> {
  const [element] = childrenOf(node);
  const render: unknown = element.type;
  if (typeof render !== "function") throw new TypeError("Not a component");
  const rendered: unknown = await Reflect.apply(render, undefined, [element.props]);
  return rendered === null ? null : asElement(rendered);
}

/** A route segment: a page with the route's params. */
const Page = (props: { readonly params: Promise<{ readonly locale: string }> }) =>
  createElement("main", null, typeof props.params);

describe("withRouteWords (server)", () => {
  it("sends the words of the route's locale, and renders the segment with its props", async () => {
    const modules = namespaceModules();
    const cart = modules.namespace("cart", {
      en: { empty: "Your cart is empty", count: "{n} items" },
      de: { empty: "Dein Warenkorb ist leer", count: "{n} Artikel" },
    });
    const Wrapped = withRouteWords(Page, [cart], false);
    const params = Promise.resolve({ locale: "de" });
    const node = Wrapped({ params });
    const words = await routeWords(node);
    expect(words?.type).toBe(NamespaceWords);
    expect(words?.props).toEqual({
      locale: "de",
      words: { [modules.id("cart")]: { empty: "Dein Warenkorb ist leer", count: "{n} Artikel" } },
    });
    expect(modules.calls).toEqual(["cart/de"]);
    const [, segment] = childrenOf(node);
    expect(segment.props).toEqual({ params });
  });

  it("sends nothing of a bundled namespace: its words are in the component's chunk", async () => {
    const fatal = defineBundled("route/fatal", ["en", "de"], {
      en: { default: { title: "Broken" } },
      de: { default: { title: "Kaputt" } },
    });
    const modules = namespaceModules();
    const cart = modules.namespace("cart", { en: { empty: "Empty" }, de: { empty: "Leer" } });
    const params = Promise.resolve({ locale: "de" });
    const alone = withRouteWords(() => null, [fatal], false);
    await expect(routeWords(alone({ params }))).resolves.toBeNull();
    const both = await routeWords(withRouteWords(() => null, [fatal, cart], false)({ params }));
    expect(both?.props["words"]).toEqual({ [modules.id("cart")]: { empty: "Leer" } });
  });

  it("leaves out words the browser could not format without a parser, and a locale it lacks", async () => {
    const modules = namespaceModules();
    const plain = modules.namespace("plain", { en: { title: "Home" }, de: { title: "Start" } });
    const icu = modules.namespace("icu", { en: { hi: "Hi {name}" }, de: { hi: "Hallo {name}" } });
    // Precompiled ICU in the browser: `{name}` has no compiled form here, so it loads as before.
    const Wrapped = withRouteWords(() => null, [plain, icu], true);
    const words = await routeWords(Wrapped({ params: Promise.resolve({ locale: "de" }) }));
    expect(words?.props["words"]).toEqual({ [modules.id("plain")]: { title: "Start" } });
    expect(words?.props["icu"]).toEqual({});
    // No locale in the params or the request: nothing to send.
    const none = await routeWords(Wrapped({ params: Promise.resolve({ slug: "fr" }) }));
    expect(none).toBeNull();
  });

  it("takes the request's locale, then the `locale` param, never another param's value", async () => {
    const modules = namespaceModules();
    const cart = modules.namespace("cart", { en: { empty: "Empty" }, de: { empty: "Leer" } });
    const Wrapped = withRouteWords(() => null, [cart], false);
    const localeOf = async (params: object): Promise<unknown> =>
      (await routeWords(Wrapped({ params: Promise.resolve(params) })))?.props["locale"];
    // `/search/de`: a query that is also a locale is not the route's locale.
    await expect(localeOf({ q: "de" })).resolves.toBeUndefined();
    await expect(localeOf({ q: "de", locale: "en" })).resolves.toBe("en");
    await expect(runWithLocale("en", () => localeOf({ q: "de" }))).resolves.toBe("en");
    await expect(runWithLocale("en", () => localeOf({ locale: "de" }))).resolves.toBe("en");
  });

  it('with the parser on the server only (precompile: "client"), sends the ICU it parsed', async () => {
    const modules = namespaceModules();
    const icu = modules.namespace("icu", {
      en: { hi: "Hi {name}", n: "{n, plural, one {# item} other {# items}}" },
      de: { hi: "Hallo {name}", n: "{n, plural, one {# Artikel} other {# Artikel}}" },
    });
    const broken = modules.namespace("broken", { en: { x: "{" }, de: { x: "{" } });
    const Wrapped = withRouteWords(() => null, [icu, broken], parseICU);
    const words = await routeWords(Wrapped({ params: Promise.resolve({ locale: "de" }) }));
    // A message the server cannot parse is left to the browser's own load, as before.
    expect(words?.props["words"]).toEqual({
      [modules.id("icu")]: {
        hi: "Hallo {name}",
        n: "{n, plural, one {# Artikel} other {# Artikel}}",
      },
    });
    expect(words?.props["icu"]).toEqual({
      "Hallo {name}": parseICU("Hallo {name}").ir,
      "{n, plural, one {# Artikel} other {# Artikel}}": parseICU(
        "{n, plural, one {# Artikel} other {# Artikel}}",
      ).ir,
    });
  });
});

describe("NamespaceWords (the store a realm's requests share)", () => {
  it("keeps the words a render has not taken yet, however many namespaces and locales", () => {
    NamespaceWords({ locale: "de", words: { "app:pending": { title: "Kasse" } } });
    // Other requests' words, more than any fixed bound: an app's namespaces in all its locales.
    for (let index = 0; index < 5000; index++) {
      NamespaceWords({ locale: `l${index % 50}`, words: { [`app:n${index}`]: { title: "x" } } });
    }
    const store: unknown = Reflect.get(globalThis, Symbol.for("typedintl.seeded"));
    expect(store instanceof Map && store.get("de\0app:pending")).toEqual({ title: "Kasse" });
    if (store instanceof Map) store.clear();
  });
});

describe("NamespaceWords (browser)", () => {
  let dom: ReturnType<typeof installMockDom>;
  beforeEach(() => {
    dom = installMockDom();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    dom.cleanup();
  });

  it("renders a namespace from the words it carried: no request, nothing loads during render", async () => {
    const { createRoot } = await import("react-dom/client");
    const modules = namespaceModules();
    const cart = modules.namespace("cart", {
      en: { empty: "Your cart is empty" },
      th: { empty: "ตะกร้าว่าง" },
    });
    const onRenderLoad = vi.fn<(locale: string, namespace: string) => void>();
    const i18n = defineI18n({ locales: ["en", "th"], load: namespaces({ onRenderLoad }) });
    function Cart(): React.ReactNode {
      return createElement("p", null, i18n.useTranslations(cart)("empty"));
    }
    const carried: NamespaceWordsProps = {
      locale: "th",
      words: { [modules.id("cart")]: { empty: "ตะกร้าว่าง" } },
    };
    const root = createRoot(asRootContainer(dom.container));
    await React.act(async () => {
      root.render(
        createElement(
          i18n.IntlProvider,
          { locale: "th" },
          createElement(NamespaceWords, carried),
          createElement(Suspense, { fallback: "…" }, createElement(Cart)),
        ),
      );
      await Promise.resolve();
    });
    expect(dom.container.toHTML()).toContain("<p>ตะกร้าว่าง</p>");
    expect(modules.calls).toEqual([]);
    expect(onRenderLoad).not.toHaveBeenCalled();
    React.act(() => {
      root.unmount();
    });
  });
});
