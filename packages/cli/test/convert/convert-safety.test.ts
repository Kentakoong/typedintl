import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseModuleCatalog } from "../../src/catalog/catalog.js";
import { runCli } from "../../src/cli.js";
import { migrateCatalogObject, migrateCatalogs } from "../../src/convert/migrate.js";
import { languageFile } from "../../src/convert/namespaces/catalogs.js";
import { exportCatalog, importCatalog } from "../../src/convert/tms.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";

type SourceProvider = ReturnType<typeof createMemorySourceProvider>;

const unix = process.platform !== "win32" && process.getuid?.() !== 0;

const main = (namespace: string, words: unknown): string =>
  languageFile(words, { main: true, namespace, specifier: `#locales/${namespace}` });
const other = (namespace: string, words: unknown): string =>
  languageFile(words, {
    main: false,
    namespace,
    specifier: `#locales/${namespace.replaceAll(".", "/")}`,
  });

/** A namespace-first app: a parent namespace and its child, in English and German. */
function project(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "app", imports: { "#locales/*": "./locales/*/en.ts" } }),
    "typedintl.config.json": JSON.stringify({
      locales: ["en", "de", "fr"],
      catalogs: "locales/{namespace}/{locale}.ts",
    }),
    "locales/checkout/en.ts": main("checkout", { title: "Checkout", steps: ["Cart", "Pay"] }),
    "locales/checkout/de.ts": other("checkout", { title: "Kasse", steps: ["Korb", "Zahlen"] }),
    "locales/checkout/payment/en.ts": main("checkout.payment", { card: "Card {last4}" }),
    "locales/checkout/payment/de.ts": other("checkout.payment", { card: "Karte {last4}" }),
    ...extra,
  };
}

/** An object keyed 0, 1 and a list of three, in English and German. */
const codes = (): Record<string, string> =>
  project({
    "locales/checkout/en.ts": main("checkout", {
      title: "Checkout",
      steps: ["Cart", "Pay", "Done"],
      codes: { "0": "Zero", "1": "One" },
    }),
    "locales/checkout/de.ts": other("checkout", {
      title: "Kasse",
      steps: ["Korb", "Zahlen", "Fertig"],
      codes: { "0": "Null", "1": "Eins" },
    }),
  });

/** A parent namespace with a key where its child namespace is. */
const overlapping = (): Record<string, string> =>
  project({
    "locales/checkout/en.ts": main("checkout", {
      title: "Checkout",
      steps: ["Cart", "Pay"],
      payment: { title: "Payment" },
    }),
    "locales/checkout/de.ts": other("checkout", {
      title: "Kasse",
      steps: ["Korb", "Zahlen"],
      payment: { title: "Zahlung" },
    }),
  });

function makeIo(sources: SourceProvider) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io = {
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
    createProvider: () => sources,
  };
  return { run: (args: string[]) => runCli(args, io), stdout, stderr };
}

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- A few directories.
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

async function onDisk(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-convert-"));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    // oxlint-disable-next-line no-await-in-loop -- A few files.
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- A few files.
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}

describe("import never treats an unreadable language file as missing (C1)", () => {
  it.skipIf(!unix)("refuses and keeps a language file it cannot read", async () => {
    const files = project({
      "de.json": JSON.stringify({ checkout: { payment: { card: "Karte neu {last4}" } } }),
    });
    const dir = await onDisk(files);
    const locked = path.join(dir, "locales/checkout/payment/de.ts");
    await chmod(locked, 0o000);
    try {
      const { run, stderr } = makeIo(createDiskSourceProvider(dir));
      expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(2);
      expect(stderr.join("\n")).toContain("locales/checkout/payment/de.ts");
    } finally {
      await chmod(locked, 0o644);
    }
    expect(await readFile(locked, "utf8")).toBe(files["locales/checkout/payment/de.ts"]);
  });

  it.skipIf(!unix)("migrate leaves an output it cannot read as it is", async () => {
    const dir = await onDisk({
      "locales/en/common.json": JSON.stringify({ hi: "Hi" }),
      "locales/de/common.json": JSON.stringify({ hi: "Hallo" }),
      "locales/de/common.ts": "// edited by hand\n",
    });
    const locked = path.join(dir, "locales/de/common.ts");
    await chmod(locked, 0o000);
    try {
      const result = await migrateCatalogs(
        { from: "json", inputPatterns: ["locales/**/*.json"] },
        createDiskSourceProvider(dir),
      );
      expect(result.files.map((file) => file.targetPath)).toEqual(["locales/en/common.ts"]);
      expect(result.warnings.join("\n")).toContain("locales/de/common.ts exists");
    } finally {
      await chmod(locked, 0o644);
    }
    expect(await readFile(locked, "utf8")).toBe("// edited by hand\n");
  });
});

describe("every write is checked before the first one (C2)", () => {
  it.skipIf(!unix)("import writes no language file when one of them is refused", async () => {
    const files = project({
      "de.json": JSON.stringify({
        checkout: { title: "Kasse neu", payment: { card: "Karte neu {last4}" } },
      }),
      "elsewhere/de.ts": other("checkout.payment", { card: "Karte {last4}" }),
    });
    delete files["locales/checkout/payment/de.ts"];
    const dir = await onDisk(files);
    await symlink(
      path.join(dir, "elsewhere/de.ts"),
      path.join(dir, "locales/checkout/payment/de.ts"),
    );
    const before = await filesBelow(dir);
    const sources = createDiskSourceProvider(dir, { onWarning: () => {} });
    const { run, stderr } = makeIo(sources);
    expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(2);
    expect(stderr.join("\n")).toContain("symlink");
    expect(await filesBelow(dir)).toEqual(before);
    expect(await readFile(path.join(dir, "locales/checkout/de.ts"), "utf8")).toBe(
      files["locales/checkout/de.ts"],
    );
  });

  it.skipIf(!unix)("migrate writes no output when one of them is refused", async () => {
    const dir = await onDisk({
      "locales/en/common.json": JSON.stringify({ hi: "Hi" }),
      "locales/de/common.json": JSON.stringify({ hi: "Hallo" }),
      "elsewhere.ts": "// not a language file\n",
    });
    await symlink(path.join(dir, "elsewhere.ts"), path.join(dir, "locales/de/common.ts"));
    const before = await filesBelow(dir);
    const sources = createDiskSourceProvider(dir);
    await expect(
      migrateCatalogs({ from: "json", inputPatterns: ["locales/**/*.json"], force: true }, sources),
    ).rejects.toThrow(/symlink/u);
    expect(await filesBelow(dir)).toEqual(before);
  });
});

/** Every file below `dir`, relative to it. */
async function filesBelow(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .toSorted();
}

describe("a write that fails changes nothing (N1)", () => {
  it.skipIf(!unix)("import writes no new file when a directory is read-only", async () => {
    const files = project({
      "fr.json": JSON.stringify({
        checkout: { title: "Caisse", payment: { card: "Carte {last4}" } },
      }),
    });
    const dir = await onDisk(files);
    const before = await filesBelow(dir);
    const locked = path.join(dir, "locales/checkout");
    await chmod(locked, 0o555);
    try {
      const { run } = makeIo(createDiskSourceProvider(dir));
      expect(await run(["import", "-f", "json", "--in", "fr.json", "-l", "fr"])).toBe(2);
    } finally {
      await chmod(locked, 0o755);
    }
    expect(await filesBelow(dir)).toEqual(before);
  });

  it.skipIf(!unix)(
    "import leaves every language file as it was when one directory is read-only",
    async () => {
      const files = project({
        "de.json": JSON.stringify({
          checkout: { title: "Kasse neu", payment: { card: "Karte neu {last4}" } },
        }),
      });
      const dir = await onDisk(files);
      const before = await filesBelow(dir);
      const locked = path.join(dir, "locales/checkout/payment");
      await chmod(locked, 0o555);
      try {
        const { run } = makeIo(createDiskSourceProvider(dir));
        expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(2);
      } finally {
        await chmod(locked, 0o755);
      }
      expect(await filesBelow(dir)).toEqual(before);
      expect(await readFile(path.join(dir, "locales/checkout/de.ts"), "utf8")).toBe(
        files["locales/checkout/de.ts"],
      );
    },
  );

  it.skipIf(!unix)("migrate writes no output when an output directory is read-only", async () => {
    const dir = await onDisk({
      "locales/en/common.json": JSON.stringify({ hi: "Hi" }),
      "locales/de/common.json": JSON.stringify({ hi: "Hallo" }),
    });
    await mkdir(path.join(dir, "out/de"), { recursive: true });
    const locked = path.join(dir, "out/de");
    await chmod(locked, 0o555);
    try {
      await expect(
        migrateCatalogs(
          { from: "json", inputPatterns: ["locales/**/*.json"], outDir: "out" },
          createDiskSourceProvider(dir),
        ),
      ).rejects.toThrow(/EACCES|permission/iu);
    } finally {
      await chmod(locked, 0o755);
    }
    expect(await filesBelow(path.join(dir, "out"))).toEqual([]);
  });
});

describe("a JSON key both nested and dotted (N2)", () => {
  it("is refused, naming the key", () => {
    expect(() =>
      importCatalog(JSON.stringify({ checkout: { title: "A" }, "checkout.title": "B" }), "json"),
    ).toThrow(/"checkout\.title"/u);
  });

  it("import writes nothing", async () => {
    const files = project({
      "de.json": JSON.stringify({ checkout: { title: "Kasse A" }, "checkout.title": "Kasse B" }),
    });
    const memory = createMemorySourceProvider(files);
    const { run, stderr } = makeIo(memory);
    expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(2);
    expect(stderr.join("\n")).toContain("checkout.title");
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);
  });
});

describe("values that are no message (C3)", () => {
  it("JSON import refuses a number or a boolean, naming the key", () => {
    expect(() => importCatalog(JSON.stringify({ a: { n: 5 } }), "json")).toThrow(/"a\.n"/u);
    expect(() => importCatalog(JSON.stringify({ b: true }), "json")).toThrow(/"b"/u);
  });

  it("JSON import reads null as untranslated", () => {
    const imported = importCatalog(JSON.stringify({ s: "x", z: null, list: ["a", null] }), "json");
    expect(imported.messages).toEqual({ s: "x", list: ["a"] });
    expect(imported.skipped.untranslated).toEqual(["z", "list.1"]);
  });

  it("migrate writes numbers and booleans as text and drops null, with a note", () => {
    const notes = new Set<string>();
    const migrated = migrateCatalogObject(
      { n: 5, b: true, z: null, s: "x", list: [1, "two"] },
      "i18next",
      notes,
    );
    expect(migrated).toEqual({ n: "5", b: "true", s: "x", list: ["1", "two"] });
    expect([...notes].join("\n")).toContain('"n" is a number');
    expect([...notes].join("\n")).toContain('"z" is null');
  });
});

describe("lists and objects keep the default locale's shape (C4)", () => {
  it.each(["po", "xliff", "json"] as const)(
    "an unchanged %s round trip of an object keyed 0, 1 leaves the files as they are",
    async (format) => {
      const files = codes();
      const memory = createMemorySourceProvider(files);
      const { run, stderr } = makeIo(memory);
      expect(await run(["export", "-f", format, "-l", "de", "--out", `de.${format}`])).toBe(0);
      expect(await run(["import", "-f", format, "--in", `de.${format}`, "-l", "de"])).toBe(0);
      expect(stderr).toEqual([]);
      expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);
    },
  );

  it("a partly translated list keeps its other items in a file that has them", async () => {
    const memory = createMemorySourceProvider(codes());
    const po = exportCatalog({
      format: "po",
      locale: "de",
      messages: { checkout: { steps: { "0": "Wagen", "2": "Erledigt" } } },
    });
    await memory.writeFile("de.po", po);
    const { run } = makeIo(memory);
    expect(await run(["import", "-f", "po", "--in", "de.po", "-l", "de"])).toBe(0);
    expect(await memory.readFile("locales/checkout/de.ts")).toContain(
      'steps: [\n    "Wagen",\n    "Zahlen",\n    "Erledigt"\n  ]',
    );
  });

  it("a partly translated list is left out of a new file, with a warning", async () => {
    const memory = createMemorySourceProvider(codes());
    const po = exportCatalog({
      format: "po",
      locale: "fr",
      messages: { checkout: { title: "Caisse", steps: { "0": "Panier", "2": "Fini" } } },
    });
    await memory.writeFile("fr.po", po);
    const { run, stderr } = makeIo(memory);
    expect(await run(["import", "-f", "po", "--in", "fr.po", "-l", "fr"])).toBe(0);
    const written = await memory.readFile("locales/checkout/fr.ts");
    expect(written).toContain('title: "Caisse"');
    expect(written).not.toContain("steps");
    expect(stderr.join("\n")).toContain("checkout.steps");
  });
});

describe("export reads a default export named in an export list (D1)", () => {
  it("reads `export { words as default }`, not another export", () => {
    const code = [
      'export const other = { nope: "No" };',
      'const words = { title: "Title" };',
      "export { words as default };",
    ].join("\n");
    const node = parseModuleCatalog("locales/en.ts", code);
    expect(node.kind === "object" ? [...node.value.keys()] : []).toEqual(["title"]);
  });

  it("check counts the keys of such a catalog", async () => {
    const memory = createMemorySourceProvider({
      "package.json": JSON.stringify({ name: "app" }),
      "typedintl.config.json": JSON.stringify({
        locales: ["en", "de"],
        catalogs: "locales/{locale}.ts",
      }),
      "locales/en.ts":
        'const words = { title: "Title", body: "Body" };\nexport { words as default };',
      "locales/de.ts": 'const words = { title: "Titel" };\nexport { words as default };',
    });
    const { run, stdout } = makeIo(memory);
    await run(["check", "--format", "json"]);
    expect(stdout.join("\n")).toContain('"key": "body"');
  });
});

describe("a parent namespace's key over a child namespace (D2)", () => {
  it("export and import refuse it, writing nothing", async () => {
    const files = overlapping();
    const memory = createMemorySourceProvider({
      ...files,
      "de.json": JSON.stringify({ checkout: { payment: { title: "Bezahlen" } } }),
    });
    const { run, stderr } = makeIo(memory);
    expect(await run(["export", "-f", "po", "-l", "de", "--out", "de.po"])).toBe(2);
    expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(2);
    expect(stderr.join("\n")).toContain('"checkout.payment"');
    expect(await memory.readFile("locales/checkout/de.ts")).toBe(files["locales/checkout/de.ts"]);
    expect(await memory.readFile("locales/checkout/payment/de.ts")).toBe(
      files["locales/checkout/payment/de.ts"],
    );
  });

  it("check reports it: a warning, since both keys survive at runtime", async () => {
    const { run, stdout } = makeIo(createMemorySourceProvider(overlapping()));
    await run(["check", "--format", "json"]);
    const out = stdout.join("\n");
    expect(out).toContain('"rule": "duplicate-key"');
    expect(out).toContain("checkout.payment.title");
    expect(out).toContain("both load, but export and import cannot tell their words apart");
  });
});

describe("XLIFF keeps carriage returns (D3)", () => {
  it("round-trips a \\r in a message", () => {
    const messages = { crlf: "a\r\nb", cr: "c\rd" };
    const xliff = exportCatalog({ format: "xliff", locale: "fr", messages });
    expect(xliff).toContain("&#13;");
    expect(importCatalog(xliff, "xliff").messages).toEqual(messages);
  });
});

describe("constructor and prototype are keys like any other (S4)", () => {
  it.each(["po", "xliff", "json"] as const)("%s import keeps them", (format) => {
    const messages = { constructor: "C", nested: { prototype: "P" } };
    const imported = importCatalog(exportCatalog({ format, locale: "fr", messages }), format);
    expect(imported.messages).toEqual(messages);
  });

  it("JSON import still drops __proto__", () => {
    const imported = importCatalog('{"__proto__":{"x":"y"},"a":"b"}', "json");
    expect(Object.keys(imported.messages)).toEqual(["a"]);
  });
});

describe("import and migrate input checks (S5)", () => {
  it("import --locale refuses a locale the config does not declare", async () => {
    const memory = createMemorySourceProvider({
      ...project(),
      "it.json": JSON.stringify({ checkout: { title: "Cassa" } }),
    });
    const { run, stderr } = makeIo(memory);
    expect(await run(["import", "-f", "json", "--in", "it.json", "-l", "it"])).toBe(2);
    expect(stderr.join("\n")).toContain('"it" is not one of the config\'s "locales"');
    expect(await memory.listFiles(["locales/**/it.ts"])).toEqual([]);
  });

  it("migrate fails when no JSON catalog matches", async () => {
    const memory = createMemorySourceProvider({ "package.json": "{}" });
    await expect(
      migrateCatalogs({ from: "json", inputPatterns: ["locales/**/*.json"] }, memory),
    ).rejects.toThrow(/No JSON catalog/u);
  });

  it("JSON with a byte order mark is read, by import and migrate", async () => {
    expect(importCatalog('\uFEFF{"a":"b"}', "json").messages).toEqual({ a: "b" });
    const memory = createMemorySourceProvider({ "locales/en/common.json": '\uFEFF{"hi":"Hi"}' });
    const result = await migrateCatalogs(
      { from: "json", inputPatterns: ["locales/**/*.json"], dryRun: true },
      memory,
    );
    expect(result.files[0]?.content).toContain('hi: "Hi"');
  });

  it("flat JSON is placed by its dotted keys", async () => {
    const memory = createMemorySourceProvider({
      ...project(),
      "de.json": JSON.stringify({
        "checkout.title": "Kasse neu",
        "checkout.payment.card": "Karte neu {last4}",
      }),
    });
    const { run } = makeIo(memory);
    expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(0);
    expect(await memory.readFile("locales/checkout/de.ts")).toContain('title: "Kasse neu"');
    expect(await memory.readFile("locales/checkout/payment/de.ts")).toContain(
      'card: "Karte neu {last4}"',
    );
  });

  it("keys the default locale lacks are left out of another locale, with a warning", async () => {
    const files = project({
      "de.json": JSON.stringify({ checkout: { title: "Kasse neu", bogus: "Unsinn" } }),
    });
    const memory = createMemorySourceProvider(files);
    const { run, stderr } = makeIo(memory);
    expect(await run(["import", "-f", "json", "--in", "de.json", "-l", "de"])).toBe(0);
    const written = await memory.readFile("locales/checkout/de.ts");
    expect(written).toContain('title: "Kasse neu"');
    expect(written).not.toContain("bogus");
    expect(stderr.join("\n")).toContain("checkout.bogus");
  });
});
