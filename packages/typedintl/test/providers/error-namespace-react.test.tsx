// @vitest-environment jsdom
/* oxlint-disable typescript/require-await, require-await, react/react-in-jsx-scope -- act() takes an async callback; automatic JSX runtime */
import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindErrors, createProblems } from "../../src/errors/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { defineI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors } from "../fixtures/error-contract.js";
import { namespaceModules } from "../helpers/namespaces.js";

afterEach(cleanup);

const problems = createProblems(apiErrors);
const body = problems.toBody(problems.problem("auth.email_taken", { email: "a@x" })).body;

function app() {
  const modules = namespaceModules();
  const errors = modules.namespace("errors", { en: enErrors });
  const i18n = defineI18n({
    load: namespaces(),
    locales: ["en"],
    syntax: icuSyntax,
    errors: bindErrors(apiErrors, { namespace: errors }),
  });
  return { i18n, modules, errors };
}

describe("useErrorClient with an error namespace value", () => {
  it("does not suspend by default: it renders at once and again when the words arrive", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { i18n, modules } = app();
    const gate = Promise.withResolvers<void>();
    modules.intercept((path) =>
      path.includes("errors") ? gate.promise.then(() => ({ default: enErrors })) : undefined,
    );
    function Message() {
      const errors = i18n.useErrorClient();
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    await act(async () => {
      render(
        <i18n.IntlProvider>
          <Suspense fallback={<p>loading</p>}>
            <Message />
          </Suspense>
        </i18n.IntlProvider>,
      );
    });
    // Rendered before the words arrived, not the fallback.
    expect(screen.queryByText("loading")).toBeNull();
    expect(document.querySelector("p")?.textContent).not.toBe("a@x is already registered.");
    await act(async () => {
      gate.resolve();
    });
    expect(await screen.findByText("a@x is already registered.")).toBeTruthy();
    expect(logged).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("suspends until the words load with { suspense: true }", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { i18n, modules } = app();
    const gate = Promise.withResolvers<void>();
    modules.intercept((path) =>
      path.includes("errors") ? gate.promise.then(() => ({ default: enErrors })) : undefined,
    );
    function Message() {
      const errors = i18n.useErrorClient({ suspense: true });
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    await act(async () => {
      render(
        <i18n.IntlProvider>
          <Suspense fallback={<p>loading</p>}>
            <Message />
          </Suspense>
        </i18n.IntlProvider>,
      );
    });
    expect(screen.getByText("loading")).toBeTruthy();
    await act(async () => {
      gate.resolve();
    });
    expect(await screen.findByText("a@x is already registered.")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("does not re-render when an unrelated namespace loads", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { i18n, modules, errors } = app();
    const other = modules.namespace("other", { en: { title: "Other" } });
    await i18n.preload("en", { namespaces: [errors] });
    let renders = 0;
    function Message() {
      renders++;
      const client = i18n.useErrorClient();
      return <p>{client.present(client.from(body)).message}</p>;
    }
    await act(async () => {
      render(
        <i18n.IntlProvider>
          <Message />
        </i18n.IntlProvider>,
      );
    });
    const afterMount = renders;
    await act(async () => {
      await i18n.preload("en", { namespaces: [other] });
    });
    expect(renders).toBe(afterMount);
    vi.restoreAllMocks();
  });
});
