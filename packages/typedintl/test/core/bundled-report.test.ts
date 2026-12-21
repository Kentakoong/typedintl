import { describe, expect, it, vi } from "vitest";
import { type BundledNamespace, defineI18n, defineMessages } from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import { defineBundled, hydrateNamespaces, namespaces } from "../../src/namespace/index.js";
import { flush, inBrowser, namespaceModules } from "../helpers/namespaces.js";

// A file of its own: what waits to be told is the module's, and no other test's files wait here.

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

const failuresOf = (
  onLoadError: { mock: { calls: readonly (readonly [unknown, object])[] } },
  id: string,
): object[] =>
  onLoadError.mock.calls
    .map(([, failure]) => failure)
    .filter((failure) => JSON.stringify(failure).includes(id));

/** The next load of a page: a namespace no test loaded, in Thai. */
async function nextLoad(i18n: ReturnType<typeof germanFirst>): Promise<void> {
  const modules = namespaceModules();
  await i18n
    .forLocale("th")
    .loadNamespace(modules.namespace("other", { en: { a: "A" }, th: { a: "ก" } }));
  await flush();
}

describe("a bundled namespace's file that fails with no page to tell", () => {
  it("is told to the first onLoadError, once, with the page's next load", async () => {
    try {
      delete registry().carried;
      const made = partialBundled("q1:fatal", { fail: true });
      const i18n = germanFirst();
      await i18n.forLocale("th").loadNamespace(made.handle);
      const onLoadError = vi.fn<(error: unknown, failure: object) => void>();
      // A page that names nothing: its `onLoadError` hears with the next load.
      await hydrateNamespaces(i18n, { th: [] }, { onLoadError });
      expect(onLoadError).not.toHaveBeenCalled();
      await nextLoad(i18n);
      await nextLoad(i18n);
      const told = failuresOf(onLoadError, "q1:fatal");
      expect(told).toHaveLength(2);
      expect(told).toEqual(
        expect.arrayContaining([
          { locale: "th", namespaces: ["q1:fatal"] },
          { locale: "de", namespaces: ["q1:fatal"] },
        ]),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an onLoadError that throws still hears of every file, once each, and fails no load", async () => {
    try {
      delete registry().carried;
      const made = partialBundled("q2:fatal", { fail: true });
      const i18n = germanFirst();
      await i18n.forLocale("th").loadNamespace(made.handle);
      const onLoadError = vi.fn<(error: unknown, failure: object) => void>(() => {
        throw new Error("stop");
      });
      await hydrateNamespaces(i18n, { th: [] }, { onLoadError });
      // Its throw ends that telling: the files after it wait for the next one.
      await expect(nextLoad(i18n)).resolves.toBeUndefined();
      await expect(nextLoad(i18n)).resolves.toBeUndefined();
      expect(failuresOf(onLoadError, "q2:fatal")).toEqual(
        expect.arrayContaining([
          { locale: "th", namespaces: ["q2:fatal"] },
          { locale: "de", namespaces: ["q2:fatal"] },
        ]),
      );
      await nextLoad(i18n);
      expect(failuresOf(onLoadError, "q2:fatal")).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("is not told once it loaded: there is no failure left to tell of", async () => {
    try {
      delete registry().carried;
      const made = partialBundled("q3:fatal", { fail: true });
      const i18n = germanFirst();
      await i18n.forLocale("th").loadNamespace(made.handle);
      made.gate.fail = false;
      // Thai's file with a load in Thai, and German's with the stores' reload.
      await nextLoad(i18n);
      expect(i18n.forLocale("th").t.scope(made.handle)("title")).toBe("พัง");
      const onLoadError = vi.fn<(error: unknown, failure: object) => void>();
      await hydrateNamespaces(i18n, { th: [] }, { onLoadError });
      await nextLoad(i18n);
      expect(failuresOf(onLoadError, "q3:fatal")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
