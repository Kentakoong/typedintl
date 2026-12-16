import { describe, expect, it } from "vitest";
import {
  createBoundedCache,
  formatPath,
  isObj,
  isSafeKey,
  isSafeTree,
  MAX_TREE_DEPTH,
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

    const t = { list: ["x", "y", "z"], nested: { keep: true, list: [1, 2] } };
    const src = { list: ["q"], nested: { list: [3] } };
    const merged = mergeObj(t, src);
    expect(merged).toEqual({ list: ["q"], nested: { keep: true, list: [3] } });
    expect(t).toEqual({ list: ["x", "y", "z"], nested: { keep: true, list: [1, 2] } });
    expect(src).toEqual({ list: ["q"], nested: { list: [3] } });
    expect(merged["list"]).not.toBe(src.list);
    expect(merged["nested"]).not.toBe(t.nested);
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
    // Own `constructor` / `prototype` data properties are readable; `__proto__` never is.
    expect(own({ constructor: "Builder", prototype: "Proto" }, "constructor")).toBe("Builder");
    expect(own({ constructor: "Builder", prototype: "Proto" }, "prototype")).toBe("Proto");
    expect(own(parseJsonObject('{"__proto__":"x"}'), "__proto__")).toBeUndefined();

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
    expect(cache.size).toBe(2);
    cache.set("a", 10);
    cache.set("d", 4);
    expect(cache.has("c")).toBe(false);
    expect(cache.get("a")).toBe(10);
    expect(cache.get("e", () => 5)).toBe(5);
    expect(cache.has("d")).toBe(false);

    const noop = createBoundedCache<number>(0);
    expect(noop.set("a", 1)).toBe(1);
    expect(noop.get("a")).toBeUndefined();
    expect(noop.get("a", () => 42)).toBe(42);
    expect(noop.size).toBe(0);
  });

  it("parses, formats, and remaps field paths while filtering unsafe segments", () => {
    expect(parseFieldPath("items[0].email")).toEqual(["items", 0, "email"]);
    expect(parseFieldPath("__proto__.polluted.constructor.prototype.email")).toEqual([]);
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

  it("parses a run of unclosed brackets in linear time", () => {
    // The old bracket pattern scanned to the end of the string from every unclosed `[`:
    // 100k of them took seconds.
    const huge = "[".repeat(200_000);
    let start = performance.now();
    expect(parseFieldPath(huge)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(500);

    // Within the length cap the pattern itself must stay linear.
    const capped = `a${"[".repeat(1000)}`;
    start = performance.now();
    expect(parseFieldPath(capped)).toEqual(["a"]);
    expect(performance.now() - start).toBeLessThan(250);
  });

  it("rejects paths over 1024 characters or 64 segments", () => {
    expect(parseFieldPath("a".repeat(1024))).toEqual(["a".repeat(1024)]);
    expect(parseFieldPath("a".repeat(1025))).toEqual([]);
    const segments = Array.from({ length: 64 }, (_, i) => `k${i}`);
    expect(parseFieldPath(segments.join("."))).toEqual(segments);
    expect(parseFieldPath([...segments, "x"].join("."))).toEqual([]);
    expect(parseFieldPath(segments)).toEqual(segments);
    expect(parseFieldPath([...segments, "x"])).toEqual([]);
  });

  it("rejects a quoted or dotted unsafe segment instead of keeping it", () => {
    expect(parseFieldPath('a["__proto__"]')).toEqual([]);
    expect(parseFieldPath("a['constructor']")).toEqual([]);
    expect(parseFieldPath('["__proto__.polluted"]')).toEqual([]);
    expect(parseFieldPath('["constructor.prototype.x"]')).toEqual([]);
    expect(parseFieldPath([{ key: "__proto__.polluted" }])).toEqual([]);
    expect(parseFieldPath(["a", "b[c]"])).toEqual([]);
    expect(parseFieldPath(['"quoted']).length).toBe(0);
    expect(remapPath('items["__proto__"].x', "dot")).toBe("");
    // Quotes around a safe bracket segment are removed.
    expect(parseFieldPath('items["email"]')).toEqual(["items", "email"]);
    expect(parseFieldPath("items['0'].email")).toEqual(["items", 0, "email"]);
  });
});

const chain = (depth: number): Record<string, unknown> => {
  let node: Record<string, unknown> = { leaf: "x" };
  for (let level = 0; level < depth; level++) node = { a: node };
  return node;
};

// Review finding 68-4: no unbounded recursion on loader results.
describe("isSafeTree / mergeObj depth and cycles", () => {
  it("treats a tree deeper than MAX_TREE_DEPTH (or cyclic) as unsafe, without overflowing", () => {
    expect(isSafeTree(chain(MAX_TREE_DEPTH))).toBe(true);
    expect(isSafeTree(chain(MAX_TREE_DEPTH + 1))).toBe(false);
    expect(isSafeTree(chain(20_000))).toBe(false);
    const cyclic: Record<string, unknown> = { ok: "OK" };
    cyclic["self"] = cyclic;
    cyclic["again"] = cyclic;
    expect(isSafeTree(cyclic)).toBe(false);
  });

  it("drops what nests past MAX_TREE_DEPTH and cuts cycles, without overflowing", () => {
    expect(mergeObj({}, chain(MAX_TREE_DEPTH))).toEqual(chain(MAX_TREE_DEPTH));
    let node: unknown = mergeObj({}, chain(20_000));
    let depth = 0;
    while (isObj(node) && isObj(node["a"])) {
      node = node["a"];
      depth++;
    }
    expect(depth).toBe(MAX_TREE_DEPTH);
    const cyclic: Record<string, unknown> = { ok: "OK", nested: { v: 1 } };
    cyclic["self"] = cyclic;
    cyclic["again"] = cyclic;
    expect(mergeObj({}, cyclic)).toEqual({ ok: "OK", nested: { v: 1 } });
  });
});
