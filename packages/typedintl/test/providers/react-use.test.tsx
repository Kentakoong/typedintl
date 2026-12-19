import React, { Suspense, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import type { Namespace } from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { defineI18n } from "../../src/providers/react/index.js";
import { asRootContainer, installMockDom } from "../helpers/mock-dom.js";
import { namespaceModules } from "../helpers/namespaces.js";

// Its own file: React's development build says each `use()` misuse once per module instance.

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

let dom: ReturnType<typeof installMockDom>;
let errorSpy: MockInstance;
beforeEach(() => {
  dom = installMockDom();
  // A real concurrent render, as in a browser: `act` would hide what the scheduler does.
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  dom.cleanup();
});

it("a render that suspends on a namespace renders it once it loaded, and warns of nothing", async () => {
  const { createRoot } = await import("react-dom/client");
  const modules = namespaceModules();
  const home = modules.namespace("home", { en: { title: "Home" } });
  const about = modules.namespace("about", { en: { title: "About" } });
  // The words arrive after React committed the fallback, as over a network.
  modules.intercept((path) =>
    wait(50).then(() => ({ default: { title: path === "about/en" ? "About" : "Home" } })),
  );
  const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
  const pages: Readonly<Record<"home" | "about", Namespace<{ readonly title: string }>>> = {
    home,
    about,
  };
  function Title({ page }: { readonly page: keyof typeof pages }): React.ReactNode {
    return createElement("p", null, i18n.useTranslations(pages[page])("title"));
  }
  const tree = (page: keyof typeof pages) =>
    createElement(
      React.StrictMode,
      null,
      createElement(
        i18n.IntlProvider,
        null,
        createElement(
          Suspense,
          { fallback: createElement("span", null, "…") },
          createElement(Title, { page }),
        ),
      ),
    );
  const root = createRoot(asRootContainer(dom.container));
  root.render(tree("about"));
  await wait(10);
  expect(dom.container.toHTML()).toBe("<div><span>…</span></div>");
  // Past the load and React's throttle of revealed content.
  await wait(400);
  expect(dom.container.toHTML()).toBe("<div><p>About</p></div>");
  // An update to another namespace suspends again, then renders.
  root.render(tree("home"));
  await wait(400);
  expect(dom.container.toHTML()).toBe("<div><p>Home</p></div>");
  root.unmount();
  await wait(0);
  const logged = errorSpy.mock.calls.flat().map(String).join("\n");
  expect(logged).not.toMatch(/use\(\)|order of Hooks|uncached promise/u);
});

it("a render that suspends on words that arrive at once (React replays it) warns of nothing", async () => {
  const { createRoot } = await import("react-dom/client");
  const modules = namespaceModules();
  const home = modules.namespace("home", { en: { title: "Home" } });
  const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
  function Title(): React.ReactNode {
    return createElement("p", null, i18n.useTranslations(home)("title"));
  }
  const root = createRoot(asRootContainer(dom.container));
  root.render(
    createElement(
      React.StrictMode,
      null,
      createElement(
        i18n.IntlProvider,
        null,
        createElement(
          Suspense,
          { fallback: createElement("span", null, "…") },
          createElement(Title),
        ),
      ),
    ),
  );
  await wait(400);
  expect(dom.container.toHTML()).toBe("<div><p>Home</p></div>");
  root.unmount();
  await wait(0);
  const logged = errorSpy.mock.calls.flat().map(String).join("\n");
  expect(logged).not.toMatch(/use\(\)|order of Hooks|uncached promise/u);
});

/** How a test renders a component that reads a namespace that has not loaded yet. */
type Flow =
  | "a Suspense boundary"
  | "no Suspense boundary"
  | "StrictMode"
  | "a transition"
  | "a route preload"
  | "a mounted component switching namespace";

// A loaded namespace passes nothing to `use()`. React's development build reports a component
// that suspended with `use()` and then finished without it (once per module instance: so the
// check that it is live runs last). Each way a namespace loads must leave React silent.
it.each<Flow>([
  "a Suspense boundary",
  "no Suspense boundary",
  "StrictMode",
  "a transition",
  "a route preload",
  "a mounted component switching namespace",
])("a namespace that loads under %s: React warns of nothing", async (flow) => {
  const { createRoot } = await import("react-dom/client");
  const modules = namespaceModules();
  const home = modules.namespace("home", { en: { title: "Home" } });
  const about = modules.namespace("about", { en: { title: "About" } });
  // The words arrive after React committed what it could, as over a network.
  modules.intercept((path) =>
    wait(50).then(() => ({ default: { title: path === "about/en" ? "About" : "Home" } })),
  );
  const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
  const pages: Readonly<Record<"home" | "about", Namespace<{ readonly title: string }>>> = {
    home,
    about,
  };
  function Title({ page }: { readonly page: keyof typeof pages }): React.ReactNode {
    return createElement("p", null, i18n.useTranslations(pages[page])("title"));
  }
  const tree = (page: keyof typeof pages): React.ReactNode => {
    const title = createElement(Title, { page });
    const inner =
      flow === "no Suspense boundary"
        ? title
        : createElement(Suspense, { fallback: createElement("span", null, "…") }, title);
    const app = createElement(i18n.IntlProvider, null, inner);
    return flow === "StrictMode" ? createElement(React.StrictMode, null, app) : app;
  };
  const root = createRoot(asRootContainer(dom.container));
  let page: keyof typeof pages = "home";
  // What the page showed before the namespace that loads (the first page, when one mounted).
  let before = "<div><p>Home</p></div>";
  if (flow === "a mounted component switching namespace") {
    await i18n.preload("en", { namespaces: [home] });
    root.render(tree("home"));
    await wait(50);
    before = dom.container.toHTML();
    page = "about";
  } else if (flow === "a route preload") {
    // A route started the load, and the page renders before it ends.
    void i18n.preload("en", { namespaces: [home] });
  }
  if (flow === "a transition") {
    React.startTransition(() => {
      root.render(tree(page));
    });
  } else {
    root.render(tree(page));
  }
  // Past the load and React's throttle of revealed content.
  await wait(400);
  expect(before).toBe("<div><p>Home</p></div>");
  expect(dom.container.toHTML()).toBe(`<div><p>${page === "home" ? "Home" : "About"}</p></div>`);
  root.unmount();
  await wait(0);
  expect(errorSpy.mock.calls.flat().map(String)).toEqual([]);
});

it("the check is live: a component that suspends with use() and finishes without it is reported", async () => {
  const { createRoot } = await import("react-dom/client");
  let loaded = false;
  const loading = (async () => {
    await wait(50);
    loaded = true;
  })();
  function Late(): React.ReactNode {
    if (!loaded) React.use(loading);
    return createElement("p", null, "ok");
  }
  const root = createRoot(asRootContainer(dom.container));
  root.render(createElement(Late));
  await wait(400);
  expect(dom.container.toHTML()).toBe("<div><p>ok</p></div>");
  root.unmount();
  await wait(0);
  expect(errorSpy.mock.calls.flat().map(String).join("\n")).toMatch(/did not call use\(\)/u);
});
