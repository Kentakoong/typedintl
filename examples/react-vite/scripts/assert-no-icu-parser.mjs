// Fails the build if the ICU message parser sneaks into the bundle (for example when the
// typedintl() Vite plugin is removed, or a catalog cannot be precompiled statically), or if a
// lazy locale chunk does not register the IR of its own messages.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dir = new URL("../dist/assets/", import.meta.url);
const files = readdirSync(dir).filter((name) => name.endsWith(".js"));
const MARKER = "EXPECT_ARGUMENT_CLOSING_BRACE"; // an error kind that only the parser contains
// String literals ("...", '...' or `...`), and whether `,[` follows: a template in the packed
// `registerCompiled([template, [message], …])` payload.
const LITERAL_RE = /(["'`])((?:(?!\1)[^\\]|\\.)*)\1(\s*,\s*\[)?/gu;
const ESCAPE_RE = /\\(x[\da-f]{2}|u\{[\da-f]+\}|u[\da-f]{4}|.)/giu;
const SIMPLE_ESCAPES = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" };
const decode = (body) =>
  body.replace(ESCAPE_RE, (_, esc) =>
    /^[xu]/iu.test(esc) && esc.length > 1
      ? String.fromCodePoint(Number.parseInt(esc.replace(/^[xu]\{?|\}$/giu, ""), 16))
      : (SIMPLE_ESCAPES[esc] ?? esc),
  );
let total = 0;
for (const name of files) {
  const source = readFileSync(new URL(name, dir));
  total += gzipSync(source).length;
  if (source.includes(MARKER)) {
    console.error(`ICU parser found in dist/assets/${name}`);
    process.exit(1);
  }
}

// The words of each locale are grouped by the code that uses them (`typedintl-<locale>-<hash>`):
// the shell's namespaces in one chunk, the lazy checkout's in another.
const chunks = files.filter((name) => name.startsWith("typedintl-de-"));
if (chunks.length < 2) {
  console.error(
    `Expected the "de" words in a shell chunk and a checkout chunk, got ${chunks.length}`,
  );
  process.exit(1);
}
for (const chunk of chunks) {
  const code = readFileSync(new URL(chunk, dir), "utf8");
  // The registration lists each template: every ICU value (`{` or `<`) must also be registered.
  const registered = new Set();
  const templates = [];
  for (const [, quote, body, packed] of code.matchAll(LITERAL_RE)) {
    const value = decode(body);
    if (packed !== undefined) registered.add(value);
    else if (/[{<]/u.test(value) && !(quote === "`" && body.includes("${"))) templates.push(value);
  }
  const missing = templates.find((template) => !registered.has(template));
  if (missing !== undefined) {
    console.error(`dist/assets/${chunk} does not register the IR of "${missing}"`);
    process.exit(1);
  }
}
console.log(
  `parser-free: ${files.length} JS chunks, ${(total / 1024).toFixed(1)} KB gzip in total; ` +
    `${chunks.length} "de" words chunks register their own IR`,
);
