// Fails the build if the ICU message parser sneaks into the bundle (for example through an
// import of "typedintl/syntax/icu" instead of "typedintl/syntax/icu/runtime").
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dir = new URL("../dist/assets/", import.meta.url);
const files = readdirSync(dir).filter((name) => name.endsWith(".js"));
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
console.log(
  `parser-free: ${files.length} JS chunks, ${(total / 1024).toFixed(1)} KB gzip in total`,
);
