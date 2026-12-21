import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertValidRegistry,
  createErrorClient,
  createProblems,
  defineErrors,
  toRegistryJson,
  type ErrorClientIssue,
} from "../../src/errors/index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

const ERRORS_SRC = resolve(import.meta.dirname, "../../src/errors");

/** Files the entry reaches through runtime imports (`import type` and `export type` are erased). */
function runtimeClosure(entry: string): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(
      /^(?:import|export)\s+(?!type\b)[^;]*?from\s+"(\.[^"]+)"/gmu,
    )) {
      const target = match[1];
      if (target !== undefined) stack.push(resolve(dirname(file), target.replace(/\.js$/u, ".ts")));
    }
  }
  return [...seen].map((file) => relative(ERRORS_SRC, file)).toSorted();
}

describe("the light entry", () => {
  it("never reaches the error client, the problem factory, the resolver or the validator", () => {
    expect(runtimeClosure(resolve(ERRORS_SRC, "registry-entry.ts"))).toEqual([
      "define.ts",
      "registry-brand.ts",
      "registry-entry.ts",
      "registry/code-list.ts",
      "registry/facts.ts",
      "registry/param.ts",
      "registry/presets.ts",
      "registry/transport.ts",
    ]);
  });

  it("is what the full entry re-exports", async () => {
    const light = await import("../../src/errors/registry-entry.js");
    const full = await import("../../src/errors/index.js");
    for (const name of Object.keys(light)) {
      expect([name, Reflect.get(full, name) === Reflect.get(light, name)]).toEqual([name, true]);
    }
  });
});

/** A `codes` object that counts how often it is enumerated. */
function spyCodes() {
  const reads = { count: 0 };
  const codes = new Proxy(
    { "auth.denied": { status: 403 } },
    {
      ownKeys(target) {
        reads.count += 1;
        return Reflect.ownKeys(target);
      },
    },
  );
  return { codes, reads };
}

describe("defineErrors does nothing until a field is read", () => {
  it("merges codes on the first read of `codes`, once", () => {
    const { codes, reads } = spyCodes();
    const registry = defineErrors({ name: "x", version: "1.0.0", domains: ["auth"], codes });
    expect(reads.count).toBe(0);
    expect(Object.keys(registry.codes)).toContain("auth.denied");
    const first = reads.count;
    expect(first).toBeGreaterThan(0);
    expect(registry.codes).toBe(registry.codes);
    expect(reads.count).toBe(first);
  });

  it("keeps the fields, their order and their values of a merged registry", () => {
    const registry = defineErrors({
      name: "x",
      version: "1.0.0",
      typeBase: "https://errors.example.com/",
      domains: ["auth"],
      codes: { "auth.denied": { status: 403 } },
      retired: [{ code: "auth.old" }],
      extensions: { team: "web" },
    });
    expect(Object.keys(registry)).toEqual([
      "name",
      "version",
      "typeBase",
      "surfaces",
      "domains",
      "enums",
      "codes",
      "retired",
      "extensions",
    ]);
    expect(Object.getOwnPropertySymbols(registry)).toHaveLength(1);
    expect(
      Object.prototype.propertyIsEnumerable.call(registry, Symbol.for("typedintl.registry")),
    ).toBe(false);
    expect(registry.surfaces).toEqual(["toast", "field", "form", "screen"]);
    expect(registry.domains.map((domain) => domain.id)).toEqual([
      "auth",
      "network",
      "response",
      "internal",
    ]);
    expect(Object.keys(registry.codes)).toEqual([
      "network.offline",
      "network.timeout",
      "network.aborted",
      "response.invalid",
      "internal.unexpected",
      "auth.denied",
    ]);
    const parsed: unknown = JSON.parse(JSON.stringify(registry));
    expect(parsed).toMatchObject({ codes: { "auth.denied": { status: 403 } } });
    expect({ ...registry }.codes).toBe(registry.codes);
    expect(toRegistryJson(registry)["name"]).toBe("x");
  });

  it("has a `context` key only when the registry has context params", () => {
    const plain = defineErrors({ name: "x", version: "1.0.0", domains: [], codes: {} });
    expect("context" in plain).toBe(false);
    const child = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: [],
      extends: [plain],
      codes: {},
      context: { product: { type: "string" } },
    });
    expect(Object.keys(child.context ?? {})).toEqual(["product"]);
  });
});

const conflict = (status: number) =>
  defineErrors({
    name: `parent-${status}`,
    version: "1.0.0",
    domains: ["shared"],
    codes: { "shared.code": { status } },
  });

describe("validation of a defined registry", () => {
  const bad = {
    name: "x",
    version: "1.0.0",
    domains: ["auth"],
    codes: { "auth.a": { status: 400 }, "auth.a.b": { status: 400 } },
  } as const;

  it("does not throw when the registry is defined, in any mode", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(() => defineErrors(bad)).not.toThrow();
    vi.stubEnv("NODE_ENV", "production");
    expect(() => defineErrors(bad)).not.toThrow();
  });

  it("throws at the first use in development, and keeps throwing for that registry", () => {
    vi.stubEnv("NODE_ENV", "development");
    const registry = defineErrors(bad);
    const errors: unknown[] = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        createProblems(registry);
      } catch (error) {
        errors.push(error);
      }
    }
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBeInstanceOf(TypeError);
    expect(errors[1]).toBe(errors[0]);
  });

  it("checks a valid registry without throwing, any number of times", () => {
    vi.stubEnv("NODE_ENV", "development");
    const registry = defineErrors({
      name: "ok",
      version: "1.0.0",
      domains: ["auth"],
      codes: { "auth.denied": { status: 403 } },
    });
    expect(() => {
      createProblems(registry);
      createProblems(registry);
    }).not.toThrow();
  });

  it("reports parents that disagree at the first use, and from assertValidRegistry", () => {
    vi.stubEnv("NODE_ENV", "development");
    const child = defineErrors({
      name: "child",
      version: "1.0.0",
      extends: [conflict(409), conflict(410)],
      domains: [],
      codes: {},
    });
    expect(() => createProblems(child)).toThrow(/extends\.1\.codes\.shared\.code: conflicts/u);
    expect(() => {
      assertValidRegistry(child);
    }).toThrow(/extends\.1\.codes\.shared\.code: conflicts/u);
  });

  it("skips the check in production, and with validate: false", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => createProblems(defineErrors(bad))).not.toThrow();
    vi.stubEnv("NODE_ENV", "development");
    expect(() => createProblems(defineErrors(bad, { validate: false }))).not.toThrow();
  });

  it("reaches a registry given to an error client, directly or as a loader", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const intl = { getLocale: () => "en", has: () => false, t: (key: string) => key };
    expect(() => createErrorClient(defineErrors(bad), { intl })).toThrow(/prefix/u);
    const issues: ErrorClientIssue[] = [];
    const client = createErrorClient(() => Promise.resolve(defineErrors(bad)), {
      intl,
      onIssue: (issue) => {
        issues.push(issue);
      },
    });
    await client.preload();
    expect(issues.map((issue) => issue.kind)).toEqual(["registry-load-failed"]);
  });

  it("keeps an invalid loaded registry out of the client, and a later load with a valid one works", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const intl = { getLocale: () => "en", has: () => false, t: (key: string) => key };
    const good = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["auth"],
      codes: { "auth.denied": { status: 403 } },
    });
    const wrong = defineErrors({
      name: "x",
      version: "1.0.0",
      domains: ["auth"],
      // @ts-expect-error -- "other" is not a declared domain; the check runs at the first use
      codes: { "other.x": { status: 400 } },
    });
    const registries = [wrong, good];
    const issues: ErrorClientIssue[] = [];
    let heard = 0;
    const client = createErrorClient(() => Promise.resolve(registries.shift() ?? good), {
      intl,
      onIssue: (issue) => {
        issues.push(issue);
      },
    });
    client.subscribe(() => {
      heard += 1;
    });
    await client.preload();
    expect(issues.map((issue) => issue.kind)).toEqual(["registry-load-failed"]);
    expect(client.ready).toBe(false);
    expect(Object.keys(client.registry.codes)).toEqual([]);
    expect(heard).toBe(0);
    await client.preload();
    expect(client.ready).toBe(true);
    expect(Object.keys(client.registry.codes)).toContain("auth.denied");
    expect(heard).toBe(1);
  });
});
