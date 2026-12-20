import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ClientBuild } from "../../src/plugins/namespace-chunks.js";
import { missingFiles, missingFilesMessage } from "../../src/plugins/vite-output-check.js";
import { assetsBase, assetsBindingOf, isWorkersBuild } from "../../src/plugins/vite-workers.js";

// How a server build finds that it is a Worker and what its assets binding is called, and the
// check of the client's output at the end of a server build.

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A folder with `files` (path → text) in it. */
function folder(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "typedintl-server-words-"));
  dirs.push(dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

/** The fields of an environment the Workers check reads. */
const environment = (consumer: "client" | "server", conditions: string[]) => ({
  config: { consumer, resolve: { conditions } },
});

describe("a Workers build", () => {
  it("is a server environment that resolves the workerd condition", () => {
    // oxlint-disable typescript/no-unsafe-type-assertion -- The fields the check reads
    type Env = Parameters<typeof isWorkersBuild>[0];
    expect(isWorkersBuild(environment("server", ["workerd", "worker"]) as Env)).toBe(true);
    expect(isWorkersBuild(environment("server", ["node"]) as Env)).toBe(false);
    expect(isWorkersBuild(environment("client", ["workerd"]) as Env)).toBe(false);
    // oxlint-enable typescript/no-unsafe-type-assertion
  });

  it.each([
    [
      "wrangler.jsonc",
      '{\n  // assets\n  "assets": { "directory": "./dist", "binding": "STATIC" },\n}',
    ],
    ["wrangler.json", '{"name":"app","assets":{"binding":"STATIC","directory":"dist"}}'],
    ["wrangler.toml", 'name = "app"\n\n[assets]\ndirectory = "./dist"\nbinding = "STATIC"\n'],
    ["wrangler.toml", 'name = "app"\nassets = { directory = "./dist", binding = "STATIC" }\n'],
  ])("reads the assets binding of %s", async (file, text) => {
    const root = folder({ [file]: text });
    await expect(assetsBindingOf(root)).resolves.toEqual({
      name: "STATIC",
      config: path.join(root, file),
    });
  });

  it("finds no binding in a config that names none, and assumes ASSETS with no config", async () => {
    const root = folder({ "wrangler.jsonc": '{ "assets": { "directory": "./dist" } }' });
    await expect(assetsBindingOf(root)).resolves.toEqual({
      name: undefined,
      config: path.join(root, "wrangler.jsonc"),
    });
    // No Wrangler config (`cloudflare.config.ts`, or none): the usual name, which the end of the
    // build checks against the config the plugin resolved.
    const roots = [folder({}), folder({ "cloudflare.config.ts": "export default {};" })];
    await expect(Promise.all(roots.map((dir) => assetsBindingOf(dir)))).resolves.toEqual([
      { name: "ASSETS", config: undefined },
      { name: "ASSETS", config: undefined },
    ]);
  });

  it("asks the binding under the path of Vite's base, and / for a relative one", () => {
    expect(assetsBase("/")).toBe("/");
    expect(assetsBase("/app/")).toBe("/app/");
    expect(assetsBase("/app")).toBe("/app/");
    expect(assetsBase("https://cdn.example/app/")).toBe("/app/");
    expect(assetsBase("./")).toBe("/");
    expect(assetsBase("")).toBe("/");
  });
});

describe("the check of the client's output", () => {
  const built: ClientBuild = {
    words: {
      checkout: { stem: "assets/typedintl-*-1a2b3c4d", locales: ["en", "de"] },
      common: { stem: "assets/typedintl-*-1a2b3c4d", locales: ["en", "de"] },
    },
    chunks: {
      base: "/",
      files: [
        "assets/typedintl-de-1a2b3c4d.json",
        "assets/typedintl-en-1a2b3c4d.json",
        "assets/legacy-de.js",
        "https://cdn.example/assets/elsewhere.js",
      ],
      locales: {
        de: { checkout: [0], common: [0], legacy: [2, 3] },
        en: { checkout: [1], common: [1] },
      },
    },
  };

  it("finds nothing missing when every named file is there", async () => {
    const dir = folder({
      "assets/typedintl-de-1a2b3c4d.json": "{}",
      "assets/typedintl-en-1a2b3c4d.json": "{}",
      "assets/legacy-de.js": "",
    });
    await expect(missingFiles(dir, built)).resolves.toEqual([]);
  });

  it("finds a file under the path of the base, where an app moved its client output", async () => {
    const dir = folder({
      "app/assets/typedintl-de-1a2b3c4d.json": "{}",
      "app/assets/typedintl-en-1a2b3c4d.json": "{}",
      "app/assets/legacy-de.js": "",
    });
    await expect(missingFiles(dir, built, "/app/")).resolves.toEqual([]);
    await expect(missingFiles(dir, built)).resolves.toHaveLength(3);
  });

  it("names each missing file with its locale and namespaces, and never a URL", async () => {
    const dir = folder({ "assets/typedintl-en-1a2b3c4d.json": "{}" });
    const missing = await missingFiles(dir, built);
    expect(missing).toEqual([
      { file: "assets/legacy-de.js", locales: new Map([["de", ["legacy"]]]) },
      {
        file: "assets/typedintl-de-1a2b3c4d.json",
        locales: new Map([["de", ["checkout", "common"]]]),
      },
    ]);
    await expect(missingFiles(path.join(dir, "gone"), built)).resolves.toHaveLength(3);
  });

  it("says why: a step after this run's client build, or an older record", () => {
    const missing = [
      { file: "assets/typedintl-de-1a2b3c4d.json", locales: new Map([["de", ["checkout"]]]) },
    ];
    expect(missingFilesMessage(missing, { dir: "dist/client", source: undefined })).toBe(
      [
        "[typedintl] The client output dist/client has no file for 1 of the words files this " +
          "server build reads or hints (file, then locale: namespaces):",
        "  - assets/typedintl-de-1a2b3c4d.json (de: checkout)",
        "The client build of this run wrote them, and they were gone when the server build " +
          "ended: a later build into the same folder, or a step that moves or deletes files, " +
          "removed them. A server would fail to read them, or hint a URL that answers 404.",
      ].join("\n"),
    );
    const many = Array.from({ length: 12 }, (_, at) => ({
      file: `assets/f${at}.json`,
      locales: new Map([["en", ["x"]]]),
    }));
    const message = missingFilesMessage(many, {
      dir: "dist/client",
      source: "node_modules/.vite/typedintl/client-1.json",
    });
    expect(message).toContain("  - and 2 more");
    expect(message).toContain(
      "The record of the client build (node_modules/.vite/typedintl/client-1.json) is of an " +
        "earlier build than the folder holds",
    );
  });
});
