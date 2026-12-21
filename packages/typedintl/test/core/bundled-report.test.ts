import { describe, expect, it, vi } from "vitest";
import { type BundledNamespace, defineI18n, defineMessages } from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import { defineBundled, hydrateNamespaces, namespaces } from "../../src/namespace/index.js";
import { flush, inBrowser, namespaceModules } from "../helpers/namespaces.js";

// A file of its own: the one warning is the module's, whatever test comes first.

const EN = { title: "Something broke", retry: "Try again, {name}" } as const;
const moduleOf = (words: unknown): unknown => ({
  default: words,
  [Symbol.toStringTag]: "Module",
});

/** A browser build's bundled namespace whose Thai and German files answer or fail with `gate`. */
function partialBundled(id: string, gate: { fail?: boolean } = {}) {
  const file = (words: object) => async (carried?: unknown) => {
    if (carried !== undefined) return carried;
    await Promise.resolve();
    if (gate.fail === true) throw new Error("503");
    return moduleOf(words);
  };
  const handle = defineBundled(
    id,
    ["en", "de", "th"],
    { en: moduleOf(defineMessages(EN, { bundled: true })) },
    { de: file({ title: "Kaputt" }), th: file({ title: "พัง" }) },
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- As the import of its main-language module is typed
  return { gate, handle: handle as unknown as BundledNamespace<typeof EN> };
}

function germanFirst() {
  registry().watchers.clear();
  const i18n = inBrowser(() =>
    defineI18n({ load: namespaces(), locales: ["en", "de", "th"], fallbackLocale: "de" }),
  );
  vi.stubGlobal("window", {});
  return i18n;
}

describe("a bundled namespace's file that fails with no page to tell", () => {
  it("a file that failed before any page hydrated is told to the first onLoadError, once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      delete registry().carried;
      const made = partialBundled("q1:fatal", { fail: true });
      const i18n = germanFirst();
      await i18n.forLocale("th").loadNamespace(made.handle);
      // Development: one warning, however many files failed with nothing to tell.
      const warnings = warn.mock.calls.filter(([text]) => String(text).includes("onLoadError"));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.[1]).toEqual(new Error("503"));
      const onLoadError = vi.fn<(error: unknown, failure: object) => void>();
      // A page that names nothing: its `onLoadError` hears with the next load.
      await hydrateNamespaces(i18n, { th: [] }, { onLoadError });
      const modules = namespaceModules();
      await i18n
        .forLocale("th")
        .loadNamespace(modules.namespace("other", { en: { a: "A" }, th: { a: "ก" } }));
      await flush();
      const told = onLoadError.mock.calls
        .map(([, failure]) => failure)
        .filter((failure) => JSON.stringify(failure).includes("q1:fatal"));
      expect(told).toHaveLength(2);
      expect(told).toEqual(
        expect.arrayContaining([
          { locale: "th", namespaces: ["q1:fatal"] },
          { locale: "de", namespaces: ["q1:fatal"] },
        ]),
      );
      expect(warn.mock.calls.filter(([text]) => String(text).includes("onLoadError"))).toHaveLength(
        1,
      );
    } finally {
      warn.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
