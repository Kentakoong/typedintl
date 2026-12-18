import { describe, expect, it } from "vitest";
import { inlineRuntimeIntoWords } from "../../src/plugins/vite-runtime.js";

// Rolldown's output for a words chunk that groups two namespaces: each is handed over as a module
// namespace object built by `__exportAll`, which lives in a runtime chunk of its own.

const RUNTIME_FILE = "assets/rolldown-runtime-abc.js";
const RUNTIME_CODE =
  "var e=Object.defineProperty,t=(t,n)=>{let r=Object.setPrototypeOf({},null);for(var i in t)e(r,i,{get:t[i],enumerable:!0});return n&1||e(r,Symbol.toStringTag,{value:`Module`}),n&2?r:Object.preventExtensions(r)};export{t};";
const WORDS_CODE =
  'import{t as e}from"./rolldown-runtime-abc.js";var t=e({default:()=>n}),n={title:`a`},r=e({default:()=>i}),i={title:`b`};export{t as n,r as t};\n//# sourceMappingURL=typedintl-de-1234abcd-x.js.map\n';

interface TestChunk {
  type: "chunk";
  moduleIds: string[];
  imports: string[];
  code: string;
}

const chunk = (moduleIds: string[], code: string, imports: string[] = []): TestChunk => ({
  type: "chunk",
  moduleIds,
  imports,
  code,
});

function bundle(extra: Record<string, TestChunk> = {}): Record<string, TestChunk> {
  return {
    [RUNTIME_FILE]: chunk(["\0rolldown/runtime.js"], RUNTIME_CODE),
    "assets/typedintl-de-1234abcd-x.js": chunk(
      ["/app/locales/de/a.ts?typedintl-words", "/app/locales/de/b.ts?typedintl-words"],
      WORDS_CODE,
      [RUNTIME_FILE],
    ),
    ...extra,
  };
}

/** Evaluates an ES module's code (no imports) and returns its exports. */
async function evaluate(code: string): Promise<{ readonly n: unknown; readonly t: unknown }> {
  const url = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
  const exports: unknown = await import(/* @vite-ignore */ url);
  if (typeof exports !== "object" || exports === null) throw new TypeError("not a module");
  return { n: Reflect.get(exports, "n"), t: Reflect.get(exports, "t") };
}

describe("inlineRuntimeIntoWords", () => {
  it("gives a words chunk its own copy of the runtime, and drops the runtime chunk", async () => {
    const output = bundle();
    inlineRuntimeIntoWords(output);
    const words = output["assets/typedintl-de-1234abcd-x.js"];
    expect(words?.imports).toEqual([]);
    expect(words?.code).not.toContain("import");
    expect(output[RUNTIME_FILE]).toBeUndefined();
    // Offsets are kept (the source map stays right), the source map comment stays last.
    expect(words?.code.indexOf("var t=e(")).toBe(WORDS_CODE.indexOf("var t=e("));
    expect(
      words?.code.trimEnd().endsWith("//# sourceMappingURL=typedintl-de-1234abcd-x.js.map"),
    ).toBe(true);
    const { n, t } = await evaluate(words?.code ?? "");
    expect(n).toMatchObject({ default: { title: "a" } });
    expect(t).toMatchObject({ default: { title: "b" } });
    expect(Object.prototype.toString.call(n)).toBe("[object Module]");
    expect(Object.isExtensible(n)).toBe(false);
  });

  it("leaves other chunks importing the runtime, and keeps it for them", () => {
    const output = bundle({
      "assets/page.js": chunk(["/app/page.ts"], 'import{t as e}from"./rolldown-runtime-abc.js";', [
        RUNTIME_FILE,
      ]),
    });
    inlineRuntimeIntoWords(output);
    expect(output["assets/page.js"]?.imports).toEqual([RUNTIME_FILE]);
    expect(output[RUNTIME_FILE]).toBeDefined();
    expect(output["assets/typedintl-de-1234abcd-x.js"]?.imports).toEqual([]);
  });

  it("leaves a runtime chunk of another shape alone", () => {
    const output = bundle();
    const runtime = output[RUNTIME_FILE];
    if (runtime !== undefined) runtime.code = `export default 1;${RUNTIME_CODE}`;
    inlineRuntimeIntoWords(output);
    expect(output["assets/typedintl-de-1234abcd-x.js"]?.code).toBe(WORDS_CODE);
    expect(output[RUNTIME_FILE]).toBeDefined();
  });
});
