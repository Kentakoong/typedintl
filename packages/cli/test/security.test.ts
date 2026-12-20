import { describe, expect, it } from "vitest";
import { unflattenMessages } from "../src/catalog/flatten.js";
import { exportCatalog, importCatalog } from "../src/convert/tms.js";

describe("@typedintl/cli security hardening", () => {
  it("blocks prototype pollution in unflattenMessages and JSON/PO imports", () => {
    const res = unflattenMessages({
      "__proto__.polluted": "yes",
      "constructor.prototype.polluted2": "yes",
      "prototype.polluted3": "yes",
      "common.greeting": "Hello",
    });

    // `constructor` and `prototype` are keys like any other: own properties, no pollution.
    expect(res).toEqual({
      constructor: { prototype: { polluted2: "yes" } },
      prototype: { polluted3: "yes" },
      common: { greeting: "Hello" },
    });
    expect(Object.hasOwn(res, "constructor")).toBe(true);
    expect(Reflect.get({}, "polluted")).toBeUndefined();
    expect(Reflect.get({}, "polluted2")).toBeUndefined();
    expect(Reflect.get({}, "polluted3")).toBeUndefined();

    const importedJson = importCatalog(
      '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"ok":"fine"}',
      "json",
    );
    expect(importedJson.messages).toEqual({
      constructor: { prototype: { polluted2: "yes" } },
      ok: "fine",
    });
    expect(Reflect.get({}, "polluted")).toBeUndefined();
    expect(Reflect.get({}, "polluted2")).toBeUndefined();
  });

  it("disables external entity / DTD expansion (XXE) in XLIFF import while keeping XML roundtrip", () => {
    const xxePayload = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE foo [<!ENTITY xxe "SECRET_FILE_CONTENT">]>',
      '<xliff version="1.2">',
      '  <file target-language="fr">',
      "    <body>",
      '      <trans-unit id="greeting">',
      "        <source>Hello</source>",
      "        <target>&xxe; &amp; &lt;b&gt;ok&lt;/b&gt;</target>",
      "      </trans-unit>",
      "    </body>",
      "  </file>",
      "</xliff>",
    ].join("\n");

    const parsed = importCatalog(xxePayload, "xliff");
    expect(parsed.locale).toBe("fr");
    expect(parsed.messages["greeting"]).toBe("&xxe; & <b>ok</b>");

    const exported = exportCatalog({
      locale: "fr",
      defaultLocale: "en",
      messages: { greeting: "Bonjour <Tom & Jerry>" },
      sourceMessages: { greeting: "Hello <Tom & Jerry>" },
      format: "xliff",
    });
    const roundtrip = importCatalog(exported, "xliff");
    expect(roundtrip.locale).toBe("fr");
    expect(roundtrip.messages["greeting"]).toBe("Bonjour <Tom & Jerry>");
  });

  it("prevents PO comment injection through CR/LF in source messages and escapes CR in msgid/msgstr", () => {
    const exported = exportCatalog({
      locale: "fr",
      messages: { greeting: "Bonjour\rmsg" },
      sourceMessages: { greeting: 'Hello\rmsgid "evil"\nmsgstr "pwned"\r\nmore' },
      format: "po",
    });
    expect(exported).not.toContain("\r");
    const lines = exported.split("\n");
    expect(lines.filter((line) => line.startsWith("msgid "))).toEqual([
      'msgid ""',
      'msgid "greeting"',
    ]);
    expect(lines.filter((line) => line.startsWith("#. source:"))).toHaveLength(1);
    expect(importCatalog(exported, "po").messages["greeting"]).toBe("Bonjour\rmsg");
  });
});
