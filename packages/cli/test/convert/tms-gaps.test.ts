import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { exportCatalog, importCatalog } from "../../src/convert/tms.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const en = {
  auth: { login: "Sign in", logout: "Sign out" },
  multi: "Line 1\nLine 2",
  extra: "Only in English",
};
const fr = { auth: { login: "Connexion" } };

describe("TMS export with --source: untranslated keys are exported", () => {
  it('PO lists every source key, with msgstr "" for missing ones', () => {
    const po = exportCatalog({ format: "po", locale: "fr", messages: fr, sourceMessages: en });
    expect(po).toContain('msgid "auth.logout"\nmsgstr ""');
    expect(po).toContain('msgid "extra"\nmsgstr ""');
    expect(po).toContain('msgid "auth.login"\nmsgstr "Connexion"');
    expect(po).toContain("#. source: Line 1\\nLine 2");
  });

  it('XLIFF lists every source key, with <target state="needs-translation"> for missing ones', () => {
    const xliff = exportCatalog({
      format: "xliff",
      locale: "fr",
      messages: fr,
      sourceMessages: en,
    });
    expect(xliff).toMatch(
      /<trans-unit id="auth\.logout">\s*<source>Sign out<\/source>\s*<target state="needs-translation"><\/target>/u,
    );
    expect(xliff).toMatch(/<target>Connexion<\/target>/u);
  });

  it.each(["po", "xliff"] as const)(
    "round-trips %s with gaps: importing the untouched file leaves the target catalog unchanged",
    (format) => {
      const exported = exportCatalog({ format, locale: "fr", messages: fr, sourceMessages: en });
      const imported = importCatalog(exported, format);
      expect(imported.messages).toEqual(fr);
      expect(imported.skipped).toEqual({
        untranslated: ["auth.logout", "multi", "extra"],
        fuzzy: [],
        inline: [],
        plural: [],
      });
      expect(imported.fromSource).toEqual([]);
    },
  );

  it.each(["po", "xliff"] as const)(
    "fills gaps from the source with sourceFallback (%s)",
    (format) => {
      const exported = exportCatalog({ format, locale: "fr", messages: fr, sourceMessages: en });
      const imported = importCatalog(exported, format, { sourceFallback: true });
      expect(imported.messages).toEqual({
        ...en,
        auth: { login: "Connexion", logout: "Sign out" },
      });
      expect(imported.fromSource).toEqual(["auth.logout", "multi", "extra"]);
    },
  );
});

describe("TMS import skips untranslated and fuzzy entries", () => {
  const po = [
    'msgid ""',
    'msgstr ""',
    '"Language: fr\\n"',
    "",
    "#. source: Sign in",
    "#, fuzzy, c-format",
    'msgid "login"',
    'msgstr "Connexion?"',
    "#. source: Sign out",
    'msgid "logout"',
    'msgstr ""',
    "#. source: Help",
    'msgid "help"',
    'msgstr "Aide"',
    "",
  ].join("\n");

  it('PO: #, fuzzy and msgstr "" are left out (even without blank lines between entries)', () => {
    const imported = importCatalog(po, "po");
    expect(imported.locale).toBe("fr");
    expect(imported.messages).toEqual({ help: "Aide" });
    expect(imported.skipped).toEqual({
      untranslated: ["logout"],
      fuzzy: ["login"],
      inline: [],
      plural: [],
    });
    expect(importCatalog(po, "po", { includeFuzzy: true }).messages).toEqual({
      login: "Connexion?",
      help: "Aide",
    });
  });

  it("XLIFF: missing, empty, new/needs-translation targets and needs-review states", () => {
    const xliff = `<?xml version="1.0" encoding="UTF-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file original="messages" source-language="en" target-language="fr" datatype="plaintext">
    <body>
      <trans-unit id="a"><source>A</source></trans-unit>
      <trans-unit id="b"><source>B</source><target></target></trans-unit>
      <trans-unit id="c"><source>C</source><target state="new">C</target></trans-unit>
      <trans-unit id="d"><source>D</source><target state="needs-review-translation">Dé</target></trans-unit>
      <trans-unit id="e"><source>E</source><target state="translated">É</target></trans-unit>
      <trans-unit id="f"><source>F</source><target state="needs-translation">F</target></trans-unit>
    </body>
  </file>
</xliff>`;
    const imported = importCatalog(xliff, "xliff");
    expect(imported.messages).toEqual({ e: "É" });
    expect(imported.skipped).toEqual({
      untranslated: ["a", "b", "c", "f"],
      fuzzy: ["d"],
      inline: [],
      plural: [],
    });
    expect(importCatalog(xliff, "xliff", { includeFuzzy: true }).messages).toEqual({
      d: "Dé",
      e: "É",
    });
    expect(importCatalog(xliff, "xliff", { sourceFallback: true }).messages).toEqual({
      a: "A",
      b: "B",
      c: "C",
      d: "D",
      e: "É",
      f: "F",
    });
  });

  it("the CLI reports skipped entries and accepts --include-fuzzy / --source-fallback", async () => {
    const stderr: string[] = [];
    const memory = createMemorySourceProvider({ "fr.po": po });
    const io = {
      stdout: () => {},
      stderr: (message: string) => stderr.push(message),
      createProvider: () => memory,
    };
    expect(await runCli(["import", "--in", "fr.po", "--out", "fr.json"], io)).toBe(0);
    expect(JSON.parse(await memory.readFile("fr.json"))).toEqual({ help: "Aide" });
    expect(stderr).toEqual([
      "[typedintl] warning: skipped 1 untranslated entries (logout); pass --source-fallback to fill them with the source text.",
      "[typedintl] warning: skipped 1 fuzzy entries (login); pass --include-fuzzy to import them.",
    ]);
    stderr.length = 0;
    expect(
      await runCli(
        ["import", "--in", "fr.po", "--out", "fr.json", "--include-fuzzy", "--source-fallback"],
        io,
      ),
    ).toBe(0);
    expect(JSON.parse(await memory.readFile("fr.json"))).toEqual({
      login: "Connexion?",
      logout: "Sign out",
      help: "Aide",
    });
    expect(stderr).toEqual([
      "[typedintl] warning: filled 1 entries with the source text (logout).",
    ]);
  });

  it("the CLI export round trip keeps the target catalog unchanged", async () => {
    const memory = createMemorySourceProvider({
      "locales/en.json": JSON.stringify(en),
      "locales/fr.json": JSON.stringify(fr),
    });
    const io = { stdout: () => {}, stderr: () => {}, createProvider: () => memory };
    for (const format of ["po", "xliff"]) {
      // oxlint-disable-next-line no-await-in-loop -- sequential CLI runs share one provider
      await runCli(
        [
          "export",
          "-f",
          format,
          "-l",
          "fr",
          "--in",
          "locales/fr.json",
          "--source",
          "locales/en.json",
          "--out",
          `fr.${format}`,
        ],
        io,
      );
      // oxlint-disable-next-line no-await-in-loop -- sequential CLI runs share one provider
      await runCli(
        ["import", "-f", format, "--in", `fr.${format}`, "--out", "locales/fr.json"],
        io,
      );
      // oxlint-disable-next-line no-await-in-loop -- sequential CLI runs share one provider
      expect(JSON.parse(await memory.readFile("locales/fr.json"))).toEqual(fr);
    }
  });

  it("prints --source in the top-level usage", async () => {
    const stdout: string[] = [];
    await runCli(["--help"], {
      stdout: (m) => {
        stdout.push(m);
      },
      stderr: () => {},
    });
    expect(stdout.join("\n")).toMatch(/typedintl export .*--source <file>/u);
  });
});

/** XLIFF 1.2 document, file and unit builders. */
const xliffDoc = (files: string) => `<?xml version="1.0"?><xliff version="1.2">${files}</xliff>`;
const xliffFile = (lang: string, body: string) =>
  `<file target-language="${lang}"><body>${body}</body></file>`;
const xliffUnit = (id: string, target: string) =>
  `<trans-unit id="${id}"><source>s</source><target>${target}</target></trans-unit>`;

describe("XLIFF import: entities, CDATA, inline elements, groups and files", () => {
  it("decodes character references once, and never decodes CDATA", () => {
    const imported = importCatalog(
      xliffDoc(
        xliffFile(
          "fr",
          xliffUnit("a", "C&#39;est &#x41; &amp;lt; &lt;b&gt;") +
            xliffUnit("b", "<![CDATA[a &lt; b]]>"),
        ),
      ),
      "xliff",
    );
    expect(imported.messages).toEqual({ a: "C'est A &lt; <b>", b: "a &lt; b" });
  });

  it("skips units with inline elements instead of importing part of their text", () => {
    const imported = importCatalog(
      xliffDoc(
        xliffFile(
          "fr",
          xliffUnit("c", 'Hello <g id="1">bold</g> world<x id="2"/>!') + xliffUnit("d", "ok"),
        ),
      ),
      "xliff",
    );
    expect(imported.messages).toEqual({ d: "ok" });
    expect(imported.skipped.inline).toEqual(["c"]);
  });

  it("reads units in nested groups and in every file", () => {
    const imported = importCatalog(
      xliffDoc(
        xliffFile(
          "fr",
          `<group><group>${xliffUnit("g", "in group")}</group></group>${xliffUnit("t", "top")}`,
        ) + xliffFile("fr", xliffUnit("second", "deux")),
      ),
      "xliff",
    );
    expect(imported.locale).toBe("fr");
    expect(imported.messages).toEqual({ g: "in group", t: "top", second: "deux" });
  });

  it("refuses files that translate into different languages", () => {
    expect(() =>
      importCatalog(
        xliffDoc(xliffFile("fr", xliffUnit("a", "un")) + xliffFile("de", xliffUnit("b", "zwei"))),
        "xliff",
      ),
    ).toThrow("several languages (fr, de)");
  });
});

describe("PO import and export edge cases", () => {
  it("reads an empty Language header as no locale, without running onto the next line", () => {
    const po =
      'msgid ""\nmsgstr ""\n"Language: \\n"\n"Plural-Forms: nplurals=2;\\n"\n\nmsgid "a"\nmsgstr "b"\n';
    const imported = importCatalog(po, "po");
    expect(imported.locale).toBeUndefined();
    expect(imported.messages).toEqual({ a: "b" });
  });

  it("keeps a source's trailing whitespace and an empty source for --source-fallback", () => {
    const po = exportCatalog({
      format: "po",
      locale: "fr",
      messages: { a: "", b: "" },
      sourceMessages: { a: "trailing space ", b: "" },
    });
    const imported = importCatalog(po, "po", { sourceFallback: true, unflatten: false });
    expect(imported.messages).toEqual({ a: "trailing space " });
    expect(imported.skipped.untranslated).toEqual(["b"]);
  });

  it("refuses two entries that differ only by msgctxt", () => {
    const po =
      'msgctxt "menu"\nmsgid "open"\nmsgstr "Ouvrir"\n\nmsgctxt "file"\nmsgid "open"\nmsgstr "Ouvert"\n';
    expect(() => importCatalog(po, "po")).toThrow(
      'PO entry "open" appears twice (msgctxt "menu", then msgctxt "file")',
    );
    const single = importCatalog('msgctxt "menu"\nmsgid "open"\nmsgstr "Ouvrir"\n', "po");
    expect(single.messages).toEqual({ open: "Ouvrir" });
  });

  it("refuses to export the empty key as a second header", () => {
    expect(() =>
      exportCatalog({ format: "po", locale: "fr", messages: { "": "x", t: "y" } }),
    ).toThrow('The empty key "" cannot be exported to PO');
  });
});

/** `typedintl import ... --out fr.json` on in-memory files: exit code, stderr, the output file. */
async function runImportCli(
  files: Record<string, string>,
  args: readonly string[],
): Promise<{ code: number; stderr: string; out: string }> {
  const stderr: string[] = [];
  const memory = createMemorySourceProvider(files);
  const io = {
    stdout: () => {},
    stderr: (message: string) => stderr.push(message),
    createProvider: () => memory,
  };
  const code = await runCli(["import", ...args, "--out", "fr.json"], io);
  return { code, stderr: stderr.join("\n"), out: await memory.readFile("fr.json") };
}

describe("import refuses what it cannot read instead of writing an empty catalog", () => {
  const existing = JSON.stringify({ kept: "Gardé" });

  it("rejects XLIFF 2.0 and a document without an <xliff> root, leaving the catalog untouched", async () => {
    const xliff2 =
      '<?xml version="1.0"?><xliff version="2.0" srcLang="en" trgLang="fr"><file id="f"><unit id="a"><segment><source>A</source><target>A fr</target></segment></unit></file></xliff>';
    const results = await Promise.all(
      [xliff2, "<html><body>not xliff</body></html>", "garbage"].map((content) =>
        runImportCli({ "fr.xlf": content, "fr.json": existing }, [
          "--format",
          "xliff",
          "--in",
          "fr.xlf",
        ]),
      ),
    );
    for (const result of results) {
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain('Unsupported XLIFF: expected <xliff version="1.2">');
      expect(result.out).toBe(existing);
    }
    expect(() => importCatalog(xliff2, "xliff")).toThrow('found <xliff version="2.0">');
  });

  it("rejects a file that is not PO, naming the line, and leaves the catalog untouched", async () => {
    const result = await runImportCli(
      { "fr.po": "hello world\nthis is not gettext\n", "fr.json": existing },
      ["--in", "fr.po"],
    );
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("PO line 1 is not a PO keyword, string or comment");
    expect(result.out).toBe(existing);
    expect(() => importCatalog('msgid "a"\nmsgstr unquoted\n', "po")).toThrow(
      "PO line 2: expected a quoted string",
    );
    expect(() => importCatalog("# only a comment\n", "po")).toThrow("has no entries");
    // An empty file and a header-only file are empty catalogs, not errors.
    expect(importCatalog("", "po").messages).toEqual({});
    expect(importCatalog('msgid ""\nmsgstr "Language: fr\\n"\n', "po").locale).toBe("fr");
  });

  it("rejects JSON that is not an object", () => {
    expect(() => importCatalog("[1, 2]", "json")).toThrow("Expected JSON object");
    expect(() => importCatalog('"text"', "json")).toThrow("Expected JSON object");
  });
});

describe("PO plural entries", () => {
  const po = [
    'msgid ""',
    'msgstr "Language: fr\\n"',
    "",
    'msgid "items"',
    'msgid_plural "items"',
    '"-plural"',
    'msgstr[0] "un élément"',
    'msgstr[1] "des "',
    '"éléments"',
    "",
    'msgid "hello"',
    '"-world"',
    'msgstr "Bonjour"',
    '" le monde"',
    "",
  ].join("\n");

  it("are listed as skipped plural entries, not untranslated, and continuations keep the key", () => {
    const imported = importCatalog(po, "po");
    expect(imported.messages).toEqual({ "hello-world": "Bonjour le monde" });
    expect(imported.skipped).toEqual({
      untranslated: [],
      fuzzy: [],
      inline: [],
      plural: ["items"],
    });
  });

  it("the CLI warns about them", async () => {
    const stderr: string[] = [];
    const memory = createMemorySourceProvider({ "fr.po": po });
    const io = {
      stdout: () => {},
      stderr: (message: string) => stderr.push(message),
      createProvider: () => memory,
    };
    expect(await runCli(["import", "--in", "fr.po", "--out", "fr.json"], io)).toBe(0);
    expect(stderr.join("\n")).toContain("skipped 1 PO plural entries (items)");
  });
});

describe("XLIFF export refuses characters XML cannot carry", () => {
  it("throws for a C0 control or a lone surrogate in a key, message or source", () => {
    for (const messages of [{ a: "x\u0001y" }, { "b\u000B": "x" }, { c: "\uD800" }]) {
      expect(() => exportCatalog({ format: "xliff", locale: "fr", messages })).toThrow(
        "cannot be exported to XLIFF",
      );
    }
    expect(() =>
      exportCatalog({
        format: "xliff",
        locale: "fr",
        messages: {},
        sourceMessages: { s: "\u001B" },
      }),
    ).toThrow("cannot be exported to XLIFF");
    // Tabs and line breaks are fine, and PO still exports controls (escaped or as is).
    const ok = exportCatalog({ format: "xliff", locale: "fr", messages: { a: "x\ty\nz" } });
    expect(importCatalog(ok, "xliff").messages).toEqual({ a: "x\ty\nz" });
    expect(exportCatalog({ format: "po", locale: "fr", messages: { a: "x\u0001" } })).toContain(
      'msgid "a"',
    );
  });
});

describe("conflicting keys on import", () => {
  it("a key that is a message and the parent of another is an error, not a silent loss", () => {
    const po = 'msgid "a"\nmsgstr "A"\n\nmsgid "a.b"\nmsgstr "AB"\n';
    expect(() => importCatalog(po, "po")).toThrow('The keys "a" and "a.b" conflict');
    const reversed = 'msgid "a.b"\nmsgstr "AB"\n\nmsgid "a"\nmsgstr "A"\n';
    expect(() => importCatalog(reversed, "po")).toThrow('The keys "a" and "a.b" conflict');
    // Flat output has no nesting, so both keys stay.
    expect(importCatalog(po, "po", { unflatten: false }).messages).toEqual({ a: "A", "a.b": "AB" });
    // An escaped dot is part of the segment: "a\.b" is the flat key "a.b", no conflict.
    expect(
      importCatalog('msgid "a"\nmsgstr "A"\n\nmsgid "a\\\\.b"\nmsgstr "AB"\n', "po").messages,
    ).toEqual({ a: "A", "a.b": "AB" });
  });
});
