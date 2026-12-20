// `pnpm test`, after `vite build`: asks the built server for a page and checks that its HTML
// carries a `<link rel="preload" as="fetch">` for each words file the page rendered with, in the
// page's locale, that each names a real file of the client build, that the browser bundle ships
// no hint code, and that the server's own code holds no words: it read them from those files.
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
const hrefs = [
  ...head.matchAll(/<link rel="preload" as="fetch" crossorigin="anonymous" href="([^"]+)"/giu),
].map((m) => m[1]);
assert.ok(hrefs.length > 0, "the page hints its words files");

const client = fileURLToPath(new URL("client/", dist));
const read = (href) => readFileSync(`${client}${href}`, "utf8");
for (const href of hrefs) read(href);

// The page renders `common` (the layout) and `checkout`: their German files, and no English one.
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

// The browser bundle gets the stub, not the helper. The helper builds `{ rel: "preload",
// as: "fetch", … }` objects; the server bundle, which holds it, shows that the pattern finds it.
const HELPER_RE = /rel:\s*"preload",\s*as:\s*"fetch"/u;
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

// `serverWords: "client"`: the page above was rendered with words the server read from the client
// build's files (`src/server.ts` tells it where they are). Its own code holds none, in any
// language, and the client's output holds no map of the build.
for (const words of ["Kartennummer", "Card number", "Sprache", "Lieferadresse"]) {
  assert.ok(
    !serverCode.some((code) => code.includes(words)),
    `the server's code holds no "${words}"`,
  );
}
assert.ok(html.includes("Kartennummer"), "the server rendered the checkout's German words");
assert.ok(!readdirSync(client).includes(".vite"), "the client's output holds no build map");
console.log(`preload hints: ${hrefs.length} words files hinted on /de/checkout, all real files`);
