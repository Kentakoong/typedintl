// `pnpm test`, after `vite build`: asks the built server for a page and checks that its HTML
// carries a `<link rel="modulepreload">` for each words chunk the page rendered with, in the page's
// locale, that each names a real file of the client build, and that the browser bundle ships no
// hint code.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = new URL("../dist/", import.meta.url);
const { default: server } = await import(new URL("server/server.js", dist).href);

// The first request of the process: a component still waiting for its words has not recorded
// them when the hints render, so the route chunks' namespaces (from the build) hint them.
const response = await server.fetch(new Request("http://localhost/de/checkout"));
assert.equal(response.status, 200);
const html = await response.text();
const head = html.slice(0, html.indexOf("</head>"));
const hrefs = [...head.matchAll(/<link rel="modulepreload" href="([^"]+)"/gu)].map((m) => m[1]);

const client = fileURLToPath(new URL("client/", dist));
const read = (href) => readFileSync(`${client}${href}`, "utf8");
for (const href of hrefs) read(href);

// The page renders `common` (the layout) and `checkout`: their German chunks, and no English one.
const texts = hrefs.map((href) => read(href));
assert.ok(
  texts.some((code) => code.includes("Kartennummer")),
  "the de checkout chunk is hinted",
);
assert.ok(
  texts.some((code) => code.includes("Sprache")),
  "the de common chunk is hinted",
);
assert.ok(!texts.some((code) => code.includes("Card number")), "no en chunk is hinted");
assert.equal(new Set(hrefs).size, hrefs.length, "each chunk is hinted once");

// The home page hints its own namespaces, not the checkout's.
const home = await (await server.fetch(new Request("http://localhost/en"))).text();
assert.ok(!home.includes(hrefs.find((href) => read(href).includes("Kartennummer"))));

// The browser bundle gets the stub, not the helper. The helper builds `{ rel: "modulepreload",
// href }` objects; the server bundle, which holds it, shows that the pattern finds it.
const HELPER_RE = /rel:\s*"modulepreload",\s*href:/u;
const serverDir = fileURLToPath(new URL("server/", dist));
const serverCode = readdirSync(serverDir, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".js"))
  .map((file) => readFileSync(`${serverDir}${file}`, "utf8"));
assert.ok(
  serverCode.some((code) => HELPER_RE.test(code)),
  "the server bundle holds the helper",
);
for (const file of readdirSync(`${client}assets`)) {
  const code = readFileSync(`${client}assets/${file}`, "utf8");
  assert.ok(!HELPER_RE.test(code), `${file} holds no hint helper`);
}
console.log(`preload hints: ${hrefs.length} modulepreload links on /de/checkout, all real files`);
