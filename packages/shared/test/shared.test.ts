import { describe, expect, it } from "vitest";
import {
  createBoundedCache,
  formatPath,
  isObj,
  isSafeKey,
  mergeObj,
  own,
  parseFieldPath,
  remapPath,
  safeSet,
  str,
  toBracketPath,
  toDotPath,
} from "../src/index.js";

function parseJsonObject(json: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(json);
  if (!isObj(parsed)) throw new Error("expected object payload");
  return parsed;
}

describe("@typedintl/shared", () => {
  it("guards plain objects/strings and merges catalogs immutably at nested levels", () => {
    expect(isObj({ a: 1 })).toBe(true);
    expect(isObj(null)).toBe(false);
    expect(isObj([])).toBe(false);
    expect(str("ok")).toBe("ok");
    expect(str(42)).toBeUndefined();

    expect(mergeObj({ a: { x: 1 }, b: 2 }, { a: { y: 3 } })).toEqual({
      a: { x: 1, y: 3 },
      b: 2,
    });
  });

  it("blocks prototype pollution and prototype property leakage in object helpers", () => {
    expect(isSafeKey("__proto__")).toBe(false);
    expect(isSafeKey("constructor")).toBe(false);
    expect(isSafeKey("prototype")).toBe(false);
    expect(isSafeKey("normalKey")).toBe(true);

    const obj: Record<string, unknown> = { a: 1 };
    expect(own(obj, "a")).toBe(1);
    expect(own(obj, "toString")).toBeUndefined();
    expect(own(obj, "constructor")).toBeUndefined();

    const rawPayload = parseJsonObject(
      '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"a":{"y":2}}',
    );
    const merged = mergeObj({ a: { x: 1 } }, rawPayload);
    expect(merged).toEqual({ a: { x: 1, y: 2 } });
    const probe: Record<string, unknown> = {};
    expect(probe["polluted"]).toBeUndefined();
    expect(probe["polluted2"]).toBeUndefined();

    const target: Record<string, unknown> = {};
    expect(safeSet(target, ["__proto__", "polluted"], "bad")).toBe(false);
    expect(safeSet(target, ["constructor", "prototype", "polluted"], "bad")).toBe(false);
    expect(safeSet(target, ["nested", "key"], "ok")).toBe(true);
    expect(target).toEqual({ nested: { key: "ok" } });
    expect(probe["polluted"]).toBeUndefined();
  });

  it("evicts LRU entries cleanly in createBoundedCache and handles maxSize <= 0", () => {
    const cache = createBoundedCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.has("b")).toBe(false);
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);

    const noop = createBoundedCache<number>(0);
    expect(noop.set("a", 1)).toBe(1);
    expect(noop.get("a")).toBeUndefined();
    expect(noop.get("a", () => 42)).toBe(42);
    expect(noop.size).toBe(0);
  });

  it("parses, formats, and remaps field paths while filtering unsafe segments", () => {
    expect(parseFieldPath("items[0].email")).toEqual(["items", 0, "email"]);
    expect(parseFieldPath("__proto__.polluted.constructor.prototype.email")).toEqual([
      "polluted",
      "email",
    ]);
    expect(parseFieldPath([{ key: "items" }, { key: 0 }, { key: "email" }])).toEqual([
      "items",
      0,
      "email",
    ]);
    expect(toDotPath(["items", 0, "email"])).toBe("items.0.email");
    expect(toBracketPath(["items", 0, "email"])).toBe("items[0].email");
    expect(formatPath("items.0.email", "bracket")).toBe("items[0].email");
    expect(remapPath("items[0].email", "dot", { "items[0].email": "users[0].mail" })).toBe(
      "users.0.mail",
    );
  });
});
