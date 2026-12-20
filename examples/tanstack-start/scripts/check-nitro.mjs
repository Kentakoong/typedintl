// `pnpm test:nitro`, after `vite build --config vite.nitro.config.ts`: the app on Nitro's Node
// middleware. Nitro empties its output folder in its own build step; the client build, which the
// server reads its words from (`serverWords: "client"`), must come after that, so its words files
// are in `.output/public` when the build ends, and a page renders its words from them.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const output = new URL("../.output/", import.meta.url);
const assets = readdirSync(fileURLToPath(new URL("public/assets/", output)));
const words = assets.filter((file) => /^typedintl-(?:de|en)-[\da-f]{8}\.json$/u.test(file));
assert.ok(words.length > 0, "the client's words files are in Nitro's public folder");
assert.ok(
  assets.some((file) => file.endsWith(".js")),
  "and the client's code with them",
);

// The server reads `.output/public` from the working directory (see src/nitro-server.ts).
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const { middleware } = await import(new URL("server/index.mjs", output).href);
const server = createServer((request, response) => middleware(request, response));
await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
try {
  const address = server.address();
  assert.ok(address !== null && typeof address === "object", "the server listens");
  const response = await fetch(`http://127.0.0.1:${address.port}/de/checkout`);
  const html = await response.text();
  assert.equal(response.status, 200, html.slice(0, 500));
  assert.ok(html.includes("Kartennummer"), "the German checkout renders its words");
  console.log(`nitro: ${words.length} words files in .output/public, /de/checkout rendered`);
} finally {
  server.close();
}
