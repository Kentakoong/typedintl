import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { migrateCatalogObject } from "../../src/convert/migrate.js";
import { languageFile } from "../../src/convert/namespaces/catalogs.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";

const main = (namespace: string, words: unknown): string =>
  languageFile(words, { main: true, namespace, specifier: `#locales/${namespace}` });

const PAGE_SCRIPT_BASE = "{count, plural, =0 {{name}} other {{name} (#)}}";
const PAGE_SCRIPT_TARGET = "{count, plural, =0 {{name}} one {{name} (1)} other {{name} (#)}}";

/** The branch's JSON when it forked, and the TypeScript language files the target has since. */
const baseWords = {
  editor: {
    pageScript: PAGE_SCRIPT_BASE,
    save: "Save",
    preview: { title: "Preview", body: "Shown as it prints" },
  },
};

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- A few directories.
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

const git = (dir: string, args: string[]): string =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      ...args,
    ],
    { cwd: dir, encoding: "utf8" },
  );

async function put(dir: string, file: string, content: string): Promise<void> {
  await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await writeFile(path.join(dir, file), content);
}

/**
 * A repository whose commit tagged `base` holds the branch's JSON as it forked, and whose working
 * tree holds the branch's JSON now (`branch`) beside the target's language files.
 */
async function repository(branch: unknown): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-base-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  await put(dir, "old/en.json", JSON.stringify(baseWords, null, 2));
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "base"]);
  git(dir, ["tag", "base"]);
  await put(dir, "old/en.json", JSON.stringify(branch, null, 2));
  await put(
    dir,
    "package.json",
    JSON.stringify({ name: "app", imports: { "#locales/*": "./locales/*/en.ts" } }),
  );
  await put(
    dir,
    "typedintl.config.json",
    JSON.stringify({ locales: ["en", "de"], catalogs: "locales/{namespace}/{locale}.ts" }),
  );
  await put(
    dir,
    "locales/editor/en.ts",
    main("editor", {
      pageScript: PAGE_SCRIPT_TARGET,
      save: "Save",
      preview: { title: "Preview", body: "Shown as it prints" },
    }),
  );
  return dir;
}

function cli(dir: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io = {
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
    createProvider: () => createDiskSourceProvider(dir),
  };
  return { run: (args: string[]) => runCli(args, io), stdout, stderr };
}

const branchWords = {
  editor: {
    pageScript: PAGE_SCRIPT_BASE,
    save: "Save",
    download: "Download",
    share: { title: "Share", copy: "Copy the link" },
  },
};

const importArgs = ["import", "-f", "json", "--in", "old/en.json", "-l", "en"];

describe("import --base: only what the branch changed", () => {
  it("adds the branch's new keys and keeps the target's newer text", async () => {
    const dir = await repository(branchWords);
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(0);
    expect(stderr).toEqual([]);
    const written = await readFile(path.join(dir, "locales/editor/en.ts"), "utf8");
    expect(written).toContain(`pageScript: ${JSON.stringify(PAGE_SCRIPT_TARGET)}`);
    expect(written).toContain('download: "Download"');
    expect(written).toContain('copy: "Copy the link"');
    // Without --prune, keys the branch removed stay.
    expect(written).toContain('title: "Preview"');
  });

  it("removes the keys the branch removed with --prune", async () => {
    const dir = await repository(branchWords);
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const written = await readFile(path.join(dir, "locales/editor/en.ts"), "utf8");
    expect(written).not.toContain("preview");
    expect(written).not.toContain("Shown as it prints");
    expect(written).toContain(`pageScript: ${JSON.stringify(PAGE_SCRIPT_TARGET)}`);
    expect(written).toContain('download: "Download"');
    expect(written).toBe(
      main("editor", {
        pageScript: PAGE_SCRIPT_TARGET,
        save: "Save",
        download: "Download",
        share: { title: "Share", copy: "Copy the link" },
      }),
    );
  });

  it("lets the branch's own edit win over the target's", async () => {
    const dir = await repository({
      editor: { ...baseWords.editor, pageScript: "{count, plural, other {{name} ×#}}" },
    });
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(0);
    expect(await readFile(path.join(dir, "locales/editor/en.ts"), "utf8")).toContain(
      'pageScript: "{count, plural, other {{name} ×#}}"',
    );
  });

  it("removes a single key the branch removed, keeping its siblings", async () => {
    const dir = await repository({
      editor: { ...baseWords.editor, preview: { title: "Preview" } },
    });
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const written = await readFile(path.join(dir, "locales/editor/en.ts"), "utf8");
    expect(written).toContain('title: "Preview"');
    expect(written).not.toContain("Shown as it prints");
  });

  it("says when the branch changed nothing", async () => {
    const dir = await repository(baseWords);
    const { run, stdout } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(0);
    expect(stdout.join("\n")).toContain("changed nothing");
  });

  it("refuses --prune without --base", async () => {
    const dir = await repository(branchWords);
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--prune"])).toBe(2);
    expect(stderr.join("\n")).toContain("--prune works only with --base");
  });

  it("refuses a ref that is no revision, and one that reads as an option", async () => {
    const dir = await repository(branchWords);
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "no-such-ref"])).toBe(2);
    expect(await run([...importArgs, "--base", "--output=x"])).toBe(2);
    expect(stderr.join("\n")).toContain("no-such-ref");
  });
});

describe("migrate notes i18next context keys it does not convert", () => {
  it("names a context variant other than _male and _female, kept as a plain key", () => {
    const notes = new Set<string>();
    const migrated = migrateCatalogObject(
      { greeting: "Hi", greeting_formal: "Good day", friend: "A friend", friend_male: "He" },
      "i18next",
      notes,
    );
    expect(migrated["greeting_formal"]).toBe("Good day");
    const text = [...notes].join("\n");
    expect(text).toContain('"greeting_formal"');
    expect(text).toContain("_male and _female");
    expect(text).not.toContain('"friend_male"');
  });
});
