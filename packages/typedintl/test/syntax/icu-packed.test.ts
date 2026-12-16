import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { ICU_PACKED_VERSION, packCompiled } from "../../src/syntax/icu/build/index.js";
import {
  ICUSyntaxError,
  parseICU,
  type IRMessage,
  type IRPart,
} from "../../src/syntax/icu/index.js";
import { decodePacked } from "../../src/syntax/icu/packed.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import {
  ICU_COMPILED_VERSION,
  hasCompiled,
  registerCompiled,
} from "../../src/syntax/icu/runtime/index.js";

/** Evaluate a `packCompiled` source the way a bundle would (in another realm, like real code). */
const evaluate = (source: string, scope: Record<string, unknown> = {}): unknown[] => {
  const value: unknown = runInNewContext(`(${source})`, scope);
  if (!Array.isArray(value)) throw new TypeError("not an array");
  return value;
};

/** Decode every packed pair of `source` against its key. */
const unpack = (source: string, scope?: Record<string, unknown>): Map<string, unknown> => {
  const pairs = evaluate(source, scope);
  const out = new Map<string, unknown>();
  for (let i = 0; i < pairs.length; i += 2) {
    const key = pairs[i];
    if (typeof key !== "string") throw new TypeError("key");
    out.set(key, decodePacked(key, pairs[i + 1]));
  }
  return out;
};

const nest = (depth: number): string => {
  let out = "deep";
  for (let i = 0; i < depth; i++) out = `{s${i}, select, a {${out}} other {x}}`;
  return out;
};

/** Templates that stress every packed token: run through the parser, then pack and unpack. */
const CORPUS = [
  "Hello {name}!",
  "{name}",
  "{a}{b}{c}",
  "{a} x {b} x",
  "Item #{n} costs #1",
  "{n, plural, =0 {none} one {# item} other {# items}}",
  "{n, plural, offset:1 =0 {Nobody} =1 {Only {host}} one {{host} and # other} other {{host} and # others}}",
  "{n, plural, offset:2 other {#}}",
  "{n, plural, other {## #'#' '#'#}}",
  "{n, plural, one {'{'#'}'} other {'' # ''}}",
  "{n, plural, other {{m, plural, one {# inner} other {# inners {k, select, a {#} other {no}}}}}}",
  "{g, select, male {He} female {She} other {They}} replied",
  "{g, select, a {} other {}}",
  "{k, select, toString {ts} valueOf {v} hasOwnProperty {h} other {ok}}",
  "{__proto__} {constructor} {toString}",
  "<constructor>x</constructor> <__proto__/>",
  "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
  "It''s '{literal}' for {name}, don't stop",
  "'<b>' is not a tag, '' alone, trailing '",
  "a '{b}' c '{' d '}' e {x}",
  "'{a}'{b}'{c}'",
  "Read the <link>{label}</link> or <b>skip <i>it</i></b><br/>",
  "<x-y>dash</x-y> <a_b>under</a_b> <p></p>",
  "<b>{n, plural, one {<i>#</i> one} other {<i>#</i> many}}</b>",
  "{amount, number}",
  "{amount, number, integer} {amount, number, percent} {amount, number, kg}",
  "{amount, number, ::currency/EUR}",
  "{ratio, number, ::percent .0}",
  "{views, number, ::compact-short}",
  "{v, number, ::scale/100}",
  "{v, number, ::percent scale/100}",
  "{v, number, ::sign-always .00}",
  "{v, number, ::unit/kilometer-per-hour unit-width-full-name}",
  "{d, date} {d, date, short} {d, date, full} {d, date, ::yyyyMMMd}",
  "{t, time} {t, time, medium} {t, time, ::Hm} {t, time, ::jmmss}",
  "{ name }  {  n ,  plural ,  one  { # }  other  { ## }  }",
  "line one\nline {two}\n\ttabbed {three}\r\n",
  "Grüße {name} — 你好 {n, plural, other {# 個}}",
  "🎉 {count, plural, one {# 🎈} other {# 🎈🎈}} 👩‍👩‍👧",
  "𝒳 {x} 𝒴 {y, select, 𝒵 {z} other {𝒲}}",
  "مرحبا {name}، لديك {n, plural, zero {لا شيء} one {واحد} other {#}}",
  "é combining {x} \u2028 sep \u2029 {y}",
  "\\ backslash {x} \\",
  "same same {x} same",
  nest(15),
] as const;

const PRNG_SEED = 0x5eed;

function* randomTemplates(count: number): Generator<string> {
  let seed = PRNG_SEED;
  const rand = (max: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % max;
  };
  const words = ["a", "b c", "🎈", "''", "'{x}'", " # ", "é", "<b>t</b>", "<br/>", "#", "x'y"];
  const gen = (depth: number, inPlural: boolean): string => {
    let out = "";
    const parts = 1 + rand(4);
    for (let i = 0; i < parts; i++) {
      const pick = rand(depth > 3 ? 2 : 7);
      if (pick === 0) out += words[rand(words.length)] ?? "";
      else if (pick === 1) out += `{v${rand(3)}}`;
      else if (pick === 2) out += inPlural ? "#" : "{n, number}";
      else if (pick === 3) {
        out += `{p${rand(3)}, plural, ${rand(2) === 0 ? "offset:1 " : ""}=0 {${gen(depth + 1, true)}} one {${gen(depth + 1, true)}} other {${gen(depth + 1, true)}}}`;
      } else if (pick === 4) {
        out += `{s${rand(3)}, select, a {${gen(depth + 1, inPlural)}} other {${gen(depth + 1, inPlural)}}}`;
      } else if (pick === 5) {
        const tag = rand(2);
        out += `<t${tag}>${gen(depth + 1, inPlural)}</t${rand(8) === 0 ? 1 - tag : tag}>`;
      } else
        out += `{o, selectordinal, one {${gen(depth + 1, true)}} other {${gen(depth + 1, true)}}}`;
    }
    return out;
  };
  for (let i = 0; i < count; i++) yield gen(0, false);
}

describe("packCompiled (@typedintl/core/syntax/icu/build)", () => {
  it("emits a compact array expression and the packed version", () => {
    const packed = packCompiled(["Hi {name}!"]);
    expect(packed).toEqual({ source: '["Hi {name}!",[0,["name"],9]]', version: 2, count: 1 });
    expect(ICU_PACKED_VERSION).toBe(2);
    expect(ICU_PACKED_VERSION).not.toBe(ICU_COMPILED_VERSION);
  });

  it("round-trips every corpus template to the parser's exact IR", () => {
    const decoded = unpack(packCompiled(CORPUS).source);
    expect(decoded.size).toBe(CORPUS.length);
    for (const template of CORPUS) {
      expect(decoded.get(template), `template ${template}`).toStrictEqual(parseICU(template).ir);
    }
  });

  it("shares name-only parts and meta between decoded messages, never parts lists or text", () => {
    const templates = [
      "Hi {name}!",
      "Bye {name}",
      "{n, plural, one {# file} other {# files}}",
      "{n, plural, other {# rows of {name}}}",
      "<b>{name}</b>",
      "<i>Bye</i>",
    ];
    const pairs = evaluate(packCompiled(templates).source);
    const decoded = new Map<string, IRMessage>();
    for (let index = 0; index < pairs.length; index += 2) {
      const key = pairs[index];
      if (typeof key !== "string") throw new TypeError("key");
      decoded.set(key, decodePacked(key, pairs[index + 1]));
    }
    const ir = (template: string): IRMessage => {
      const message = decoded.get(template);
      if (message === undefined) throw new Error(template);
      return message;
    };
    const find = (parts: readonly IRPart[], type: IRPart["type"]): IRPart | undefined => {
      for (const part of parts) {
        if (part.type === type) return part;
        let nested: readonly IRPart[] = [];
        if (part.type === "match") nested = Object.values(part.cases).flat();
        else if (part.type === "tag") nested = part.children;
        const found = find(nested, type);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    const parts = templates.map((template) => ir(template).parts);

    // One `{name}` part, at any depth, and one `#` part.
    const names = [0, 1, 3, 4].map((index) => find(parts[index] ?? [], "var"));
    expect(names[0]).toEqual({ type: "var", name: "name" });
    for (const part of names) expect(part).toBe(names[0]);
    expect(find(parts[2] ?? [], "pound")).toBe(find(parts[3] ?? [], "pound"));
    // One meta object per value.
    expect(ir("Hi {name}!").meta).toBe(ir("Bye {name}").meta);
    expect(ir("<b>{name}</b>").meta).toBe(ir("<i>Bye</i>").meta);
    expect(ir("<b>{name}</b>").meta).toEqual({ hasMarkup: true });
    expect(ir("Hi {name}!").meta).toEqual({ hasMarkup: false });
    // Parts lists and text stay per message.
    expect(new Set(parts).size).toBe(parts.length);
    expect(find(parts[1] ?? [], "text")).not.toBe(find(parts[5] ?? [], "text"));
    // Decoding again gives equal IR with the same shared parts.
    const again = decodePacked("Hi {name}!", pairs[1]);
    expect(again).toStrictEqual(ir("Hi {name}!"));
    expect(find(again.parts, "var")).toBe(names[0]);
  });

  it("round-trips every ICU template literal in the existing ICU test suites", () => {
    const templates = new Set<string>();
    for (const file of ["icu.test.ts", "icu-runtime.test.ts", "icu-precompiled.test.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      for (const [, body = ""] of source.matchAll(/"((?:[^"\\\n]|\\.)*)"/gu)) {
        let template: unknown;
        try {
          template = JSON.parse(`"${body}"`);
          if (typeof template === "string" && /[<{}'\\]/u.test(template)) parseICU(template);
          else continue;
        } catch {
          continue;
        }
        templates.add(template);
      }
    }
    expect(templates.size).toBeGreaterThan(40);
    const decoded = unpack(packCompiled(templates).source);
    for (const template of templates) {
      expect(decoded.get(template), `template ${template}`).toStrictEqual(parseICU(template).ir);
    }
  });

  it("round-trips randomly generated templates", () => {
    const templates: string[] = [];
    for (const template of randomTemplates(2000)) {
      try {
        parseICU(template);
        templates.push(template);
      } catch {
        // Unbalanced random tags are expected; only valid templates are packed.
      }
    }
    expect(templates.length).toBeGreaterThan(500);
    const decoded = unpack(packCompiled(templates).source);
    for (const template of templates) {
      expect(decoded.get(template), `template ${template}`).toStrictEqual(parseICU(template).ir);
    }
  });

  it("emits a ref instead of the template, keeps iteration order and drops duplicates", () => {
    const m = { a: "Hi {name}!", list: ["{n, plural, other {# x}}"], "b-c": "<b>x</b>" };
    const packed = packCompiled([
      { template: m.a, ref: "m.a" },
      { template: m.list[0] ?? "", ref: "m.list[0]" },
      { template: m["b-c"], ref: 'm["b-c"]', ir: parseICU(m["b-c"]).ir },
      m.a,
      "Plain {x}",
    ]);
    expect(packed.count).toBe(4);
    expect(packed.source.startsWith('[m.a,[0,["name"],9],m.list[0],')).toBe(true);
    expect(packed.source).not.toContain("Hi {name}");
    const decoded = unpack(packed.source, { m });
    expect([...decoded.keys()]).toEqual([m.a, m.list[0], m["b-c"], "Plain {x}"]);
    for (const [template, ir] of decoded) expect(ir).toStrictEqual(parseICU(template).ir);
  });

  it("rejects refs that are not plain accessor paths", () => {
    for (const ref of ["", "1a", "m;alert(1)", "m.a()", "m[a]", "m[01]", 'm["a"+b]', "m.a\n.b"]) {
      expect(() => packCompiled([{ template: "{x}", ref }]), `ref ${ref}`).toThrow(TypeError);
    }
  });

  it("throws ICUSyntaxError for an invalid template", () => {
    expect(() => packCompiled(["{n, plural, one {x}}"])).toThrow(ICUSyntaxError);
  });

  it("is several times smaller than verbose IR (gzip, synthetic catalog)", () => {
    const templates = Array.from(
      { length: 500 },
      (_, i) =>
        `Hello {name}, you have {count, plural, =0 {no messages} one {# message ${i}} other {# messages ${i}}} in <b>box ${i}</b>.`,
    );
    const verbose = JSON.stringify(
      Object.fromEntries(templates.map((template) => [template, parseICU(template).ir])),
    );
    const refs = templates.map((template, i) => ({ template, ref: `m.k${i}` }));
    const keyed = gz(packCompiled(templates).source);
    const referenced = gz(packCompiled(refs).source);
    expect(gz(verbose) / keyed).toBeGreaterThan(2);
    expect(gz(verbose) / referenced).toBeGreaterThan(5);
  });
});

const gz = (text: string): number => gzipSync(text).length;

const register = (templates: readonly string[]): void => {
  const { source, version } = packCompiled(templates);
  registerCompiled(evaluate(source), version);
};

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

describe("packed registrations", () => {
  it("decode lazily, once, on first lookup", () => {
    const template = "Lazy {who} <b>packed</b>";
    register([template]);
    const store: unknown = Reflect.get(globalThis, Symbol.for("typedintl.icu.compiled"));
    const bucket = (name: string): unknown =>
      isObject(store) ? Reflect.get(store, name) : undefined;
    expect(bucket(`p${ICU_PACKED_VERSION}`)).toBeInstanceOf(Map);
    const packedMap = bucket(`p${ICU_PACKED_VERSION}`);
    const irMap = bucket(String(ICU_COMPILED_VERSION));
    if (!(packedMap instanceof Map) || !(irMap instanceof Map)) throw new TypeError("buckets");
    expect(packedMap.has(template)).toBe(true);
    expect(irMap.has(template)).toBe(false);
    expect(hasCompiled(template)).toBe(true);
    expect(precompiled.icuSyntax.formatToParts?.(template, { who: "Ada" }, "en")).toEqual([
      { type: "text", value: "Lazy Ada " },
      { type: "tag", name: "b", children: [{ type: "text", value: "packed" }] },
    ]);
    expect(packedMap.has(template)).toBe(false);
    expect(irMap.get(template)).toStrictEqual(parseICU(template).ir);
  });

  it("lookups read a replaced store or bucket, never a stale one", () => {
    const key = Symbol.for("typedintl.icu.compiled");
    const template = "Bucket {who}";
    const format = (): unknown => precompiled.icuSyntax.format(template, { who: "Ada" }, "en");
    registerCompiled({ [template]: parseICU(template).ir }, ICU_COMPILED_VERSION);
    expect(format()).toBe("Bucket Ada");
    const store: unknown = Reflect.get(globalThis, key);
    if (!isObject(store)) throw new TypeError("store");
    const original: unknown = Reflect.get(store, String(ICU_COMPILED_VERSION));
    const replacement = new Map([[template, parseICU("Bucket {who}!").ir]]);
    Reflect.set(store, String(ICU_COMPILED_VERSION), replacement);
    expect(format()).toBe("Bucket Ada!");
    Reflect.set(globalThis, key, { ...store, [String(ICU_COMPILED_VERSION)]: new Map() });
    expect(format).toThrow(/not precompiled/u);
    Reflect.set(globalThis, key, store);
    Reflect.set(store, String(ICU_COMPILED_VERSION), original);
  });

  it("replace earlier verbose IR, and are replaced by later verbose IR", () => {
    const template = "Replace {x}";
    registerCompiled({ [template]: parseICU("Replace {x}!").ir }, ICU_COMPILED_VERSION);
    expect(precompiled.icuSyntax.format(template, { x: 1 }, "en")).toBe("Replace 1!");
    register([template]);
    expect(precompiled.icuSyntax.format(template, { x: 1 }, "en")).toBe("Replace 1");
    registerCompiled(evaluate(packCompiled([template]).source), ICU_PACKED_VERSION);
    registerCompiled({ [template]: parseICU("Replace {x}?").ir }, ICU_COMPILED_VERSION);
    expect(precompiled.icuSyntax.format(template, { x: 1 }, "en")).toBe("Replace 1?");
  });

  it("reject a mismatched version for each shape", () => {
    const template = "Wrong version {x}";
    const packed = evaluate(packCompiled([template]).source);
    expect(() => {
      registerCompiled(packed, ICU_PACKED_VERSION + 1);
    }).toThrow(
      `[typedintl] Precompiled ICU messages have packed format version ${ICU_PACKED_VERSION + 1}, but this typedintl runtime expects ${ICU_PACKED_VERSION}`,
    );
    expect(() => {
      registerCompiled({ [template]: parseICU(template).ir }, ICU_PACKED_VERSION);
    }).toThrow(`have IR version ${ICU_PACKED_VERSION}, but this typedintl runtime expects 1`);
    expect(hasCompiled(template)).toBe(false);
  });

  it("skip non-string keys and a dangling trailing key", () => {
    registerCompiled([42, [0], null, [0], "Dangling {x}"], ICU_PACKED_VERSION);
    expect(hasCompiled("42")).toBe(false);
    expect(hasCompiled("Dangling {x}")).toBe(false);
  });

  it("turn a malformed payload into a format-error fallback, never a throw from t()", () => {
    const deep: unknown[] = [];
    let cursor = deep;
    for (let i = 0; i < 200; i++) {
      const next: unknown[] = [];
      cursor.push([8, "b", next]);
      cursor = next;
    }
    const sparse: unknown[] = [];
    sparse[2] = 0;
    // Shared sub-arrays (a DAG) would be exponential without the work budget; cycles never end.
    let shared: unknown[] = ["x"];
    for (let i = 0; i < 60; i++) shared = [8, "b", shared, shared, shared];
    const cyclic: unknown[] = [8, "b"];
    cyclic.push(cyclic);
    const malformed: readonly unknown[] = [
      null,
      {},
      "text",
      [-1],
      [1.5],
      [Number.NaN],
      [1000],
      [0, -1000],
      [[]],
      [[99, "x"]],
      [[8]],
      [[1, "n", "one"]],
      [[1, "n", Number.POSITIVE_INFINITY, "other", [0]]],
      [[[1], "n", "other", [0]]],
      [[5, "n", ["style", {}]]],
      [[5, "n", ["style", "percent"], 7]],
      [[6, "d", 3]],
      [[2, "s", 5, [0]]],
      [deep],
      sparse,
      [Number.NaN, -1],
      [Number.POSITIVE_INFINITY],
      [0.5],
      [shared],
      [cyclic],
    ];
    const events: { reason?: string | undefined; error?: unknown }[] = [];
    malformed.forEach((data, i) => {
      const template = `Malformed ${i} {x}`;
      registerCompiled([template, data], ICU_PACKED_VERSION);
      const intl = createIntl({
        defaultLocale: "en",
        locales: { en: { msg: template }, de: {} },
        syntax: precompiled.icuSyntax,
        onMissing: (event) => {
          events.push(event);
        },
      });
      expect(() => intl.t("msg", { x: 1 }), `malformed case ${i}`).not.toThrow();
      expect(intl.t("msg", { x: 1 })).toBe("msg");
    });
    const formatErrors = events.filter((event) => event.reason === "format-error");
    expect(formatErrors.length).toBe(malformed.length * 2);
    for (const event of formatErrors) {
      expect(String(event.error)).toContain("[typedintl] Malformed precompiled ICU message");
    }
  });

  it("cannot pollute prototypes through keys, case names or options", () => {
    const pairs = [
      "__proto__",
      [0],
      "constructor",
      [0],
      "{k}",
      [[2, "k", "__proto__", ["polluted"], "constructor", ["c"], "other", ["ok"]]],
      "{n, number}",
      [[5, "n", ["__proto__", "polluted", "constructor", "x", "style", "percent"]]],
    ];
    registerCompiled(pairs, ICU_PACKED_VERSION);
    expect(hasCompiled("__proto__")).toBe(true);
    expect(precompiled.icuSyntax.format("{k}", { k: "__proto__" }, "en")).toBe("ok");
    expect(precompiled.icuSyntax.format("{k}", { k: "constructor" }, "en")).toBe("ok");
    expect(precompiled.icuSyntax.format("{n, number}", { n: 0.5 }, "en")).toBe("50%");
    const decoded = decodePacked("{k}", pairs[5]);
    const [match] = decoded.parts;
    if (match?.type !== "match") throw new TypeError("match");
    expect(Object.getPrototypeOf(match.cases)).toBe(Object.prototype);
    expect(Object.keys(match.cases)).toEqual(["other"]);
    expect(Reflect.get({}, "polluted")).toBeUndefined();
    expect(Reflect.get(Object.prototype, "0")).toBeUndefined();
  });
});
