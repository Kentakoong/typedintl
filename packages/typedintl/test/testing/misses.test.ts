import { describe, expect, it } from "vitest";
import {
  createIntl,
  defineI18n,
  relayMisses,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import {
  createMissRecorder,
  createTestIntl,
  expectMiss,
  expectNoMisses,
  failOnMisses,
  MissError,
  preloadAll,
  watchMisses,
} from "../../src/testing/index.js";
import { matchesMiss, missKind } from "../../src/testing/misses.js";
import { flush, namespaceModules } from "../helpers/namespaces.js";

const plain: MissingTranslationEvent = { locale: "en", key: "a.b" };
const fallback: MissingTranslationEvent = { locale: "th", key: "a.c", fallbackLocale: "en" };
const unloaded: MissingTranslationEvent = {
  locale: "th",
  key: "auth.title",
  reason: "not-loaded",
  namespace: "auth",
};

describe("missKind and matchesMiss", () => {
  it("names each kind of miss", () => {
    expect(missKind(plain)).toBe("missing");
    expect(missKind(fallback)).toBe("fallback");
    expect(missKind(unloaded)).toBe("not-loaded");
    expect(missKind({ ...plain, reason: "missing-params", param: "name" })).toBe("missing-params");
  });

  it("matches every field given", () => {
    expect(matchesMiss(unloaded)).toBe(true);
    expect(matchesMiss(unloaded, { kind: "not-loaded", namespace: "auth", locale: "th" })).toBe(
      true,
    );
    expect(matchesMiss(unloaded, { kind: ["missing", "fallback"] })).toBe(false);
    expect(matchesMiss(unloaded, { keyPrefix: "auth." })).toBe(true);
    expect(matchesMiss(unloaded, { key: "auth" })).toBe(false);
  });
});

describe("preloadAll inputs", () => {
  it("takes the namespaces themselves and throws when none resolves", async () => {
    const calls: string[] = [];
    const target = {
      locales: ["en"],
      preload: (locale: string, { namespaces: loaded }: { namespaces: readonly unknown[] }) => {
        calls.push(`${locale}:${loaded.length}`);
        return Promise.resolve();
      },
    };
    const ns = { kind: "typedintl/namespace" };
    await expect(
      preloadAll(target, { "./a.ts": ns, "./b.ts": () => Promise.resolve(ns) }),
    ).resolves.toBe(1);
    expect(calls).toEqual(["en:1"]);
    await expect(preloadAll(target, {})).rejects.toThrow(/found no namespace/u);
    await expect(preloadAll(target, { "./x.ts": { default: 1 } })).rejects.toThrow(
      /found no namespace/u,
    );
  });
});

describe("assertions", () => {
  it("expectNoMisses passes on none and lists what it found", () => {
    expectNoMisses([]);
    expectNoMisses([plain], { kind: "fallback" });
    expect(() => {
      expectNoMisses([plain, unloaded]);
    }).toThrow(
      '[typedintl] expected no misses, got 2:\n  - "a.b" (en) is missing in every locale\n  - "auth.title" (th) was read before its namespace "auth" loaded',
    );
  });

  it("expectMiss returns the matches and lists what was recorded when there are none", () => {
    expect(expectMiss([plain, fallback], { kind: "fallback" })).toEqual([fallback]);
    expect(() => expectMiss([plain], { key: "x" })).toThrow(/expected a miss matching/u);
  });

  it("read a test instance, a recorder and a list alike", () => {
    const intl = createTestIntl({ locales: { en: {} } });
    const t: (key: string) => string = intl.t;
    t("nope");
    expect(() => {
      expectNoMisses(intl);
    }).toThrow(/got 1/u);
    const recorder = createMissRecorder();
    recorder.onMissing(plain);
    expectMiss(recorder, { key: "a.b" });
    recorder.clear();
    expectNoMisses(recorder);
  });
});

describe("createMissRecorder", () => {
  it("records every miss, and verify() throws a MissError for the strict kinds", () => {
    const recorder = createMissRecorder({ strict: true });
    recorder.onMissing(plain);
    recorder.verify();
    recorder.onMissing(unloaded);
    recorder.onMissing({ ...unloaded, key: "auth.other" });
    expect(recorder.events).toEqual([plain, unloaded, { ...unloaded, key: "auth.other" }]);
    expect(() => {
      recorder.verify();
    }).toThrow(MissError);
    expect(() => {
      recorder.verify();
    }).toThrow(/\(and 1 more\)/u);
    const strictAll = createMissRecorder({ strict: ["missing"] });
    strictAll.onMissing(unloaded);
    strictAll.verify();
    strictAll.onMissing(plain);
    expect(() => {
      strictAll.verify();
    }).toThrow(/missing in every locale/u);
    recorder.clear();
    recorder.verify();
  });

  it("never throws from onMissing, which t() contains", () => {
    const recorder = createMissRecorder({ strict: true });
    expect(() => {
      recorder.onMissing(unloaded);
    }).not.toThrow();
  });
});

describe("createTestIntl strict", () => {
  it("records a miss of a strict kind, and verify() throws", () => {
    const intl = createTestIntl({ locales: { en: { hi: "Hi" } }, strict: ["missing"] });
    const t: (key: string) => string = intl.t;
    expect(t("hi")).toBe("Hi");
    intl.verify();
    expect(t("nope")).toBe("nope");
    expect(intl.missing).toEqual([{ locale: "en", key: "nope" }]);
    expect(() => {
      intl.verify();
    }).toThrow(MissError);
  });

  it("keeps calling onMissing", () => {
    const seen: string[] = [];
    const intl = createTestIntl({
      onMissing: (event) => {
        seen.push(event.key);
      },
    });
    const t: (key: string) => string = intl.t;
    t("a");
    expect(seen).toEqual(["a"]);
  });
});

describe("a strict recorder on the namespace runtime", () => {
  it("fails verify() for a read before its namespace loaded, and not once it has", async () => {
    const modules = namespaceModules();
    const auth = modules.namespace("auth", { en: { title: "Sign in" }, th: { title: "เข้าสู่ระบบ" } });
    const common = modules.namespace("common", { en: { ok: "OK" }, th: { ok: "ตกลง" } });
    const misses = createMissRecorder({ strict: true });
    const i18n = defineI18n({
      locales: ["en", "th"],
      load: namespaces(),
      onMissing: misses.onMissing,
    });
    const th = await i18n.preload("th", { namespaces: [common] });
    th.t.scope(auth)("title");
    expectMiss(misses, { kind: "not-loaded", namespace: modules.id("auth"), locale: "th" });
    expect(() => {
      misses.verify();
    }).toThrow(MissError);
    await flush();
    misses.clear();
    expect(th.t.scope(auth)("title")).toBe("เข้าสู่ระบบ");
    expectNoMisses(misses);
  });
});

describe("preloadAll", () => {
  it("loads every namespace of a glob, lazy or eager, in every locale", async () => {
    const modules = namespaceModules();
    const auth = modules.namespace("auth", { en: { title: "Sign in" }, th: { title: "เข้าสู่ระบบ" } });
    const common = modules.namespace("common", { en: { ok: "OK" }, th: { ok: "ตกลง" } });
    const misses = createMissRecorder({ strict: true });
    const i18n = defineI18n({
      locales: ["en", "th"],
      load: namespaces(),
      onMissing: misses.onMissing,
    });
    const count = await preloadAll(i18n, {
      "./locales/auth.ts": () => Promise.resolve({ default: auth }),
      "./locales/common.ts": { default: common },
      "./locales/index.ts": { default: { not: "a namespace" } },
    });
    expect(count).toBe(2);
    const th = i18n.forLocale("th");
    expect(th.t.scope(auth)("title")).toBe("เข้าสู่ระบบ");
    expect(th.t.scope(common)("ok")).toBe("ตกลง");
    expectNoMisses(misses);
  });

  it("loads only the locales asked for", async () => {
    const modules = namespaceModules();
    const auth = modules.namespace("auth", { en: { title: "Sign in" }, th: { title: "เข้าสู่ระบบ" } });
    const i18n = defineI18n({ locales: ["en", "th"], load: namespaces() });
    await preloadAll(i18n, { a: { default: auth } }, { locales: ["en"] });
    expect(modules.calls).toEqual(["auth/en"]);
  });
});

describe("watchMisses", () => {
  it("hears the misses of an instance built before it, through relayMisses", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi" } },
      onMissing: relayMisses,
    });
    const loose: (key: string) => unknown = intl.t;
    // Nobody watches: nothing happens.
    loose("first");
    const gate = createMissRecorder({ strict: ["missing"] });
    const stop = watchMisses(gate.onMissing);
    loose("second");
    expect(gate.events.map((event) => event.key)).toEqual(["second"]);
    expect(() => {
      gate.verify();
    }).toThrow(MissError);
    // A test that expects a miss puts its own watcher in place; the gate hears nothing meanwhile.
    const own = createMissRecorder();
    const restore = watchMisses(own.onMissing);
    loose("third");
    expect(own.events.map((event) => event.key)).toEqual(["third"]);
    restore();
    loose("fourth");
    expect(gate.events.map((event) => event.key)).toEqual(["second", "fourth"]);
    restore();
    stop();
    loose("fifth");
    expect(gate.events).toHaveLength(2);
  });

  it("puts back the newest watcher still in place, whatever the order of the restores", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi" } },
      onMissing: relayMisses,
    });
    const loose: (key: string) => unknown = intl.t;
    const heard: string[] = [];
    const watcher = (name: string) => (event: MissingTranslationEvent) => {
      heard.push(`${name}:${event.key}`);
    };
    const stopA = watchMisses(watcher("a"));
    const stopB = watchMisses(watcher("b"));
    const stopC = watchMisses(watcher("c"));
    // The middle one leaves first: the newest stays in place.
    stopB();
    loose("one");
    // Then the newest: the oldest is back, not the one that left.
    stopC();
    loose("two");
    stopC();
    stopA();
    loose("three");
    expect(heard).toEqual(["c:one", "a:two"]);
  });
});

/** A runner's `afterEach`: the hooks it registered, and what it does when a test ends. */
const runner = () => {
  const hooks: (() => void)[] = [];
  return {
    afterEach: (hook: () => void) => hooks.push(hook),
    endTest: () => {
      for (const hook of hooks) hook();
    },
  };
};

describe("failOnMisses", () => {
  it("fails the test that read a message before its namespace loaded, then starts the next clean", () => {
    const test = runner();
    const misses = failOnMisses(test.afterEach);
    relayMisses(unloaded);
    expect(misses.events).toEqual([unloaded]);
    expect(() => {
      test.endTest();
    }).toThrow(MissError);
    // Cleared although verify threw.
    expect(misses.events).toEqual([]);
    expect(() => {
      test.endTest();
    }).not.toThrow();
  });

  it("hears an instance built with relayMisses, and lets other kinds through unless strict names them", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi" } },
      onMissing: relayMisses,
    });
    const loose: (key: string) => unknown = intl.t;
    const lenient = runner();
    const heard = failOnMisses(lenient.afterEach);
    loose("nope");
    expect(heard.of({ kind: "missing", key: "nope" })).toHaveLength(1);
    expect(() => {
      lenient.endTest();
    }).not.toThrow();

    const strict = runner();
    failOnMisses(strict.afterEach, { strict: ["missing"] });
    loose("nope");
    expect(() => {
      strict.endTest();
    }).toThrow(MissError);
  });

  it("does not stack: stop() takes its recorder and hook away and the one before listens again", () => {
    const first = runner();
    const second = runner();
    const a = failOnMisses(first.afterEach);
    const b = failOnMisses(second.afterEach);
    relayMisses(unloaded);
    // Only the newest recorder hears.
    expect(a.events).toEqual([]);
    expect(b.events).toEqual([unloaded]);
    b.stop();
    // Its hook is still registered but does nothing.
    expect(() => {
      second.endTest();
    }).not.toThrow();
    relayMisses(unloaded);
    expect(a.events).toEqual([unloaded]);
    a.stop();
    relayMisses(unloaded);
    expect(a.events).toEqual([unloaded]);
    a.clear();
    expect(() => {
      first.endTest();
    }).not.toThrow();
  });

  it("shares one recorder and watcher between calls that pass the same afterEach", () => {
    // A runner that does not isolate files runs the set-up once per file with the same `afterEach`.
    const test = runner();
    const a = failOnMisses(test.afterEach);
    const b = failOnMisses(test.afterEach);
    relayMisses(unloaded);
    expect(a.events).toEqual([unloaded]);
    expect(b.events).toBe(a.events);
    // Each call registered its hook; the miss fails the test once and is forgotten.
    expect(() => {
      test.endTest();
    }).toThrow(MissError);
    expect(a.events).toEqual([]);
    b.stop();
    relayMisses(unloaded);
    expect(a.events).toEqual([]);
    expect(() => {
      test.endTest();
    }).not.toThrow();
    // After stop() a new call starts a recorder of its own.
    const c = failOnMisses(test.afterEach);
    expect(c.events).not.toBe(a.events);
    c.stop();
  });
});
