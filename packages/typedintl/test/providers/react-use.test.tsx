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

it("a render that suspends on a namespace calls use() the same way once it loaded", async () => {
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
