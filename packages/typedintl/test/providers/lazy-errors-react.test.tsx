import { existsSync, readFileSync } from "node:fs";
import { Writable } from "node:stream";
// @vitest-environment jsdom
/* oxlint-disable unicorn/consistent-function-scoping, import/max-dependencies, typescript/require-await, typescript/strict-void-return, typescript/no-confusing-void-expression, react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense, createElement, useEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToPipeableStream, renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindErrors, createProblems } from "../../src/errors/index.js";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { createReactI18n, defineI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors } from "../fixtures/error-contract.js";

afterEach(cleanup);

const problems = createProblems(apiErrors);
const body = problems.toBody(problems.problem("auth.email_taken", { email: "a@x" })).body;
const MESSAGE = "a@x is already registered.";

/** A loader that resolves when `release()` is called, counting its calls. */
function gate() {
  let release = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = { calls: 0 };
  return {
    state,
    release: () => release(),
    load: () => {
      state.calls += 1;
      return opened.then(() => apiErrors);
    },
  };
}

function setup(load: () => Promise<typeof apiErrors>) {
  const i18n = defineI18n({
    locales: ["en"],
    messages: { errors: enErrors },
    syntax: icuSyntax,
    errors: bindErrors(load),
  });
  return i18n;
}

/** Renders `element` to a stream and waits for the whole page (Suspense boundaries resolved). */
function renderStream(element: React.ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    let html = "";
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        html += chunk.toString();
        done();
      },
      final(done) {
        resolve(html);
        done();
      },
    });
    const stream = renderToPipeableStream(element, {
      onAllReady: () => stream.pipe(sink),
      onError: reject,
    });
  });
}

describe("a registry loader and React", () => {
  it("useErrorClient({ suspense: true }) renders the real message once the registry arrives", async () => {
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Message() {
      const errors = react.useErrorClient({ suspense: true });
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    await act(async () => {
      render(
        <react.IntlProvider>
          <Suspense fallback={<p>loading</p>}>
            <Message />
          </Suspense>
        </react.IntlProvider>,
      );
    });
    expect(screen.getByText("loading")).toBeTruthy();
    await act(async () => {
      loader.release();
    });
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
    expect(loader.state.calls).toBe(1);
  });

  it("logs no React error through the load and a re-render", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Message({ tag }: { readonly tag: string }) {
      const errors = react.useErrorClient({ suspense: true });
      return <p>{`${tag}: ${errors.present(errors.from(body)).message}`}</p>;
    }
    const tree = (tag: string) => (
      <react.IntlProvider>
        <Suspense fallback={<p>loading</p>}>
          <Message tag={tag} />
        </Suspense>
      </react.IntlProvider>
    );
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(tree("a"));
    });
    await act(async () => {
      loader.release();
    });
    expect(await screen.findByText(`a: ${MESSAGE}`)).toBeTruthy();
    await act(async () => {
      view.rerender(tree("b"));
    });
    expect(await screen.findByText(`b: ${MESSAGE}`)).toBeTruthy();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("a registry that cannot load renders the generic copy, once, without looping", async () => {
    let calls = 0;
    const react = createReactI18n(
      setup(() => {
        calls += 1;
        return Promise.reject(new Error("offline"));
      }),
    );
    function Message() {
      const errors = react.useErrorClient({ suspense: true });
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    await act(async () => {
      render(
        <react.IntlProvider>
          <Suspense fallback={<p>loading</p>}>
            <Message />
          </Suspense>
        </react.IntlProvider>,
      );
    });
    expect(await screen.findByText("That didn't work. Check and try again.")).toBeTruthy();
    expect(calls).toBe(1);
  });

  it("useErrorClient() causes no load at mount and never suspends", async () => {
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Form() {
      const errors = react.useErrorClient();
      return (
        <button
          onClick={() => {
            errors.parse(body).catch(() => undefined);
          }}
        >
          save
        </button>
      );
    }
    await act(async () => {
      render(
        <react.IntlProvider>
          <Suspense fallback={<p>loading</p>}>
            <Form />
          </Suspense>
        </react.IntlProvider>,
      );
    });
    expect(screen.getByText("save")).toBeTruthy();
    expect(screen.queryByText("loading")).toBeNull();
    expect(loader.state.calls).toBe(0);
  });

  it("useErrorClient() without a boundary renders at once, then renders the real message when it arrives", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Message() {
      const errors = react.useErrorClient();
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    await act(async () => {
      render(
        <react.IntlProvider>
          <Message />
        </react.IntlProvider>,
      );
    });
    // The first use (present) started the load, and the page shows the generic copy meanwhile.
    expect(screen.getByText("That didn't work. Check and try again.")).toBeTruthy();
    expect(loader.state.calls).toBe(1);
    await act(async () => {
      loader.release();
    });
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
    expect(loader.state.calls).toBe(1);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("a failed load is tried again when a component mounts again with { suspense: true }", async () => {
    let calls = 0;
    let fail = true;
    const react = createReactI18n(
      setup(() => {
        calls += 1;
        return fail ? Promise.reject(new Error("offline")) : Promise.resolve(apiErrors);
      }),
    );
    function Message() {
      const errors = react.useErrorClient({ suspense: true });
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    const tree = (
      <react.IntlProvider>
        <Suspense fallback={<p>loading</p>}>
          <Message />
        </Suspense>
      </react.IntlProvider>
    );
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(tree);
    });
    expect(await screen.findByText("That didn't work. Check and try again.")).toBeTruthy();
    expect(calls).toBe(1);
    fail = false;
    view.unmount();
    await act(async () => {
      render(tree);
    });
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
    expect(calls).toBe(2);
  });

  it("useErrorClient() hydrates the server's copy without a mismatch, whether or not the registry has loaded", async () => {
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Message() {
      const errors = react.useErrorClient();
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    const app = (
      <react.IntlProvider>
        <Message />
      </react.IntlProvider>
    );
    // The registry has loaded before either render: the server still renders the generic copy,
    // and so does the first browser render.
    loader.release();
    await react.errors.preload();
    const html = renderToString(app);
    expect(html).not.toContain(MESSAGE);
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => {
      hydrateRoot(container, app);
    });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    expect(container.textContent).toContain(MESSAGE);
    container.remove();
  });

  it("a client kept from a hydrating render gives the real results once hydration is over", async () => {
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    let handler: ((problem: unknown) => string) | undefined;
    function Message() {
      const errors = react.useErrorClient();
      useEffect(() => {
        handler = (problem) => errors.present(errors.from(problem)).message;
      }, [errors]);
      return <p>{errors.present(errors.from(body)).message}</p>;
    }
    const app = (
      <react.IntlProvider>
        <Message />
      </react.IntlProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(app);
    document.body.append(container);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => {
      hydrateRoot(container, app);
    });
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
    await act(async () => {
      loader.release();
      await react.errors.preload();
    });
    expect(handler?.(body)).toBe(MESSAGE);
    container.remove();
  });

  it("does not export its internal hook from the public entry", async () => {
    const entry = await import("../../src/providers/react/index.js");
    expect(Object.keys(entry)).not.toContain("useReadyErrorClient");
    const declaration = new URL("../../dist/providers/react/index.d.ts", import.meta.url);
    const text = existsSync(declaration) ? readFileSync(declaration, "utf8") : "";
    expect(text).not.toContain("useReadyErrorClient");
  });

  it("reading the binding does not start the load", () => {
    const loader = gate();
    const i18n = setup(loader.load);
    createReactI18n(i18n);
    ServerNext.createNextIntl(i18n);
    ClientNext.createNextIntl(i18n);
    expect(loader.state.calls).toBe(0);
  });

  it("server rendering with a stream waits for the registry when asked to suspend", async () => {
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Message() {
      const errors = react.useErrorClient({ suspense: true });
      return createElement("p", null, errors.present(errors.from(body)).message);
    }
    const page = renderStream(
      createElement(
        react.IntlProvider,
        null,
        createElement(Suspense, { fallback: "loading" }, createElement(Message)),
      ),
    );
    loader.release();
    expect(await page).toContain(MESSAGE);
  });

  it("renderToString leaves the fallback for the browser when asked to suspend", () => {
    const loader = gate();
    const react = createReactI18n(setup(loader.load));
    function Message() {
      const errors = react.useErrorClient({ suspense: true });
      return createElement("p", null, errors.present(errors.from(body)).message);
    }
    const html = renderToString(
      createElement(
        react.IntlProvider,
        null,
        createElement(Suspense, { fallback: "loading" }, createElement(Message)),
      ),
    );
    expect(html).not.toContain("Something went wrong");
    expect(html).toContain("loading");
  });
});

describe("a registry loader and Next.js", () => {
  it("getErrorClient on the server awaits the registry", async () => {
    const loader = gate();
    const { getErrorClient } = ServerNext.createNextIntl(setup(loader.load));
    loader.release();
    const errors = await getErrorClient();
    expect(errors.ready).toBe(true);
    expect(errors.message(errors.from(body))).toBe(MESSAGE);
  });

  it("getErrorClient of the client entry awaits it too, and useErrorClient server-renders it", async () => {
    const loader = gate();
    const nextIntl = ClientNext.createNextIntl(setup(loader.load));
    const pending = nextIntl.getErrorClient();
    loader.release();
    const errors = await pending;
    expect(errors.message(errors.from(body))).toBe(MESSAGE);
    function Message() {
      const client = nextIntl.useErrorClient({ suspense: true });
      return createElement("p", null, client.message(client.from(body)));
    }
    const html = await renderStream(
      createElement(
        nextIntl.IntlProvider,
        { locale: "en" },
        createElement(Suspense, { fallback: "loading" }, createElement(Message)),
      ),
    );
    expect(html).toContain(MESSAGE);
  });
});
