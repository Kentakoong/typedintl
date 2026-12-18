import { createElement, Suspense } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defineI18n, type Namespace } from "../../src/core/index.js";
import { defineNamespace, namespaces } from "../../src/namespace/index.js";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { runWithLocale } from "../../src/server/index.js";

/** What the build plugin puts in place of `import checkout from "./locales/en/checkout"`. */
const checkout: Namespace<{
  readonly title: "Checkout";
  readonly card: { readonly pay: "Pay now" };
}> = defineNamespace("next-test:checkout", {
  en: () => Promise.resolve({ default: { title: "Checkout", card: { pay: "Pay now" } } }),
  de: () => Promise.resolve({ default: { title: "Kasse", card: { pay: "Jetzt bezahlen" } } }),
});

const config = { locales: ["en", "de"], defaultLocale: "en" } as const;

async function html(stream: ReadableStream<Uint8Array>): Promise<string> {
  await (stream as ReadableStream & { allReady?: Promise<void> }).allReady;
  return new Response(stream).text();
}

describe("createNextIntl in namespace mode (defineI18n without messages)", () => {
  it("server: getTranslations(namespace) loads it in the request locale, with a subtree", async () => {
    const { getTranslations } = ServerNext.createNextIntl(
      defineI18n({ load: namespaces(), config }),
    );
    const [title, pay, explicit] = await runWithLocale("de", async () => [
      (await getTranslations(checkout))("title"),
      (await getTranslations(checkout, "card"))("pay"),
      (await getTranslations({ locale: "en", namespace: checkout }))("title"),
    ]);
    expect([title, pay, explicit]).toEqual(["Kasse", "Jetzt bezahlen", "Checkout"]);
  });

  it("client: useTranslations(namespace) renders the provider's locale on the server", async () => {
    const { IntlProvider, useTranslations } = ClientNext.createNextIntl(
      defineI18n({ load: namespaces(), config }),
    );
    function Pay() {
      return createElement("p", null, useTranslations(checkout, "card")("pay"));
    }
    const tree = createElement(
      IntlProvider,
      { messages: { locale: "de", catalog: {} } },
      createElement(Suspense, { fallback: "…" }, createElement(Pay)),
    );
    expect(await html(await renderToReadableStream(tree))).toContain("Jetzt bezahlen");
  });
});
