import { describe, expect, it } from "vitest";
import {
  createBoundedCache,
  formatPath,
  isObj,
  mergeObj,
  parseFieldPath,
  remapPath,
  str,
  toBracketPath,
  toDotPath,
} from "../src/index.js";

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

  it("evicts LRU entries cleanly in createBoundedCache", () => {
    const cache = createBoundedCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.has("b")).toBe(false);
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
  });

  it("parses, formats, and remaps field paths consistently", () => {
    expect(parseFieldPath("items[0].email")).toEqual(["items", 0, "email"]);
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
