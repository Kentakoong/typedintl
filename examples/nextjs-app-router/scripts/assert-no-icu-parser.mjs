// Fails the build if the ICU message parser reaches the client bundle: `withTypedintl` in
// next.config.ts aliases "@typedintl/core/syntax/icu" to its parser-free build and precompiles catalogs.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dir = new URL("../.next/static/chunks/", import.meta.url);
const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) =>
  name.endsWith(".js"),
);
const MARKER = "EXPECT_ARGUMENT_CLOSING_BRACE"; // an error kind that only the parser contains
const REGISTRY = "typedintl.icu.compiled"; // the precompiled-IR registry key
let total = 0;
let registry = false;
for (const name of files) {
  const source = readFileSync(new URL(name, dir));
  total += gzipSync(source).length;
  registry ||= source.includes(REGISTRY);
  if (source.includes(MARKER)) {
    console.error(`ICU parser found in .next/static/chunks/${name}`);
    process.exit(1);
  }
}
if (!registry) {
  console.error("No precompiled ICU registry in the client bundle: is withTypedintl applied?");
  process.exit(1);
}
console.log(
  `parser-free client: ${files.length} JS chunks, ${(total / 1024).toFixed(1)} KB gzip in total`,
);
