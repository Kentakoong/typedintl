import { describe, expect, it } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import { defineNamespace, namespaces } from "../../src/namespace/index.js";

// Instances of `namespaces()` watch the namespaces of the realm (a registry on `globalThis`). One
// nothing else holds (a test's, a server module evaluated again by a dev server) must be
// collectable, and stop watching once collected.

const INSTANCES = 50;

const turn = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/**
 * Full collections until `done` or a bound. Each runs in a job of its own, after the check: a
 * `deref()` (and `new WeakRef`) keeps its target alive until the job that called it ends.
 */
async function collect(done: () => boolean): Promise<void> {
  const { gc } = globalThis;
  if (gc === undefined) throw new Error("needs node --expose-gc (vitest.scale.config.ts)");
  for (let round = 0; round < 20; round++) {
    // oxlint-disable-next-line no-await-in-loop -- A new job: what the last check kept is free.
    await turn();
    gc();
    // oxlint-disable-next-line no-await-in-loop -- A turn for the finalizers.
    await turn();
    if (done()) return;
  }
}

/**
 * Instances nothing holds, made outside the test's async frame (which keeps its last locals):
 * weak references to what each one holds (its `onMissing`).
 */
function dropInstances(count: number): WeakRef<object>[] {
  const refs: WeakRef<object>[] = [];
  for (let at = 0; at < count; at++) {
    // Its own function per instance (it captures `at`), to watch that instance alone.
    const onMissing = (): void => {
      void at;
    };
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"], onMissing });
    if (i18n.intl.getLocale() !== "en") throw new Error("not an instance");
    refs.push(new WeakRef(onMissing));
  }
  return refs;
}

describe("namespaces() instances", () => {
  it("are collected once nothing holds them, and leave no watcher behind", async () => {
    const watchers = registry().watchers;
    const before = watchers.size;
    const refs = dropInstances(INSTANCES);
    expect(watchers.size).toBe(before + INSTANCES);
    const live = (): number => refs.filter((ref) => ref.deref() !== undefined).length;
    await collect(() => live() === 0);
    expect(live()).toBe(0);
    // Defining a namespace reaches no collected instance (whose watcher a finalizer may not have
    // removed yet).
    defineNamespace("test:after-collect", { en: () => Promise.resolve({ default: {} }) });
    expect(watchers.size).toBe(before);
  });

  it("keeps watching for an instance that is still held", async () => {
    const watchers = registry().watchers;
    await collect(() => false);
    const before = watchers.size;
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });
    await collect(() => false);
    expect(watchers.size).toBe(before + 1);
    const words = defineNamespace("test:held", {
      en: () => Promise.resolve({ default: { hi: "Hi" } }),
      de: () => Promise.resolve({ default: { hi: "Hallo" } }),
    });
    const t = await i18n.intl.loadNamespace(words, "de");
    expect(t("hi")).toBe("Hallo");
  });
});
