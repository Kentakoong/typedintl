/** The public catalog reader: `loadCatalogs` for a project or a workspace, and `readIcu`. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadCatalogs, readIcu } from "../../src/index.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function onDisk(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "typedintl-catalog-api-"));
  temps.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

describe("loadCatalogs", () => {
  it("flattens a project's catalogs to one message per key and locale", async () => {
    const { projects, messages, errors } = await loadCatalogs({
      sources: createMemorySourceProvider({
        ".typedintlrc.json": JSON.stringify({ catalogs: "locales/{locale}/{namespace}.json" }),
        "locales/en/home.json": JSON.stringify({ title: "Home", nav: { back: "Back" } }),
        "locales/de/home.json": JSON.stringify({ title: "Start" }),
        "locales/de/broken.json": "{",
      }),
    });
    expect(projects).toEqual([
      { dir: ".", defaultLocale: "en", locales: ["de", "en"], syntax: "icu" },
    ]);
    expect(
      messages.map((m) => `${m.locale} ${m.namespace} ${m.key}=${m.message} @${m.file}:${m.line}`),
    ).toEqual([
      "de home home.title=Start @locales/de/home.json:1",
      "en home home.title=Home @locales/en/home.json:1",
      "en home home.nav.back=Back @locales/en/home.json:1",
    ]);
    expect(errors.map((error) => error.file)).toEqual(["locales/de/broken.json"]);
  });

  it("reads every package of a workspace once, a shared catalog for its own package", async () => {
    const root = onDisk({
      "package.json": JSON.stringify({ name: "root", private: true }),
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*\n",
      "apps/web/package.json": JSON.stringify({ name: "web" }),
      "apps/web/typedintl.config.json": JSON.stringify({ locales: ["en", "th"] }),
      "apps/web/locales/en.json": JSON.stringify({ hi: "Hi" }),
      "apps/web/locales/th.json": JSON.stringify({ hi: "สวัสดี" }),
      "packages/ui/package.json": JSON.stringify({ name: "ui" }),
      "packages/ui/typedintl.config.ts": 'export default { locales: ["en"], syntax: "icu" };\n',
      "packages/ui/locales/en.json": JSON.stringify({ ok: "OK" }),
      "packages/none/package.json": JSON.stringify({ name: "none" }),
    });
    const { projects, messages } = await loadCatalogs({ cwd: root, workspace: true });
    expect(projects.map((project) => project.dir)).toEqual(["apps/web", "packages/ui"]);
    expect(messages.map((m) => `${m.project} ${m.locale} ${m.key} ${m.file}`)).toEqual([
      "apps/web en hi apps/web/locales/en.json",
      "apps/web th hi apps/web/locales/th.json",
      "packages/ui en ok packages/ui/locales/en.json",
    ]);
    const only = await loadCatalogs({ cwd: root, workspace: true, packages: ["packages/ui"] });
    expect(only.messages.map((m) => m.key)).toEqual(["ok"]);
  });

  it("throws on an invalid config", async () => {
    await expect(
      loadCatalogs({
        sources: createMemorySourceProvider({ ".typedintlrc.json": '{ "nope": 1 }' }),
      }),
    ).rejects.toThrow('unknown key "nope"');
  });
});

describe("readIcu", () => {
  it("reads the arguments, params, tags and visible text", () => {
    const reading = readIcu(
      "Hi <b>{name}</b>, {n, plural, one {# item} other {# items}} on {d, date, short}",
    );
    expect(reading.args).toEqual([
      { name: "name", kind: "plain" },
      { name: "n", kind: "plural" },
      { name: "d", kind: "date", style: "short" },
    ]);
    expect(reading.params).toEqual(["name", "n", "d"]);
    expect(reading.tags).toEqual(["b"]);
    expect(reading.text).toBe("Hi ,  on\nitem\nitems");
    expect(reading.ast.length).toBeGreaterThan(0);
  });

  it("throws a SyntaxError on invalid ICU", () => {
    expect(() => readIcu("{n, plural, one {x}")).toThrow(SyntaxError);
  });
});
