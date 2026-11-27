import { describe, expect, it } from "vitest";
import { exportCatalog, importCatalog, unflattenMessages } from "../src/tms.js";

describe("@typedintl/cli security hardening", () => {
  it("blocks prototype pollution in unflattenMessages and JSON/PO imports", () => {
    const res = unflattenMessages({
      "__proto__.polluted": "yes",
      "constructor.prototype.polluted2": "yes",
      "prototype.polluted3": "yes",
      "common.greeting": "Hello",
    });

    expect(res).toEqual({ common: { greeting: "Hello" } });
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["polluted2"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["polluted3"]).toBeUndefined();

    const importedJson = importCatalog(
      '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"ok":"fine"}',
      "json",
    );
    expect(importedJson.messages).toEqual({ ok: "fine" });
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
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
});
