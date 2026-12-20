import { describe, expect, it } from "vitest";
import { createIntl, defineI18n, escapingSyntax, simpleSyntax } from "../../src/core/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";

const name = `<img src=x onerror="alert('x')">&`;
const escaped = "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;";
const bold = (children: unknown): string => `<b>${String(children)}</b>`;

describe("escapingSyntax", () => {
  it("escapes string arguments for HTML strings, with every syntax", () => {
    const simple = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi {name}, <b>{count}</b>" } },
      syntax: escapingSyntax(simpleSyntax),
    });
    expect(simple.t("hi", { name, count: 3, b: bold })).toBe(`Hi ${escaped}, <b>3</b>`);
    const icu = createIntl({
      defaultLocale: "en",
      locales: { en: { hi: "Hi {name}: {count, plural, one {# item} other {# items}}" } },
      syntax: escapingSyntax(createICUSyntax()),
    });
    expect(icu.t("hi", { name, count: 2 })).toBe(`Hi ${escaped}: 2 items`);
    const i18next = createIntl({
      defaultLocale: "en",
      locales: {
        en: { hi: "Hi {{name}}", items_one: "{{count}} item", items_other: "{{count}} items" },
      },
      syntax: escapingSyntax(i18nextSyntax),
    });
    expect(i18next.t("hi", { name })).toBe(`Hi ${escaped}`);
    // i18next's plural keys still resolve: `resolveKey` comes along.
    expect(i18next.t("items", { count: 2 })).toBe("2 items");
  });

  it("keeps the syntax's id, leaves the message text and the call's params alone", () => {
    const syntax = escapingSyntax(simpleSyntax);
    expect(syntax.id).toBe("simple");
    const params = { name: "<i>" };
    expect(syntax.format("<b>{name}</b> & co", { ...params, b: bold }, "en")).toBe(
      "<b>&lt;i&gt;</b> & co",
    );
    expect(params).toEqual({ name: "<i>" });
    expect(syntax.formatToParts?.("{name}", params, "en")).toEqual([
      { type: "text", value: "&lt;i&gt;" },
    ]);
  });

  it("works through defineI18n", () => {
    const i18n = defineI18n({
      locales: ["en"],
      messages: { hi: "Hi {name}" },
      syntax: escapingSyntax(simpleSyntax),
    });
    expect(i18n.intl.t("hi", { name: "<script>" })).toBe("Hi &lt;script&gt;");
  });
});
