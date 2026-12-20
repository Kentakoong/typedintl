// `pnpm test:workers`: the app built for Cloudflare Workers with `@cloudflare/vite-plugin`
// (`vite.workers.config.ts`), served by workerd as the plugin's preview runs it (Miniflare, with
// the client build as the Worker's `ASSETS`). `typedintl()` has no option and the Worker's entry no
// line about words: its script holds none, in any language, and each page renders its words, read
// from the assets binding. Built twice: at the root, and under the base path `/app/`, with the
// client build moved below it, as an app that serves under a base path deploys it.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readWordsWith, wordsFromDirectory } from "@typedintl/core/namespace";
import { createBuilder, preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const configFile = path.join(root, "vite.workers.config.ts");
const dist = path.join(root, "dist-workers");
const serverDir = path.join(dist, "server");
const clientDir = path.join(dist, "client");
const READER = Symbol.for("typedintl.wordsReader");

/** Every script of the Worker. */
const scripts = () =>
  readdirSync(serverDir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(path.join(serverDir, file), "utf8"));

/** Moves the client build below `base` (`dist-workers/client/app/…`), as the app deploys it. */
function moveBelow(base) {
  const moved = mkdtempSync(path.join(tmpdir(), "typedintl-workers-"));
  cpSync(clientDir, moved, { recursive: true });
  rmSync(clientDir, { recursive: true });
  cpSync(moved, path.join(clientDir, base), { recursive: true });
  rmSync(moved, { recursive: true });
  // The plugin's own file stays at the root of the assets.
  if (existsSync(path.join(clientDir, base, ".assetsignore"))) {
    cpSync(path.join(clientDir, base, ".assetsignore"), path.join(clientDir, ".assetsignore"));
  }
}

async function run(base) {
  process.env["WORKERS_BASE"] = base;
  const builder = await createBuilder({ configFile, logLevel: "warn" });
  await builder.buildApp();

  for (const words of ["Kartennummer", "Card number", "Sprache", "Lieferadresse"]) {
    assert.ok(!scripts().some((code) => code.includes(words)), `the script holds no "${words}"`);
  }
  // Nothing the build only needs for itself in the client's output.
  assert.ok(!existsSync(path.join(clientDir, ".vite")), "the client's output holds no build map");

  // The built Worker loads in Node too, with a reader of the app's own (an app's check of its
  // Worker does this): the Workers runtime is imported only when the Worker reads its assets.
  readWordsWith(wordsFromDirectory(clientDir));
  const { default: worker } = await import(
    `${new URL(`file://${path.join(serverDir, "index.js")}`).href}?base=${base}`
  );
  const inNode = await worker.fetch(
    new Request(`http://localhost${base}de/checkout`),
    {},
    {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    },
  );
  assert.ok((await inNode.text()).includes("Kartennummer"), "the Worker renders in Node");
  Reflect.deleteProperty(globalThis, READER);

  // The Worker asks its binding under the base path.
  assert.ok(
    scripts().some((code) => code.includes(`"ASSETS", ${JSON.stringify(base)})`)),
    `the Worker reads ASSETS under ${base}`,
  );
  // Under a base path, the files are stored only below it: a page that renders read them there.
  if (base !== "/") {
    moveBelow(base);
    const stored = readdirSync(clientDir, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".json"),
    );
    assert.ok(stored.length > 0, "the words files are stored");
    for (const file of stored) {
      assert.ok(file.startsWith(base.slice(1)), `${file} is stored below ${base}`);
    }
  }
  const server = await preview({
    configFile,
    logLevel: "warn",
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  try {
    const listening = server.resolvedUrls?.local[0];
    assert.ok(listening, "the preview listens");
    const origin = new URL(listening).origin;
    const page = async (pathname) => {
      const response = await fetch(`${origin}${pathname}`);
      const html = await response.text();
      assert.equal(response.status, 200, `${pathname}: ${html.slice(0, 500)}`);
      return html;
    };
    const checkout = await page(`${base}de/checkout`);
    assert.ok(checkout.includes("Kartennummer"), "the German checkout renders its words");
    assert.ok(!checkout.includes("Card number"), "and not the English ones");
    // Its head hints the German words files, under the base, each served there.
    const head = checkout.slice(0, checkout.indexOf("</head>"));
    const hrefs = [
      ...head.matchAll(/<link rel="preload" as="fetch" crossorigin="anonymous" href="([^"]+)"/giu),
    ].map((match) => match[1]);
    assert.ok(hrefs.length > 0, "the page hints its words files");
    for (const href of hrefs) {
      assert.ok(href.startsWith(`${base}assets/typedintl-de-`), `${href} is under ${base}`);
      const file = await fetch(`${origin}${href}`);
      assert.equal(file.status, 200, `${href} is served`);
      assert.ok(JSON.stringify(await file.json()).includes('"w"'), `${href} is a words file`);
    }
    const home = await page(`${base}en`);
    assert.ok(home.includes("Language"), "the English home renders its words");
    console.log(
      `workers (base ${base}): /de/checkout and /en rendered by workerd, ${hrefs.length} words files hinted`,
    );
  } finally {
    await server.close();
  }
}

await run("/");
await run("/app/");
