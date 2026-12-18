import { describe, expectTypeOf, it } from "vitest";
import { catalogFromGlob, lazyMessages, type IntlInstance } from "../../src/core/index.js";
import { defineI18n } from "../../src/providers/react/index.js";
import {
  namespaceChunks,
  namespacePreloadLinks as chunkLinks,
} from "../../src/split/chunks/index.js";
import {
  createNamespaceSet,
  type DehydratedNamespaces,
  hydrateNamespaces,
  type NamespaceOf,
  type NamespacePreloadLink,
  namespacePreloadLinks,
  splitCatalog,
  type SplitCatalog,
  splitNamespaces,
} from "../../src/split/index.js";

type Contract = {
  readonly pages: {
    readonly home: { readonly title: "Home"; readonly hello: "Hi {name}" };
    readonly auth: { readonly title: string };
  };
  readonly common: { readonly ok: string };
};

declare const lazyGlob: Record<string, () => Promise<unknown>>;
declare const eagerGlob: Record<string, unknown>;

const i18n = defineI18n({
  locales: ["en", "th"],
  messages: lazyMessages<Contract>(),
  load: splitNamespaces(lazyGlob, { pattern: "locales/{namespace}/{locale}.ts" }),
});

describe("split namespaces", () => {
  it("splitCatalog takes a lazy glob, catalogFromGlob an eager one", () => {
    expectTypeOf(splitCatalog(lazyGlob, { locale: "th" })).toEqualTypeOf<SplitCatalog>();
    // @ts-expect-error -- an eager glob holds modules, not imports
    splitCatalog(eagerGlob);
    expectTypeOf(catalogFromGlob(eagerGlob, { locale: "th" })).toEqualTypeOf<
      Record<string, unknown>
    >();
  });

  it("preload takes the namespaces useTranslations takes", () => {
    expectTypeOf(i18n.preload("th", { namespaces: ["pages.home", "common"] })).toEqualTypeOf<
      Promise<IntlInstance<Contract, "en" | "th">>
    >();
    // @ts-expect-error -- not a namespace of the catalog
    void i18n.preload("th", { namespaces: ["pages.nope"] });
    // @ts-expect-error -- a leaf key is not a namespace
    void i18n.preload("th", { namespaces: ["common.ok"] });
    // @ts-expect-error -- not a locale
    void i18n.preload("fr", { namespaces: ["common"] });
  });

  it("a namespace set is typed like preload", () => {
    const request = createNamespaceSet(i18n);
    void request.preload("en", ["pages.auth"]);
    // @ts-expect-error -- not a namespace of the catalog
    void request.preload("en", ["auth"]);
    // @ts-expect-error -- not a locale
    void request.preload("fr", ["common"]);
    expectTypeOf(request.isLoaded("en", ["pages.auth", "common"])).toEqualTypeOf<boolean>();
    // @ts-expect-error -- not a namespace of the catalog
    request.isLoaded("en", ["auth"]);
    // @ts-expect-error -- not a locale
    request.isLoaded("fr", ["common"]);
    expectTypeOf(request.dehydrate()).toEqualTypeOf<DehydratedNamespaces>();
    expectTypeOf(namespacePreloadLinks(namespaceChunks, request)).toEqualTypeOf<
      NamespacePreloadLink[]
    >();
    expectTypeOf(namespacePreloadLinks(namespaceChunks, request.dehydrate())).toEqualTypeOf<
      NamespacePreloadLink[]
    >();
    expectTypeOf(chunkLinks(request)).toEqualTypeOf<NamespacePreloadLink[]>();
    expectTypeOf(chunkLinks(request.dehydrate())).toEqualTypeOf<NamespacePreloadLink[]>();
    expectTypeOf<NamespaceOf<typeof i18n>>().toEqualTypeOf<
      "pages" | "pages.home" | "pages.auth" | "common"
    >();
    expectTypeOf(hydrateNamespaces(i18n, JSON.parse("{}"))).toEqualTypeOf<Promise<void>>();
  });

  it("useTranslations keeps its namespace and key types", () => {
    const t = i18n.useTranslations("pages.home");
    expectTypeOf(t).toBeCallableWith("title");
    expectTypeOf(t).toBeCallableWith("hello", { name: "Ada" });
    // @ts-expect-error -- `hello` needs `name`
    t("hello");
    // @ts-expect-error -- a key of another namespace
    t("ok");
    // @ts-expect-error -- not a namespace
    i18n.useTranslations("pages.nope");
  });
});
