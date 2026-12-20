/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-return, typescript/no-unsafe-type-assertion -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
// Runs a built client bundle of the vite-ns-react fixture in a browser-like Node.js process (a
// jsdom window as the globals), apart from the server render, as a browser is:
//
//   node browser-run.mjs <bundle> <job.json>
//
// The job hydrates the server's HTML (`{ html, locale, page, state }`) and switches locales in a
// fresh instance (`switchLocales`). Prints `{ hydrated, switched, loaded }` as JSON: `loaded` is
// the words files the bundle fetched, up to the end of hydration.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * @typedef {object} Client - What the bundle's entry hands over on globalThis.
 * @property {(container: Element | null, locale: string, page: string, state: unknown) => Promise<unknown>} hydratePage - Hydrates the server's HTML.
 * @property {(locales: readonly string[]) => Promise<unknown>} switchLocales - Renders each locale in a fresh instance.
 */
/** @typedef {{ html: string, locale: string, page: string, state: unknown, switchLocales: string[] }} Job */
/** @typedef {new (html: string, options: object) => { window: Window & typeof globalThis }} JsdomClass */

const { JSDOM } = /** @type {{ JSDOM: JsdomClass }} */ (await import("jsdom"));
const [bundle = "", jobFile = ""] = process.argv.slice(2);
/** @type {Job} */
const job = JSON.parse(readFileSync(jobFile, "utf8"));
const dom = new JSDOM(`<!doctype html><html><body><div id="root">${job.html}</div></body></html>`, {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
// The window's globals that Node.js has no own copy of (`document`, `HTMLElement`, ...), its
// functions bound to it.
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key === "window") continue;
  Object.defineProperty(globalThis, key, {
    configurable: true,
    get: () => {
      /** @type {unknown} */
      const value = Reflect.get(dom.window, key);
      return typeof value === "function" && !/^[A-Z]/u.test(key) ? value.bind(dom.window) : value;
    },
  });
}
globalThis.window = dom.window;

// The bundle fetches its words files from beside its chunks: `file:` URLs here, which Node's
// `fetch` does not read. Answered from disk, as a web server would, and recorded.
/** @type {string[]} */
const fetched = [];
const fetchOverHttp = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith("file:")) return fetchOverHttp(input, init);
  const file = fileURLToPath(url);
  fetched.push(path.relative(path.dirname(bundle), file).replaceAll("\\", "/"));
  try {
    return Promise.resolve(
      new Response(readFileSync(file), { headers: { "content-type": "application/json" } }),
    );
  } catch {
    return Promise.resolve(new Response("", { status: 404 }));
  }
};

await import(pathToFileURL(bundle).href);
const client = /** @type {Client} */ (Reflect.get(globalThis, "typedintlClient"));
const hydrated = await client.hydratePage(
  document.querySelector("#root"),
  job.locale,
  job.page,
  job.state,
);
// What hydrating loaded: the words files the server recorded, before React ran.
const loaded = [...fetched];
const switched = await client.switchLocales(job.switchLocales);
process.stdout.write(JSON.stringify({ hydrated, switched, loaded }));
