import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { describe, expect, it, vi } from "vitest";
import { typedintl } from "../../src/plugins/vite.js";
import type * as SetupModule from "../../src/precompile/setup.js";

const fixture = fileURLToPath(new URL("../fixtures/vite-app/", import.meta.url));
/** A listed catalog the narrowed filters cannot reach (a stand-in for any glob form they miss). */
const stray = path.join(path.parse(fixture).root, "elsewhere/locales/de.json");

vi.mock("../../src/precompile/setup.js", async (importOriginal) => {
  const actual = await importOriginal<typeof SetupModule>();
  return {
    ...actual,
    loadBuildSetup: async (...args: Parameters<typeof actual.loadBuildSetup>) => {
      const setup: SetupModule.BuildSetup = await actual.loadBuildSetup(...args);
      return { ...setup, catalogFiles: [...setup.catalogFiles, stray] };
    },
  };
});

const get = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

function hook(plugin: Plugin | undefined, name: keyof Plugin): (...args: unknown[]) => unknown {
  const value: unknown = plugin?.[name];
  const handler: unknown = get(value, "handler") ?? value;
  if (typeof handler !== "function") throw new TypeError(`no ${name} hook`);
  return (...args: unknown[]): unknown => Reflect.apply(handler, ctx, args);
}

const debug = vi.fn<(message: string) => void>();
const ctx = { warn: vi.fn<(message: string) => void>(), debug };

const filterMatches = (plugin: Plugin | undefined, file: string): boolean => {
  const list = get(get(get(get(plugin, "transform"), "filter"), "id"), "include");
  const include = Array.isArray(list) ? list.filter((re) => re instanceof RegExp) : [];
  return include.some((re) => re.test(file.replaceAll("\\", "/")));
};

describe("typedintl() hook filters: safety net", () => {
  it("stay broad, with a debug line, when a listed catalog would not pass them", async () => {
    const [main, json] = typedintl({ precompile: false });
    await hook(main, "config")({ root: fixture }, { command: "build", mode: "production" });
    expect(filterMatches(json, stray)).toBe(true);
    expect(filterMatches(main, path.join(fixture, "src/entry.ts"))).toBe(true);
    expect(filterMatches(json, path.join(fixture, "node_modules/x/en.json"))).toBe(true);
    const exclude = get(get(get(get(json, "transform"), "filter"), "id"), "exclude");
    expect(exclude).toBeInstanceOf(RegExp);
    expect(exclude instanceof RegExp && exclude.test("/app/node_modules/x/en.json")).toBe(true);
    await hook(main, "buildStart")();
    expect(debug.mock.calls[0]?.[0]).toContain(`the catalog ${stray} is outside`);
  });
});
