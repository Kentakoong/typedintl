/// <reference types="vite/client" />
import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu";
import {
  createMissRecorder,
  expectMiss,
  expectNoMisses,
  MissError,
  preloadAll,
} from "@typedintl/core/testing";
import { describe, expect, it } from "vitest";
import shell from "#locales/shell";
import config from "../typedintl.config";

// The test helpers over the plugin's real handles: a strict recorder fails verify() on a read before its
// namespace loaded, and `preloadAll(import.meta.glob(...))` loads every namespace in every locale.

const app = () => {
  const misses = createMissRecorder({ strict: true });
  const i18n = defineI18n({ config, load: namespaces(), onMissing: misses.onMissing });
  return { i18n, misses };
};

describe("test helpers under Vitest", () => {
  it("fails verify() on a read before the namespace loaded, naming it", async () => {
    const { i18n, misses } = app();
    const de = await i18n.preload("de", { namespaces: [] });
    de.t.scope(shell)("hello", { name: "Ada" });
    expectMiss(misses, { kind: "not-loaded", locale: "de" });
    expect(() => {
      misses.verify();
    }).toThrow(MissError);
  });

  it("reads words, and records nothing, once preloadAll loaded the glob", async () => {
    const { i18n, misses } = app();
    const count = await preloadAll(i18n, import.meta.glob("../src/locales/en/*.ts"));
    expect(count).toBeGreaterThan(1);
    const de = i18n.forLocale("de");
    expect(de.t.scope(shell)("hello", { name: "Ada" })).toBe("Hallo Ada");
    expectNoMisses(misses, { kind: "not-loaded" });
  });
});
