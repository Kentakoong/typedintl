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
    expect(imported.skipped).toEqual({ untranslated: ["logout"], fuzzy: ["login"] });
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
    expect(imported.skipped).toEqual({ untranslated: ["a", "b", "c", "f"], fuzzy: ["d"] });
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
