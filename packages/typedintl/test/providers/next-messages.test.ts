import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { ICU_COMPILED_VERSION, parseICU } from "../../src/syntax/icu/index.js";
import { icuSyntax as precompiledIcuSyntax } from "../../src/syntax/icu/precompiled/index.js";
import { registerCompiled } from "../../src/syntax/icu/runtime/index.js";

describe("next getMessages() with precompiled ICU catalogs", () => {
  it("brings precompiled ICU messages along, so the parser-free client can format them", async () => {
    const template = "Bonjour {name}, unique-next-seed";
    const catalogFr = { home: { title: template } };
    const config = {
      defaultLocale: "en" as const,
      locales: { en: { home: { title: "Hello {name}" } }, fr: undefined },
      load: () => Promise.resolve(catalogFr),
    };
    const icu = { [template]: parseICU(template).ir };
    // The server registry knows the template (the build plugin registered it).
    registerCompiled(icu, ICU_COMPILED_VERSION);
    const server = ServerNext.createNextIntl({ ...config, syntax: precompiledIcuSyntax });
    expect(await server.getMessages({ locale: "fr" })).toEqual({
      locale: "fr",
      catalog: catalogFr,
      icu,
    });
    // A client realm that never loaded the fr chunk: only the payload carries the compiled form.
    const fresh = "Salut {name}, only-in-payload";
    const client = ClientNext.createNextIntl({ ...config, syntax: precompiledIcuSyntax });
    function Greeting() {
      return createElement("p", null, client.useTranslations("home")("title", { name: "Ada" }));
    }
    const html = renderToString(
      createElement(
        client.IntlProvider,
        {
          messages: {
            locale: "fr",
            catalog: { home: { title: fresh } },
            icu: { [fresh]: parseICU(fresh).ir },
          },
        },
        createElement(Greeting),
      ),
    );
    expect(html).toBe("<p>Salut Ada, only-in-payload</p>");
  });
});
