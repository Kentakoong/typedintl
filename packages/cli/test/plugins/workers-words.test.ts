import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildApp,
  coreDist,
  filesMatching,
  filesWith,
  fixtureCopy,
} from "../helpers/namespace-build.js";

// A Workers-style server (workerd, through Miniflare): the Worker's script holds no words, and
// reads the client build's words files through its assets binding, once per isolate. workerd
// runs no `eval` and no `new Function`: a page that renders there shows the words reach it
// as data.

const TIMEOUT = 180_000;

/** The Worker: the app's page as text, and how often it has asked its assets for a file. */
const WORKER = `import { readWordsWith, wordsFromAssets } from "@typedintl/core/namespace";
import "./main";

interface Env {
  readonly ASSETS: { fetch(url: string): Promise<Response> };
}

let reads = 0;
let set = false;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!set) {
      set = true;
      readWordsWith(
        wordsFromAssets((url) => {
          reads++;
          return env.ASSETS.fetch(url);
        }),
      );
    }
    const [, locale, page] = new URL(request.url).pathname.split("/");
    try {
      const text = await globalThis.renderPage?.(locale as "de", page as "checkout");
      return new Response(text, { headers: { "x-reads": String(reads) } });
    } catch (error) {
      return new Response(String(error), { status: 500 });
    }
  },
};
`;

const running: Miniflare[] = [];
afterAll(async () => {
  await Promise.all(running.map((worker) => worker.dispose()));
});

// Not on Windows: what runs here is workerd and the reader, neither of which differs there, and
// its hosted runners start workerd slowly.
const skipped = !existsSync(coreDist) || process.platform === "win32";

describe.skipIf(skipped)("a Worker whose words are the client build's files", () => {
  it(
    "renders each language from the assets binding, reading a file once per isolate",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      writeFileSync(path.join(root, "src/worker.ts"), WORKER);
      const client = await buildApp(root, { name: "client" });
      const server = await buildApp(root, {
        name: "worker",
        ssr: true,
        bundled: true,
        entry: "src/worker.ts",
        plugin: { serverWords: "client", clientOutDir: path.relative(root, client.outDir) },
      });
      expect(server.warnings).toEqual([]);
      // The script: code only. The words are in the client's files, once.
      for (const phrase of ["Zur Kasse gehen", "Eckladen", "Your account", "Dein Konto"]) {
        expect(filesWith(server, phrase)).toEqual([]);
        expect(filesWith(client, phrase)).toHaveLength(1);
      }
      expect(filesMatching(server, /typedintl-|locales/u)).toEqual([]);

      const worker = new Miniflare({
        workers: [
          {
            config: {
              name: "app",
              compatibilityDate: "2026-01-01",
              // The script as a deploy uploads it: every module of the server build.
              manifest: {
                mainModule: "worker.js",
                modulesRoot: server.outDir,
                modules: Object.fromEntries(
                  [...server.files]
                    .filter(([name]) => name.endsWith(".js"))
                    .map(([name, contents]) => [name, { type: "esm" as const, contents }]),
                ),
              },
              env: { ASSETS: { type: "assets" } },
              assets: { directory: client.outDir, hasUserWorker: true },
            },
          },
        ],
      });
      running.push(worker);
      const page = async (url: string): Promise<{ text: string; reads: number }> => {
        const response = await worker.dispatchFetch(`http://localhost${url}`);
        expect(response.status).toBe(200);
        return {
          text: await response.text(),
          reads: Number(response.headers.get("x-reads")),
        };
      };

      // Two requests at once for a cold isolate: one read per file between them.
      const [first, second] = await Promise.all([page("/de/checkout"), page("/de/checkout")]);
      expect(first.text).toBe("Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen");
      expect(second.text).toBe(first.text);
      const cold = Math.max(first.reads, second.reads);
      // German and the fallback's, for the entry's group and the page's.
      expect(cold).toBe(4);
      // Warm: nothing is read again; another page reads its own files only.
      expect((await page("/de/checkout")).reads).toBe(cold);
      const account = await page("/en/account");
      expect(account.text).toBe("Hello Ada | Your account | Sign out");
      expect(account.reads).toBe(cold + 1);
    },
    TIMEOUT,
  );
});
