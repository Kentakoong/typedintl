// `pnpm test:workers`, after `vite build --config vite.workers.config.ts`: the app built for
// Cloudflare Workers with `@cloudflare/vite-plugin`, served by workerd as the plugin's preview
// runs it (Miniflare, with the client build as the Worker's `ASSETS`). `typedintl()` has no
// option and the Worker's entry no line about words: its script holds none, in any language, and
// each page renders its words, read from the assets binding.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { preview } from "vite";

const dist = fileURLToPath(new URL("../dist-workers/", import.meta.url));
const serverDir = `${dist}server/`;
const clientDir = `${dist}client/`;
const scripts = readdirSync(serverDir, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".js"))
  .map((file) => readFileSync(`${serverDir}${file}`, "utf8"));
for (const words of ["Kartennummer", "Card number", "Sprache", "Lieferadresse"]) {
  assert.ok(
    !scripts.some((code) => code.includes(words)),
    `the Worker's script holds no "${words}"`,
  );
}
assert.ok(
  scripts.some((code) => code.includes('"cloudflare:workers"')),
  "the Worker reads its words through its bindings",
);
// Only what the browser loads (and the plugin's own `.assetsignore`): no record of the build.
assert.ok(!existsSync(`${clientDir}.vite`), "the client's output holds no build map");

const server = await preview({
  configFile: fileURLToPath(new URL("../vite.workers.config.ts", import.meta.url)),
  logLevel: "warn",
  preview: { host: "127.0.0.1", port: 0, open: false },
});
try {
  const origin = server.resolvedUrls?.local[0]?.replace(/\/$/u, "");
  assert.ok(origin, "the preview listens");
  const page = async (path) => {
    const response = await fetch(`${origin}${path}`);
    const html = await response.text();
    assert.equal(response.status, 200, `${path}: ${html.slice(0, 500)}`);
    return html;
  };
  const checkout = await page("/de/checkout");
  assert.ok(checkout.includes("Kartennummer"), "the German checkout renders its words");
  assert.ok(!checkout.includes("Card number"), "and not the English ones");
  // Its head hints the German words files, each a real file of the client build.
  const head = checkout.slice(0, checkout.indexOf("</head>"));
  const hrefs = [
    ...head.matchAll(/<link rel="preload" as="fetch" crossorigin="anonymous" href="([^"]+)"/giu),
  ].map((match) => match[1]);
  assert.ok(hrefs.length > 0, "the page hints its words files");
  for (const href of hrefs) assert.ok(existsSync(`${clientDir}${href.replace(/^\//u, "")}`), href);
  const home = await page("/en");
  assert.ok(home.includes("Language"), "the English home renders its words");
  console.log(
    `workers: /de/checkout and /en rendered by workerd, ${hrefs.length} words files hinted`,
  );
} finally {
  await server.close();
}
