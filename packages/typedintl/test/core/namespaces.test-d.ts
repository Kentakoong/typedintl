import { describe, expectTypeOf, it } from "vitest";
import { defineConfig } from "../../src/config/index.js";
import {
  type BundledNamespace,
  defaultWords,
  defineI18n,
  defineMessages,
  type LocaleShape,
  type Namespace,
  type TranslationOf,
  type WordsOf,
} from "../../src/core/index.js";
import {
  namespaceChunks,
  namespacePreloadLinks as chunkLinks,
} from "../../src/namespace/chunks/index.js";
import {
  bundledWords,
  createNamespaceSet,
  hydrateNamespaces,
  type NamespacePreloadLink,
  namespacePreloadLinks,
  namespaces,
} from "../../src/namespace/index.js";
import de from "../fixtures/namespaces/checkout/de.js";
import checkout from "../fixtures/namespaces/checkout/en.js";

type CheckoutWords = {
  readonly title: "Checkout";
  readonly total: "Total: {amount}";
  readonly items_one: "{count} item";
  readonly items_other: "{count} items";
  readonly payment: {
    readonly card: { readonly label: "Card number"; readonly expired: "Expired {days} days ago" };
  };
};

describe("namespace handles", () => {
  it("defineMessages infers the words as written, without `as const`", () => {
    const home = defineMessages({ title: "Home", nested: { deep: "Deep {name}" } });
    expectTypeOf(home).toEqualTypeOf<
      Namespace<{ readonly title: "Home"; readonly nested: { readonly deep: "Deep {name}" } }>
    >();
    expectTypeOf(checkout).toEqualTypeOf<Namespace<CheckoutWords>>();
    expectTypeOf<WordsOf<typeof checkout>>().toEqualTypeOf<CheckoutWords>();
    // @ts-expect-error -- not an object of messages
    defineMessages("Home");
  });

  it("is a namespace only when made by defineMessages (or the plugin), not by its shape", () => {
    const lookalike = { kind: "typedintl/namespace" } as const;
    // @ts-expect-error -- an object with the same `kind` carries no words
    i18n.intl.t.scope(lookalike);
    // @ts-expect-error -- nor is it a namespace to load
    void i18n.intl.loadNamespace(lookalike);
    expectTypeOf<WordsOf<typeof checkout>>().toEqualTypeOf<CheckoutWords>();
  });

  it("does not let the words be read off the handle", () => {
    // @ts-expect-error -- the import is the namespace, not its words
    void checkout.title;
  });

  it("LocaleShape of an imported handle shapes the other locales' modules", () => {
    expectTypeOf(de).toExtend<LocaleShape<typeof checkout>>();
    expectTypeOf<LocaleShape<typeof checkout>>().toEqualTypeOf<LocaleShape<CheckoutWords>>();
    const missing: LocaleShape<typeof checkout> = {
      title: "Kasse",
      total: "Summe: {amount}",
      items_other: "{count} Artikel",
      // @ts-expect-error -- `payment.card.expired` is missing
      payment: { card: { label: "Kartennummer" } },
    };
    const extra: LocaleShape<typeof checkout> = {
      ...de,
      // @ts-expect-error -- not a key of the default locale's module
      subtitle: "Extra",
    };
    const nested: LocaleShape<typeof checkout> = {
      ...de,
      // @ts-expect-error -- a message where the default locale has a group
      payment: "Zahlung",
    };
    void [missing, extra, nested];
  });
});

describe("TranslationOf: another language's plain words", () => {
  const shop = defineMessages({
    title: "Shop",
    total: "Total: {amount, number}",
    terms: "Read the <link>terms</link>",
    cart: { items: "{count, plural, one {# item} other {# items}}" },
  });

  it("accepts plain words with the same keys, placeholders and tags", () => {
    const words = {
      title: "Laden",
      total: "Summe: {amount, number}",
      terms: "Lies die <link>Bedingungen</link>",
      cart: { items: "{count, plural, one {# Artikel} other {# Artikel}}" },
    } satisfies TranslationOf<typeof shop>;
    expectTypeOf(words.title).toEqualTypeOf<string>();
  });

  it("rejects a missing key, a renamed placeholder and a dropped tag", () => {
    void ({
      title: "Laden",
      total: "Summe: {amount, number}",
      terms: "Lies die <link>Bedingungen</link>",
      // @ts-expect-error -- `cart.items` is missing
      cart: {},
    } satisfies TranslationOf<typeof shop>);
    void ({
      title: "Laden",
      // @ts-expect-error -- `{amount}` renamed to `{sum}`
      total: "Summe: {sum, number}",
      terms: "Lies die <link>Bedingungen</link>",
      cart: { items: "{count, plural, one {# Artikel} other {# Artikel}}" },
    } satisfies TranslationOf<typeof shop>);
    void ({
      title: "Laden",
      total: "Summe: {amount, number}",
      // @ts-expect-error -- the `<link>` tag is dropped
      terms: "Lies die Bedingungen",
      cart: { items: "{count, plural, one {# Artikel} other {# Artikel}}" },
    } satisfies TranslationOf<typeof shop>);
  });

  it("matches a placeholder or tag by its whole name, and a tag with its end", () => {
    const page = defineMessages({
      greet: "Hello {name}",
      terms: "Read <link>the terms</link>",
      line: "One<br/>two",
      items: "{count, plural, one {# item} other {# items}}",
    });
    const fine = {
      greet: "Hallo {{name}}",
      terms: "Lies <link>die Bedingungen</link>",
      line: "Eins<br />zwei",
      // A plural in the main language may be a plain argument in another.
      items: "{count} Artikel",
    } satisfies TranslationOf<typeof page>;
    void fine;
    void ({
      // @ts-expect-error -- `{name}` renamed to `{nameX}`
      greet: "Hallo {nameX}",
      terms: "Lies <link>die Bedingungen</link>",
      line: "Eins<br/>zwei",
      items: "{count, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
    void ({
      greet: "Hallo {name}",
      // @ts-expect-error -- `<link>` renamed to `<linkx>`
      terms: "Lies <linkx>die Bedingungen</linkx>",
      line: "Eins<br/>zwei",
      items: "{count, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
    void ({
      greet: "Hallo {name}",
      // @ts-expect-error -- the closing `</link>` is dropped
      terms: "Lies <link>die Bedingungen",
      line: "Eins<br/>zwei",
      items: "{count, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
    void ({
      greet: "Hallo {name}",
      terms: "Lies <link>die Bedingungen</link>",
      // @ts-expect-error -- `<br/>` written as a tag that opens
      line: "Eins<br>zwei",
      items: "{count, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
    void ({
      greet: "Hallo {name}",
      terms: "Lies <link>die Bedingungen</link>",
      line: "Eins<br/>zwei",
      // @ts-expect-error -- `{count}` renamed to `{counter}`
      items: "{counter, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
  });

  it("accepts a placeholder written with spaces inside its braces, as ICU does", () => {
    const page = defineMessages({
      spaced: "Hi { name }",
      plain: "Hello {name}",
      nested: "Hi {{ name }}",
      count: "{ count, plural, other {# items} }",
    });
    const fine = {
      spaced: "Hej { name }",
      plain: "Hallo { name }",
      nested: "Hallo {{ name }}",
      count: "{ count , plural, other {# Artikel} }",
    } satisfies TranslationOf<typeof page>;
    void fine;
    void ({
      spaced: "Hej {name}",
      plain: "Hallo {name}",
      nested: "Hallo {{name}}",
      count: "{count, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
    void ({
      // @ts-expect-error -- `{ name }` renamed to `{ nameX }`
      spaced: "Hej { nameX }",
      plain: "Hallo {name}",
      nested: "Hallo {{name}}",
      count: "{count, plural, other {# Artikel}}",
    } satisfies TranslationOf<typeof page>);
  });

  it("leaves to `typedintl check` what only parsing the translation finds", () => {
    const page = defineMessages({ greet: "Hello {name}" });
    // An extra placeholder, an escaped one and one only inside a branch: `icu-parity` reports them.
    void ({ greet: "Hallo {name} {surprise}" } satisfies TranslationOf<typeof page>);
    void ({ greet: "Hallo '{name}'" } satisfies TranslationOf<typeof page>);
    void ({ greet: "{x, select, other {{name}}}" } satisfies TranslationOf<typeof page>);
  });

  it("is plain words, not a namespace", () => {
    // @ts-expect-error -- a handle made by defineMessages is not another language's words
    void (defineMessages({ title: "Laden" }) satisfies TranslationOf<typeof shop>);
  });
});

const i18n = defineI18n({ load: namespaces(), locales: ["en", "de"] });

describe("translators over a namespace", () => {
  it("t.scope(namespace) and t.scope(namespace, subtree) type the same way", () => {
    const t = i18n.intl.t.scope(checkout);
    expectTypeOf(t).toBeCallableWith("total", { amount: 1 });
    // @ts-expect-error -- `total` needs `amount`
    t("total");
    const payment = i18n.forLocale("de").t.scope(checkout, "payment");
    expectTypeOf(payment).toBeCallableWith("card.label");
    // @ts-expect-error -- a key outside the subtree
    payment("title");
    // @ts-expect-error -- not a subtree of the namespace
    i18n.intl.t.scope(checkout, "nope");
  });

  it("a namespace scoped from a scoped translator types by its own words", () => {
    const common = defineMessages({ hello: "Hello {name}" });
    const t = i18n.intl.t.scope(checkout, "payment").scope(common);
    expectTypeOf(t).toBeCallableWith("hello", { name: "Ada" });
    // @ts-expect-error -- a key of the outer scope, not of `common`
    t("card.label");
  });

  it("loadNamespace(namespace) resolves to the namespace's translator", async () => {
    const t = await i18n.intl.loadNamespace(checkout);
    expectTypeOf(t).toBeCallableWith("payment.card.label");
    // @ts-expect-error -- `total` needs `amount`
    t("total");
    const tDe = await i18n.forLocale("de").loadNamespace(checkout, "de");
    expectTypeOf(tDe).toBeCallableWith("title");
    // @ts-expect-error -- not a locale of the app
    void i18n.intl.loadNamespace(checkout, "fr");
  });

  it("an app without messages has no string scopes or keys", () => {
    const config = defineConfig({ locales: ["en", "de"], defaultLocale: "en" });
    const fromConfig = defineI18n({ load: namespaces(), config });
    // @ts-expect-error -- no catalog types a key
    fromConfig.intl.t("title");
    // @ts-expect-error -- namespaces are imports, not names
    fromConfig.intl.t.scope("checkout");
    expectTypeOf(fromConfig.intl.t.scope(checkout)).toBeCallableWith("title");
  });

  it("preload and namespace sets take namespaces and the app's locales", () => {
    void i18n.preload("de", { namespaces: [checkout] });
    // @ts-expect-error -- not a locale of the app
    void i18n.preload("fr", { namespaces: [checkout] });
    const set = createNamespaceSet(i18n);
    expectTypeOf(set.preload("de", [checkout])).toEqualTypeOf<Promise<void> | undefined>();
    // @ts-expect-error -- a name, not a namespace
    void set.preload("de", ["checkout"]);
    // @ts-expect-error -- not a locale of the app
    void set.preload("fr", [checkout]);
    expectTypeOf(set.isLoaded("de", [checkout])).toEqualTypeOf<boolean>();
    expectTypeOf(hydrateNamespaces(i18n, JSON.parse("{}"))).toEqualTypeOf<Promise<void>>();
    expectTypeOf(namespacePreloadLinks(namespaceChunks, set)).toEqualTypeOf<
      NamespacePreloadLink[]
    >();
    expectTypeOf(chunkLinks(set.dehydrate(), { code: [], locale: "de" })).toEqualTypeOf<
      NamespacePreloadLink[]
    >();
  });
});

describe("bundled namespaces", () => {
  const fatal = defineMessages({ title: "Broken", list: ["a", "b"] }, { bundled: true });

  it("is a namespace of the same words, everywhere one is taken", () => {
    expectTypeOf(fatal).toEqualTypeOf<
      BundledNamespace<{ readonly title: "Broken"; readonly list: readonly ["a", "b"] }>
    >();
    expectTypeOf(fatal).toExtend<Namespace<WordsOf<typeof fatal>>>();
    expectTypeOf(i18n.intl.t.scope(fatal)("title")).toExtend<string>();
    const words = { title: "พัง", list: ["ก", "ข"] } satisfies TranslationOf<typeof fatal>;
    expectTypeOf(words.title).toEqualTypeOf<string>();
  });

  it("bundledWords types any language's words, and takes only a bundled namespace", () => {
    const words = bundledWords(fatal);
    expectTypeOf<(typeof words)[string]["title"]>().toEqualTypeOf<string>();
    expectTypeOf<(typeof words)[string]["list"]>().toEqualTypeOf<readonly [string, string]>();
    // @ts-expect-error -- it loads: its words in every language are not in the code
    bundledWords(checkout);
    // @ts-expect-error -- as it is written: a plugin reads it from the source
    defineMessages({ title: "x" }, { bundled: false });
    // @ts-expect-error -- as above
    defineMessages({ title: "x" }, { bundled: true, eager: true });
  });
});

describe("defaultWords(namespace)", () => {
  it("types the namespace's default-locale words, and takes only a namespace", () => {
    expectTypeOf(defaultWords(checkout)).toEqualTypeOf<CheckoutWords>();
    expectTypeOf(defaultWords(checkout).payment.card.label).toEqualTypeOf<"Card number">();
    // @ts-expect-error -- words, not a namespace
    defaultWords({ title: "Checkout" });
  });
});
