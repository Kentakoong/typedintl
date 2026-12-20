import { afterEach, describe, expect, it, vi } from "vitest";

// A module Vitest loads with Node, untransformed (a dependency in node_modules, an app file the
// config externalizes, a module in one of its module directories), mocked afresh in each test and
// wrapping the real module: after `vi.resetModules()`, `vi.importActual` in the `vi.doMock`
// factory must still be the real module, in every test, when the module that loads it is
// imported with `import()`. The plugin hoists that `import()`; it must not change how Vitest
// loads a module it does not own.

const MODULES = [
  ["magic-string", "default"],
  ["../vendor/clock.mjs", "now"],
  ["../libs/kit/index.mjs", "kit"],
] as const;

describe.each(MODULES)("%s, mocked afresh in each test", (specifier, name) => {
  afterEach(() => {
    vi.doUnmock(specifier);
    vi.resetModules();
  });

  it.each([1, 2, 3])("test %i: importActual in the doMock factory is the real module", async () => {
    vi.resetModules();
    let actualKeys: string[] = [];
    vi.doMock(specifier, async () => {
      const actual = await vi.importActual<Record<string, unknown>>(specifier);
      actualKeys = Object.keys(actual);
      return { ...actual, wrapped: true };
    });
    const runtime = await import("../src/runtime");
    const loaded: Record<string, unknown> = await runtime.loaders[specifier]();
    expect(actualKeys).toContain(name);
    expect(loaded["wrapped"]).toBe(true);
    expect(typeof loaded[name]).toBe("function");
  });
});
