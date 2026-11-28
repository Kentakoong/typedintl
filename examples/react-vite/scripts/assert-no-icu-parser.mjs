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

// Each non-default locale namespace is its own chunk, named after its module (see glob()).
const namespaces = readdirSync(new URL("../src/i18n/locales/de/", import.meta.url))
  .filter((name) => name.endsWith(".ts"))
  .map((name) => name.replace(/\.ts$/u, ""));
const chunks = namespaces.flatMap((namespace) => {
  const found = files.filter((name) => name.startsWith(`${namespace}-`));
  if (found.length === 0) {
    console.error(`No lazy chunk for the "de" namespace "${namespace}" in dist/assets`);
    process.exit(1);
  }
  return found;
});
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
    `${chunks.length} lazy catalog chunks register their own IR`,
);
