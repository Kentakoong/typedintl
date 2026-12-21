/* oxlint-disable typescript/require-await, require-await -- act() takes an async callback */
// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense, createElement } from "react";
import type * as ReactModule from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindErrors } from "../../src/errors/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { createReactI18n, defineI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors } from "../fixtures/error-contract.js";
import { namespaceModules } from "../helpers/namespaces.js";

// React 18: no `use` export.
vi.mock("react", async () => {
  const { use: _use, ...react18 } = await vi.importActual<typeof ReactModule>("react");
  return { ...react18, default: react18 };
});

afterEach(cleanup);

const setup = (load: () => Promise<typeof apiErrors>) =>
  createReactI18n(
    defineI18n({
      locales: ["en"],
      messages: { errors: enErrors },
      syntax: icuSyntax,
      errors: bindErrors(load),
    }),
  );

describe("useErrorClient on React 18", () => {
  it("renders, loads on first use and renders again, without suspending", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { promise: opened, resolve: release } = Promise.withResolvers<void>();
    const react = setup(() => opened.then(() => apiErrors));
    const wire = { code: "auth.email_taken", status: 409, params: { email: "a@x" } };
    function Message() {
      const errors = react.useErrorClient();
      return createElement("p", null, errors.present(errors.from(wire)).message);
    }
    await act(async () => {
      render(createElement(react.IntlProvider, null, createElement(Message)));
    });
    expect(screen.getByText("That didn't work. Check and try again.")).toBeTruthy();
    await act(async () => {
      release();
    });
    expect(await screen.findByText("a@x is already registered.")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("{ suspense: true } names the option and React 19, not useTranslations", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const react = setup(() => Promise.resolve(apiErrors));
    function Message() {
      react.useErrorClient({ suspense: true });
      return createElement("p", null, "x");
    }
    let message = "";
    try {
      await act(async () => {
        render(
          createElement(
            react.IntlProvider,
            null,
            createElement(Suspense, { fallback: "loading" }, createElement(Message)),
          ),
        );
      });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("useErrorClient({ suspense: true })");
    expect(message).toContain("React 19");
    expect(message).not.toContain("useTranslations");
    vi.restoreAllMocks();
  });

  it("useErrorClient() names itself and the way out when a server render meets an unloaded namespace", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const modules = namespaceModules();
    const errors = modules.namespace("errors", { en: enErrors });
    const never = Promise.withResolvers<never>().promise;
    modules.intercept((path) => (path.includes("errors") ? never : undefined));
    const react = createReactI18n(
      defineI18n({
        load: namespaces(),
        locales: ["en"],
        syntax: icuSyntax,
        errors: bindErrors(apiErrors, { namespace: errors }),
      }),
    );
    function Message() {
      react.useErrorClient();
      return createElement("p", null, "x");
    }
    let message = "";
    try {
      renderToString(createElement(react.IntlProvider, null, createElement(Message)));
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("useErrorClient()");
    expect(message).not.toContain("suspense: true");
    expect(message).toContain("React 19");
    expect(message).toContain("preload the namespace");
    vi.restoreAllMocks();
  });
});
