// Fails the build if the ICU message parser sneaks into the bundle (for example when the
// typedintl() Vite plugin is removed, or a catalog cannot be precompiled statically), or if a
// words file does not hold the precompiled form of its own messages.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dir = new URL("../dist/assets/", import.meta.url);
const all = readdirSync(dir);
const files = all.filter((name) => name.endsWith(".js"));
const MARKER = "EXPECT_ARGUMENT_CLOSING_BRACE"; // an error kind that only the parser contains
let total = 0;
for (const name of files) {
  const source = readFileSync(new URL(name, dir));
  total += gzipSync(source).length;
  if (source.includes(MARKER)) {
    console.error(`ICU parser found in dist/assets/${name}`);
    process.exit(1);
  }
}

// The words of each locale are files, grouped by the code that uses them
// (`typedintl-<locale>-<group>.json`): the shell's namespaces in one, the lazy checkout's in another.
const words = all.filter((name) => /^typedintl-de-[\da-f]{8}\.json$/u.test(name));
if (words.length < 2) {
  console.error(`Expected the "de" words in a shell file and a checkout file, got ${words.length}`);
  process.exit(1);
}
// (The error messages stay a chunk of code per locale: their module wraps the words in a call.)
/** Every message of a words tree. */
const messagesOf = (value) => {
  if (typeof value === "string") return [value];
  return value !== null && typeof value === "object"
    ? Object.values(value).flatMap(messagesOf)
    : [];
};
for (const name of words) {
  const file = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  // Each namespace's packed payload lists its templates, by text or by their path in its words:
  // every ICU value (`{` or `<`) must be among them.
  const registered = new Set();
  for (const [payload, , id] of file.c ?? []) {
    for (let index = 0; index < payload.length; index += 2) {
      const template = payload[index];
      registered.add(
        Array.isArray(template) ? template.reduce((at, key) => at?.[key], file.w[id]) : template,
      );
    }
  }
  const missing = messagesOf(file.w).find(
    (message) => /[{<]/u.test(message) && !registered.has(message),
  );
  if (missing !== undefined) {
    console.error(`dist/assets/${name} does not hold the precompiled form of "${missing}"`);
    process.exit(1);
  }
}
console.log(
  `parser-free: ${files.length} JS chunks, ${(total / 1024).toFixed(1)} KB gzip in total; ` +
    `${words.length} "de" words files hold their own precompiled messages`,
);
