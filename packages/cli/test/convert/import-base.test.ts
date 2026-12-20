import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { parseBase, sinceBase } from "../../src/convert/base-words.js";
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
async function repository(
  branch: unknown,
  options: { readonly base?: unknown; readonly files?: Record<string, string> } = {},
): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-base-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  await put(dir, "old/en.json", JSON.stringify(options.base ?? baseWords, null, 2));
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
  for (const [file, content] of Object.entries(options.files ?? {})) {
    // oxlint-disable-next-line no-await-in-loop -- A few files.
    await put(dir, file, content);
  }
  return dir;
}

const read = (dir: string, file = "locales/editor/en.ts"): Promise<string> =>
  readFile(path.join(dir, file), "utf8");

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

  it("lets the branch's own edit win over the target's with --on-conflict theirs", async () => {
    const dir = await repository({
      editor: { ...baseWords.editor, pageScript: "{count, plural, other {{name} ×#}}" },
    });
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "theirs"])).toBe(0);
    expect(await readFile(path.join(dir, "locales/editor/en.ts"), "utf8")).toContain(
      'pageScript: "{count, plural, other {{name} ×#}}"',
    );
  });

  it("removes a single key the branch removed, keeping its siblings", async () => {
    const dir = await repository({
      editor: { ...baseWords.editor, preview: { title: "Preview" } },
    });
    const { run, stdout } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const written = await readFile(path.join(dir, "locales/editor/en.ts"), "utf8");
    expect(written).toContain('title: "Preview"');
    expect(written).not.toContain("Shown as it prints");
    expect(stdout.join("\n")).toContain("Removed 1 key: editor.preview.body.");
  });

  it("says when there is nothing to do", async () => {
    const dir = await repository(baseWords);
    const { run, stdout } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(0);
    expect(stdout.join("\n")).toContain("Nothing to do");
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
    expect(await run([...importArgs, "--base=--output=x"])).toBe(2);
    const text = stderr.join("\n");
    expect(text).toContain("no-such-ref");
    expect(text).toContain("shallow");
    expect(text).toContain('"--output=x"');
  });
});

const TARGET_ROW = [
  'import { defineMessages } from "@typedintl/core";',
  "",
  "export default defineMessages({",
  '  save: "Save",',
  "",
  "  // Shown in the print dialog.",
  '  preview: { title: "Preview", body: "Shown as it prints" },',
  '  row: { a: "A", b: "B", c: "C" },',
  "});",
  "",
].join("\n");

/** A language file whose `preview` object spreads `spread`, given the `consts` it reads. */
const spreadFile = (spread: string, consts: string): string =>
  [
    'import { defineMessages } from "@typedintl/core";',
    "",
    consts,
    "",
    "const en = {",
    `  pageScript: ${JSON.stringify(PAGE_SCRIPT_TARGET)},`,
    '  save: "Save",',
    `  preview: { ${spread}, title: "Preview", body: "Shown as it prints" },`,
    "};",
    "",
    "export default defineMessages(en);",
    "",
  ].join("\n");

describe("import --base --prune, review fixes", () => {
  it("removes neighbouring keys on one line into source that parses", async () => {
    const base = {
      editor: { save: "Save", preview: baseWords.editor.preview, row: { a: "A", b: "B", c: "C" } },
    };
    const dir = await repository(
      { editor: { save: "Save", preview: baseWords.editor.preview, row: { a: "A" } } },
      { base, files: { "locales/editor/en.ts": TARGET_ROW } },
    );
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    expect(await read(dir)).toBe(
      TARGET_ROW.replace('row: { a: "A", b: "B", c: "C" }', 'row: { a: "A" }'),
    );
  });

  it("removes a key with its leading comment and the blank line before it", async () => {
    const base = {
      editor: { save: "Save", preview: baseWords.editor.preview, row: { a: "A", b: "B", c: "C" } },
    };
    const dir = await repository(
      { editor: { save: "Save", row: { a: "A", b: "B", c: "C" } } },
      { base, files: { "locales/editor/en.ts": TARGET_ROW } },
    );
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    expect(await read(dir)).toBe(
      TARGET_ROW.replace(
        '\n  // Shown in the print dialog.\n  preview: { title: "Preview", body: "Shown as it prints" },\n',
        "\n",
      ).replace('  save: "Save",\n\n', '  save: "Save",\n'),
    );
  });

  it("keeps, and reports, keys the target added under an object the branch removed", async () => {
    const dir = await repository(branchWords, {
      files: {
        "locales/editor/en.ts": main("editor", {
          pageScript: PAGE_SCRIPT_TARGET,
          save: "Save",
          preview: { title: "Preview", body: "Shown as it prints", hint: "Ctrl+P" },
        }),
      },
    });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const written = await read(dir);
    expect(written).toContain('hint: "Ctrl+P"');
    expect(written).not.toContain("Shown as it prints");
    expect(stderr.join("\n")).toContain("editor.preview.hint");
  });

  it("refuses a key the target and the branch both changed, writing nothing", async () => {
    const dir = await repository(
      { editor: { ...baseWords.editor, save: "Save now" } },
      {
        files: {
          "locales/editor/en.ts": main("editor", { ...baseWords.editor, save: "Save it" }),
        },
      },
    );
    const before = await read(dir);
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(2);
    expect(stderr.join("\n")).toContain("editor.save");
    expect(stderr.join("\n")).toContain("--on-conflict");
    expect(await read(dir)).toBe(before);
  });

  it("keeps the target's text with --on-conflict ours, with a warning", async () => {
    const dir = await repository(
      { editor: { ...baseWords.editor, save: "Save now" } },
      {
        files: {
          "locales/editor/en.ts": main("editor", { ...baseWords.editor, save: "Save it" }),
        },
      },
    );
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "ours"])).toBe(0);
    expect(await read(dir)).toContain('save: "Save it"');
    expect(stderr.join("\n")).toContain("editor.save");
  });

  it("refuses to prune a key whose text the target changed", async () => {
    const dir = await repository(branchWords, {
      files: {
        "locales/editor/en.ts": main("editor", {
          ...baseWords.editor,
          pageScript: PAGE_SCRIPT_TARGET,
          preview: { title: "Preview", body: "Shown as it is printed" },
        }),
      },
    });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(2);
    expect(stderr.join("\n")).toContain("editor.preview.body");
  });

  it("refuses to prune a key a spread in its object supplies, or may supply", async () => {
    // The branch removed preview.body only.
    const branch = { editor: { ...baseWords.editor, preview: { title: "Preview" } } };
    const cases = [
      ["...shared", 'const shared = { body: "Shared text" };'],
      ["...more", 'import { more } from "./more";'],
    ] as const;
    for (const [spread, consts] of cases) {
      const before = spreadFile(spread, consts);
      // oxlint-disable-next-line no-await-in-loop -- Two repositories.
      const dir = await repository(branch, { files: { "locales/editor/en.ts": before } });
      const { run, stderr } = cli(dir);
      // oxlint-disable-next-line no-await-in-loop -- Two repositories.
      expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(2);
      expect(stderr.join("\n")).toContain(
        'Cannot remove "preview.body" from locales/editor/en.ts: a spread in its object supplies it (or may), so removing the written key would leave the spread\'s value.',
      );
      // oxlint-disable-next-line no-await-in-loop -- Two repositories.
      expect(await read(dir)).toBe(before);
    }
    // A spread whose keys are read and lack it is no reason to keep it.
    const other = spreadFile("...shared", 'const shared = { hint: "Hint" };');
    const dir = await repository(branch, { files: { "locales/editor/en.ts": other } });
    expect(await cli(dir).run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    expect(await read(dir)).not.toContain("Shown as it prints");
    expect(await read(dir)).toContain("...shared");
  });

  it("the prune refusal's advice works: remove the key and what supplies it, then import again", async () => {
    const branch = { editor: { ...baseWords.editor, preview: { title: "Preview" } } };
    const before = spreadFile("...shared", 'const shared = { body: "Shared text" };');
    const dir = await repository(branch, { files: { "locales/editor/en.ts": before } });
    const { run, stderr } = cli(dir);
    const args = [...importArgs, "--base", "base", "--prune"];
    expect(await run(args)).toBe(2);
    const refusal = stderr.at(-1) ?? "";
    expect(refusal).toContain(
      "Remove the key from what the spread supplies (and from the object, if written there), then import again.",
    );
    // Follow it: the written key goes, and so does the spread's.
    const after = before
      .replace('const shared = { body: "Shared text" };', "const shared = {};")
      .replace(', body: "Shown as it prints"', "");
    await put(dir, "locales/editor/en.ts", after);
    expect(await run(args)).toBe(0);
    expect(await read(dir)).toBe(after);
  });

  it("takes a list both sides changed as one conflict, and the branch's list whole with theirs", async () => {
    const base = { editor: { ...baseWords.editor, steps: ["a", "b", "c"] } };
    const dir = await repository(
      { editor: { ...base.editor, steps: ["a", "x", "C"] } },
      {
        base,
        files: {
          "locales/editor/en.ts": main("editor", { ...base.editor, steps: ["A", "b", "c", "d"] }),
        },
      },
    );
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(2);
    expect(stderr.join("\n")).toContain("1 key changed both");
    expect(stderr.join("\n")).toContain("editor.steps");
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "theirs"])).toBe(0);
    expect(await read(dir)).toContain('steps: [\n    "a",\n    "x",\n    "C"\n  ]');
  });

  it("removes a middle list item without --prune, as the list is one value", async () => {
    const base = { editor: { ...baseWords.editor, steps: ["a", "b", "c"] } };
    const dir = await repository(
      { editor: { ...base.editor, steps: ["a", "c"] } },
      { base, files: { "locales/editor/en.ts": main("editor", base.editor) } },
    );
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(0);
    expect(await read(dir)).toContain('steps: [\n    "a",\n    "c"\n  ]');
  });

  it("shortens a list the branch shortened", async () => {
    const base = { editor: { ...baseWords.editor, steps: ["a", "b", "c"] } };
    const dir = await repository(
      { editor: { ...base.editor, steps: ["a", "b"] } },
      { base, files: { "locales/editor/en.ts": main("editor", base.editor) } },
    );
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(0);
    expect(await read(dir)).toContain('steps: [\n    "a",\n    "b"\n  ]');
  });

  it("empties a list the branch emptied, keeping its key", async () => {
    const base = { editor: { ...baseWords.editor, steps: ["a", "b"] } };
    const dir = await repository(
      { editor: { ...base.editor, steps: [] } },
      { base, files: { "locales/editor/en.ts": main("editor", base.editor) } },
    );
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const written = await read(dir);
    expect(written).toMatch(/steps: \[\s*\]/u);
    expect(written).not.toContain('"a"');
  });

  it("treats a key the target deleted, that the branch changed, as a conflict", async () => {
    const changed = { editor: { ...baseWords.editor, save: "Save now" } };
    const { save: _, ...withoutSave } = baseWords.editor;
    const dir = await repository(changed, {
      files: { "locales/editor/en.ts": main("editor", withoutSave) },
    });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(2);
    expect(stderr.join("\n")).toContain("editor.save");
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "ours"])).toBe(0);
    expect(await read(dir)).not.toContain("save:");
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "theirs"])).toBe(0);
    expect(await read(dir)).toContain('save: "Save now"');
  });

  it("treats a key below an object the target deleted, that the branch changed, as a conflict", async () => {
    const changed = {
      editor: { ...baseWords.editor, preview: { ...baseWords.editor.preview, title: "Print" } },
    };
    const { preview: _, ...withoutPreview } = baseWords.editor;
    const dir = await repository(changed, {
      files: { "locales/editor/en.ts": main("editor", withoutPreview) },
    });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(2);
    expect(stderr.join("\n")).toContain("editor.preview.title");
  });

  it("treats a message the target turned into an object, that the branch edited, as a conflict ours resolves", async () => {
    const changed = { editor: { ...baseWords.editor, save: "Save now" } };
    const target = main("editor", { ...baseWords.editor, save: { label: "Save", hint: "Ctrl+S" } });
    const dir = await repository(changed, { files: { "locales/editor/en.ts": target } });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(2);
    expect(stderr.join("\n")).toContain("editor.save");
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "ours"])).toBe(0);
    expect(await read(dir)).toBe(target);
  });

  it("reads a file absent at the base revision as empty", async () => {
    const dir = await repository(baseWords, {
      files: { "old/new.json": JSON.stringify({ editor: { download: "Download" } }) },
    });
    const { run, stderr } = cli(dir);
    expect(
      await run(["import", "-f", "json", "--in", "old/new.json", "-l", "en", "--base", "base"]),
    ).toBe(0);
    expect(await read(dir)).toContain('download: "Download"');
    expect(stderr.join("\n")).toContain('old/new.json is not at "base": every key reads as added');
  });

  it("refuses a base path that names no file at the revision, and one that names no path", async () => {
    const dir = await repository(branchWords);
    const { run, stderr } = cli(dir);
    for (const base of [
      "base:old/missing.json",
      "base:",
      "base:/old/en.json",
      "base:C:/old/en.json",
    ]) {
      stderr.length = 0;
      // oxlint-disable-next-line no-await-in-loop -- One refusal at a time.
      expect(await run([...importArgs, "--base", base])).toBe(2);
      expect(stderr.join("\n")).toMatch(/--base/u);
    }
    expect(stderr.join("\n")).toContain("path from the repository root");
    expect(await read(dir)).not.toContain("download");
  });

  it("splits --base after a reflog date that holds colons", () => {
    expect(parseBase("HEAD@{2026-12-01 10:00:00}")).toEqual({ ref: "HEAD@{2026-12-01 10:00:00}" });
    expect(parseBase("HEAD@{2026-12-01 10:00:00}:old/en.json")).toEqual({
      ref: "HEAD@{2026-12-01 10:00:00}",
      path: "old/en.json",
    });
    expect(parseBase("main:old/en.json")).toEqual({ ref: "main", path: "old/en.json" });
  });

  it("compares listed keys by path, not by dotted text", () => {
    const found = sinceBase({
      base: { editor: { a: { b: "B" } } },
      branch: { editor: {} },
      listed: [["editor", "a.b"]],
      target: { editor: { a: { b: "B" } } },
      prune: true,
      onConflict: "fail",
    });
    expect(found.remove).toEqual([["editor", "a", "b"]]);
  });

  it("warns about keys it left out instead of saying there is nothing to do", async () => {
    const dir = await repository({ ...baseWords, billing: { pay: "Pay" } });
    const { run, stdout, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base"])).toBe(2);
    expect(stdout.join("\n")).not.toContain("Nothing to do");
    expect(stderr.join("\n")).toContain("billing.pay");
  });

  it("says the target's text was kept when ours leaves nothing to do", async () => {
    const dir = await repository(
      { editor: { ...baseWords.editor, save: "Save now" } },
      {
        files: { "locales/editor/en.ts": main("editor", { ...baseWords.editor, save: "Save it" }) },
      },
    );
    const { run, stdout } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--on-conflict", "ours"])).toBe(0);
    expect(stdout.at(-1)).toContain("kept the language files' text for 1 key");
  });

  it("removes an inline comment written right before a removed key", async () => {
    const target = TARGET_ROW.replace(
      'row: { a: "A", b: "B", c: "C" }',
      'row: { a: "A", /* bee */ b: "B", c: "C" }',
    );
    const base = {
      editor: { save: "Save", preview: baseWords.editor.preview, row: { a: "A", b: "B", c: "C" } },
    };
    const dir = await repository(
      { editor: { save: "Save", preview: baseWords.editor.preview, row: { a: "A", c: "C" } } },
      { base, files: { "locales/editor/en.ts": target } },
    );
    const { run } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    expect(await read(dir)).toContain('row: { a: "A", c: "C" }');
  });

  it("reads the base copy at another path with --base <ref>:<path>, for --in outside the repository", async () => {
    const dir = await repository(baseWords);
    const elsewhere = await mkdtemp(path.join(tmpdir(), "typedintl-worktree-"));
    dirs.push(elsewhere);
    await put(elsewhere, "en.json", JSON.stringify(branchWords));
    const { run, stderr } = cli(dir);
    const input = path.join(elsewhere, "en.json");
    const args = ["import", "-f", "json", "--in", input, "-l", "en", "--prune"];
    expect(await run([...args, "--base", "base"])).toBe(2);
    expect(stderr.join("\n")).toContain("--base <ref>:<path>");
    expect(await run([...args, "--base", "base:old/en.json"])).toBe(0);
    const written = await read(dir);
    expect(written).toContain('download: "Download"');
    expect(written).not.toContain("preview");
  });

  it("says there is nothing to do on a rerun after a prune", async () => {
    const dir = await repository(branchWords);
    const { run, stdout } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    expect(stdout.at(-1)).toContain("Nothing to do");
  });

  it("names a namespace the branch removed, and leaves its files to delete", async () => {
    const legacy = main("legacy", { old: "Old" });
    const dir = await repository(branchWords, {
      base: { ...baseWords, legacy: { old: "Old" } },
      files: { "locales/legacy/en.ts": legacy },
    });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const text = stderr.join("\n");
    expect(text).toContain('namespace "legacy"');
    expect(text).toContain("locales/legacy/en.ts");
    expect(await read(dir, "locales/legacy/en.ts")).toBe(legacy);
  });

  it("warns when a pruned default-locale key is still in another locale", async () => {
    const dir = await repository(branchWords, {
      files: {
        "locales/editor/de.ts": languageFile(
          { preview: { title: "Vorschau" } },
          { main: false, namespace: "editor", specifier: "#locales/editor" },
        ),
      },
    });
    const { run, stderr } = cli(dir);
    expect(await run([...importArgs, "--base", "base", "--prune"])).toBe(0);
    const text = stderr.join("\n");
    expect(text).toContain("editor.preview.title");
    expect(text).toContain("de");
  });
});

const GERMAN = languageFile(
  { save: "Speichern", preview: { title: "Vorschau", body: "So wird gedruckt" } },
  { main: false, namespace: "editor", specifier: "#locales/editor" },
);

/** A PO file of German editor words: each entry `[key, translation, fuzzy?]`. */
function po(entries: readonly (readonly [string, string, (boolean | undefined)?])[]): string {
  const header = ['msgid ""', 'msgstr ""', '"Language: de\\n"', ""];
  return [
    ...header,
    ...entries.flatMap(([key, text, fuzzy]) => [
      ...(fuzzy === true ? ["#, fuzzy"] : []),
      `msgid "${key}"`,
      `msgstr "${text}"`,
      "",
    ]),
  ].join("\n");
}

/** An XLIFF file of German editor words: each unit `[key, translation, state]`. */
function xliff(units: readonly (readonly [string, string, string])[]): string {
  const body = units
    .map(
      ([key, text, state]) =>
        `      <trans-unit id="${key}"><source>${key}</source><target state="${state}">${text}</target></trans-unit>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file original="messages" source-language="en" target-language="de" datatype="plaintext">
    <body>
${body}
    </body>
  </file>
</xliff>`;
}

/** The project with German words, and `file` tagged "exchange" as `base`, then `branch`. */
async function exchangeRepository(
  file: string,
  base: string,
  branch: string,
  files?: Record<string, string>,
): Promise<string> {
  const dir = await repository(baseWords, {
    files: files ?? { "locales/editor/de.ts": GERMAN },
  });
  await put(dir, file, base);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "exchange"]);
  git(dir, ["tag", "-f", "exchange"]);
  await put(dir, file, branch);
  return dir;
}

describe("import --base --prune keeps keys the file lists but does not translate", () => {
  it("PO: a fuzzy entry and an empty msgstr are no removed keys", async () => {
    const dir = await exchangeRepository(
      "old/de.po",
      po([
        ["editor.save", "Speichern"],
        ["editor.preview.title", "Vorschau"],
        ["editor.preview.body", "So wird gedruckt"],
      ]),
      po([
        ["editor.save", "Speichern"],
        ["editor.preview.title", "Vorschau?", true],
        ["editor.preview.body", ""],
      ]),
    );
    const { run, stdout } = cli(dir);
    const args = ["import", "-f", "po", "--in", "old/de.po", "-l", "de"];
    expect(await run([...args, "--base", "exchange", "--prune"])).toBe(0);
    expect(stdout.join("\n")).not.toContain("Removed");
    expect(await read(dir, "locales/editor/de.ts")).toBe(GERMAN);
  });

  it("XLIFF: a needs-review unit and a new one are no removed keys", async () => {
    const dir = await exchangeRepository(
      "old/de.xlf",
      xliff([
        ["editor.save", "Speichern", "translated"],
        ["editor.preview.title", "Vorschau", "translated"],
        ["editor.preview.body", "So wird gedruckt", "translated"],
      ]),
      xliff([
        ["editor.save", "Speichern", "translated"],
        ["editor.preview.title", "Vorschau?", "needs-review-translation"],
        ["editor.preview.body", "", "new"],
      ]),
    );
    const { run, stdout } = cli(dir);
    const args = ["import", "-f", "xliff", "--in", "old/de.xlf", "-l", "de"];
    expect(await run([...args, "--base", "exchange", "--prune"])).toBe(0);
    expect(stdout.join("\n")).not.toContain("Removed");
    expect(await read(dir, "locales/editor/de.ts")).toBe(GERMAN);
  });
});

const STEPS = ["Open", "Edit", "Close"];

/** The German editor file with `steps`, and the English one it translates. */
function stepFiles(steps: readonly string[]): Record<string, string> {
  return {
    "locales/editor/en.ts": main("editor", { ...baseWords.editor, steps: STEPS }),
    "locales/editor/de.ts": languageFile(
      { save: "Speichern", steps },
      { main: false, namespace: "editor", specifier: "#locales/editor" },
    ),
  };
}

const stepEntries = (
  items: readonly (readonly [string, boolean?])[],
): (readonly [string, string, boolean | undefined])[] =>
  items.map(([text, fuzzy], at) => [`editor.steps.${at}`, text, fuzzy] as const);

const PO_BASE = po([["editor.save", "Speichern"], ...stepEntries(STEPS.map((step) => [step]))]);

/** XLIFF units of `editor.steps`, each `[text, state]`. */
const units = (
  items: readonly (readonly [string, string])[],
): (readonly [string, string, string])[] =>
  items.map(([text, state], at) => [`editor.steps.${at}`, text, state] as const);

describe("import --base never splits a list with an untranslated item", () => {
  it("PO: a fuzzy item in the middle is a conflict on the whole list, and the target's edit stays", async () => {
    const target = ["Open file", "Edit", "Close"];
    const branch = po([
      ["editor.save", "Speichern"],
      ...stepEntries([["Open"], ["Edit?", true], ["Done"]]),
    ]);
    const dir = await exchangeRepository("old/de.po", PO_BASE, branch, stepFiles(target));
    const before = await read(dir, "locales/editor/de.ts");
    const { run, stderr } = cli(dir);
    const args = ["import", "-f", "po", "--in", "old/de.po", "-l", "de", "--base", "exchange"];
    expect(await run(args)).toBe(2);
    expect(stderr.join("\n")).toContain(
      "untranslated items (editor.steps): translate them, or pass --on-conflict theirs to import the rest.",
    );
    expect(stderr.join("\n")).not.toContain("changed both");
    expect(await run([...args, "--on-conflict", "ours"])).toBe(0);
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
    stderr.length = 0;
    expect(await run([...args, "--on-conflict", "theirs", "--prune"])).toBe(0);
    expect(stderr.join("\n")).toContain("editor.steps");
    expect(stderr.join("\n")).toContain("would lose items");
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });

  it("PO: an empty msgstr at the end, with the other items as at the base, changes nothing", async () => {
    const branch = po([["editor.save", "Speichern"], ...stepEntries([["Open"], ["Edit"], [""]])]);
    const dir = await exchangeRepository("old/de.po", PO_BASE, branch, stepFiles(STEPS));
    const before = await read(dir, "locales/editor/de.ts");
    const { run, stdout } = cli(dir);
    const args = ["import", "-f", "po", "--in", "old/de.po", "-l", "de", "--base", "exchange"];
    expect(await run(args)).toBe(0);
    expect(await run([...args, "--prune"])).toBe(0);
    expect(stdout.at(-1)).toContain("Nothing to do");
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });

  it("XLIFF: a needs-review item in the middle is a conflict on the whole list", async () => {
    const base = xliff([
      ["editor.save", "Speichern", "translated"],
      ...units(STEPS.map((step) => [step, "translated"])),
    ]);
    const branch = xliff([
      ["editor.save", "Speichern", "translated"],
      ...units([
        ["Open", "translated"],
        ["Edit?", "needs-review-translation"],
        ["Done", "translated"],
      ]),
    ]);
    const dir = await exchangeRepository("old/de.xlf", base, branch, stepFiles(STEPS));
    const before = await read(dir, "locales/editor/de.ts");
    const { run, stderr } = cli(dir);
    const args = ["import", "-f", "xliff", "--in", "old/de.xlf", "-l", "de", "--base", "exchange"];
    expect(await run([...args, "--prune"])).toBe(2);
    expect(stderr.join("\n")).toContain(
      "untranslated items (editor.steps): translate them, or pass --on-conflict theirs to import the rest.",
    );
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });

  it("JSON: a null at the end never trims the target's item, with or without --prune", async () => {
    const base = JSON.stringify({ editor: { save: "Speichern", steps: STEPS } });
    const branch = JSON.stringify({ editor: { save: "Speichern", steps: ["Open", "Edit", null] } });
    const dir = await exchangeRepository("old/de.json", base, branch, stepFiles(STEPS));
    const before = await read(dir, "locales/editor/de.ts");
    const { run } = cli(dir);
    const args = ["import", "-f", "json", "--in", "old/de.json", "-l", "de", "--base", "exchange"];
    expect(await run(args)).toBe(0);
    expect(await run([...args, "--prune"])).toBe(0);
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });

  it("JSON: a null in the middle with a changed item is a conflict, with or without --prune", async () => {
    const base = JSON.stringify({ editor: { save: "Speichern", steps: STEPS } });
    const branch = JSON.stringify({ editor: { save: "Speichern", steps: ["Open", null, "Done"] } });
    const dir = await exchangeRepository("old/de.json", base, branch, stepFiles(STEPS));
    const before = await read(dir, "locales/editor/de.ts");
    const { run, stderr } = cli(dir);
    const args = ["import", "-f", "json", "--in", "old/de.json", "-l", "de", "--base", "exchange"];
    expect(await run(args)).toBe(2);
    expect(await run([...args, "--prune"])).toBe(2);
    expect(stderr.join("\n")).toContain(
      "untranslated items (editor.steps): translate them, or pass --on-conflict theirs to import the rest.",
    );
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });
});

/** English and German editor files whose `http.404.tips` list is below a number-like key. */
function tipFiles(tips: readonly string[]): Record<string, string> {
  return {
    "locales/editor/en.ts": main("editor", {
      ...baseWords.editor,
      http: { 404: { tips: ["a", "b", "c"] } },
    }),
    "locales/editor/de.ts": languageFile(
      { save: "Speichern", http: { 404: { tips } } },
      { main: false, namespace: "editor", specifier: "#locales/editor" },
    ),
  };
}

const tipsJson = (tips: readonly (string | null)[]): string =>
  JSON.stringify({ editor: { save: "Speichern", http: { 404: { tips } } } });

describe("import --base finds a list with an untranslated item below a number-like key", () => {
  const args = ["import", "-f", "json", "--in", "old/de.json", "-l", "de", "--base", "exchange"];

  it("a gap in the middle with a changed item is a conflict, and the target's edit stays", async () => {
    const dir = await exchangeRepository(
      "old/de.json",
      tipsJson(["a", "b", "c"]),
      tipsJson(["a", null, "C"]),
      tipFiles(["A-t", "b", "c"]),
    );
    const before = await read(dir, "locales/editor/de.ts");
    const { run, stderr } = cli(dir);
    expect(await run(args)).toBe(2);
    expect(stderr.join("\n")).toContain(
      "untranslated items (editor.http.404.tips): translate them",
    );
    expect(await run([...args, "--on-conflict", "theirs"])).toBe(0);
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });

  it("a gap at the end, with the other items as at the base, changes and trims nothing", async () => {
    const dir = await exchangeRepository(
      "old/de.json",
      tipsJson(["a", "b", "c"]),
      tipsJson(["a", "b", null]),
      tipFiles(["A-t", "b", "c"]),
    );
    const before = await read(dir, "locales/editor/de.ts");
    const { run } = cli(dir);
    expect(await run(args)).toBe(0);
    expect(await run([...args, "--prune", "--on-conflict", "theirs"])).toBe(0);
    expect(await read(dir, "locales/editor/de.ts")).toBe(before);
  });

  it("leaves out a new list with a gap, with a warning, instead of writing an object", async () => {
    const base = JSON.stringify({ editor: { save: "Speichern" } });
    const branch = JSON.stringify({ editor: { save: "Speichern", steps: ["Eins", null, "Drei"] } });
    const dir = await exchangeRepository("old/de.json", base, branch, {
      "locales/editor/en.ts": main("editor", {
        ...baseWords.editor,
        steps: ["One", "Two", "Three"],
      }),
      "locales/editor/de.ts": languageFile(
        { save: "Speichern" },
        { main: false, namespace: "editor", specifier: "#locales/editor" },
      ),
    });
    const before = await read(dir, "locales/editor/de.ts");
    const { run, stderr } = cli(dir);
    for (const steps of [
      ["Eins", null, "Drei"],
      ["Eins", "Zwei", null],
    ]) {
      stderr.length = 0;
      // oxlint-disable-next-line no-await-in-loop -- One file at a time.
      await put(dir, "old/de.json", JSON.stringify({ editor: { save: "Speichern", steps } }));
      // oxlint-disable-next-line no-await-in-loop -- One import at a time.
      await run(args);
      expect(stderr.join("\n")).toContain("editor.steps");
      expect(stderr.join("\n")).toContain("translated only in part");
      // oxlint-disable-next-line no-await-in-loop -- One import at a time.
      expect(await read(dir, "locales/editor/de.ts")).toBe(before);
    }
  });
});

describe("import --out names skipped keys with their namespace", () => {
  it("names a fuzzy entry of a namespace file as editor.steps.1", async () => {
    const dir = await repository(baseWords, { files: stepFiles(STEPS) });
    await put(
      dir,
      "old/editor.de.po",
      po([
        ["save", "Speichern"],
        ["steps.0", "Open"],
        ["steps.1", "Edit?", true],
        ["steps.2", "Close"],
      ]),
    );
    const { run, stderr } = cli(dir);
    await run(["import", "-f", "po", "--in", "old/editor.de.po", "--out", "locales/editor/de.ts"]);
    expect(stderr.join("\n")).toContain("skipped 1 fuzzy entries (editor.steps.1)");
  });
});

describe("migrate notes i18next context keys it does not convert", () => {
  it("names a context variant other than _male and _female, kept as a plain key", () => {
    const notes = new Set<string>();
    const migrated = migrateCatalogObject(
      {
        greeting: "Hi",
        greeting_formal: "Good day",
        greeting_casual: "Hey",
        friend: "A friend",
        friend_male: "He",
      },
      "i18next",
      notes,
    );
    expect(migrated["greeting_formal"]).toBe("Good day");
    const text = [...notes].join("\n");
    expect(text).toContain('"greeting_formal"');
    expect(text).toContain("_male and _female");
    expect(text).not.toContain('"friend_male"');
  });

  it("stays quiet about a single suffixed sibling such as title_short", () => {
    const notes = new Set<string>();
    migrateCatalogObject({ title: "Title", title_short: "T" }, "i18next", notes);
    expect([...notes].join("\n")).not.toContain("context");
  });
});
