import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { scanSourceFile, type ScanOptions } from "../../src/check/scanner.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import { catalogModule } from "../helpers/catalog-module.js";

function refs(code: string, options?: ScanOptions): string[] {
  return scanSourceFile("src/App.tsx", code, options).references.map(
    (ref) => `${ref.kind}:${ref.key}${ref.params === undefined ? "" : `(${ref.params.join(",")})`}`,
  );
}

describe("scanner: translation call forms", () => {
  it("recognises <expr>.t(...) on any object", () => {
    expect(
      refs(`
        intl.t("a.one");
        i18n.t("a.two", { n: 1 });
        this.props.intl.t("a.three");
        getIntl().t("a.four");
      `),
    ).toEqual(["key:a.one()", "key:a.two(n)", "key:a.three()", "key:a.four()"]);
  });

  it("recognises .t.scope/.t.list/.t.map/.t.match", () => {
    expect(
      refs(`
        intl.t.scope("nav")("home");
        intl.t.list("steps");
        intl.t.map("statuses");
        intl.t.match("statuses", "open");
      `),
    ).toEqual(["key:nav.home()", "scope:nav", "list:steps", "map:statuses", "match:statuses"]);
  });

  it("follows aliases, scoped aliases and destructuring", () => {
    expect(
      refs(`
        const translate = intl.t;
        translate("b.one");
        const again = translate;
        again("b.two");
        const nav = intl.t.scope("nav");
        nav("home");
        const deeper = nav.scope("menu");
        deeper("open");
        const { t: tr } = intl;
        tr("b.three");
        const { t } = useI18n();
        t("b.four");
      `),
    ).toEqual([
      "key:b.one()",
      "key:b.two()",
      "scope:nav",
      "key:nav.home()",
      "scope:nav.menu",
      "key:nav.menu.open()",
      "key:b.three()",
      "key:b.four()",
    ]);
  });

  it("ignores unrelated calls", () => {
    expect(refs(`translate("x"); items.map(fn); obj.tt("y"); intl["t"]("z");`)).toEqual([]);
  });

  it("supports translationFunctions for custom wrappers", () => {
    const code = `
      translate("c.one", { name });
      i18n.translate("c.two");
      $t("c.three");
      const { translate: tr } = useWrapper();
      tr("c.four");
    `;
    expect(refs(code)).toEqual([]);
    expect(refs(code, { translationFunctions: ["translate", "i18n.translate", "$t"] })).toEqual([
      "key:c.one(name)",
      "key:c.two()",
      "key:c.three()",
      "key:c.four()",
    ]);
  });

  it("keeps a hook's namespace through a destructured or member t", () => {
    expect(
      refs(`
        const { t } = useTranslations("auth.signin");
        t("title");
        const { t: tc } = await getTranslations({ namespace: "common" });
        tc("save");
        useTranslations("nav").t("home");
        const { t: dynamic } = useTranslations(namespace);
        dynamic("x");
        const { t: root } = intl;
        root("plain");
      `),
    ).toEqual(["key:auth.signin.title()", "key:common.save()", "key:nav.home()", "key:plain()"]);
  });

  it("supports translationHooks for hooks of the app's own", () => {
    const code = `
      const { t } = getServerTranslations("pages.home", controller);
      t("hero.title");
      const scoped = useAppTranslations("errors");
      scoped("generic");
    `;
    expect(refs(code)).toEqual(["key:hero.title()"]);
    expect(
      refs(code, { translationHooks: ["getServerTranslations", "useAppTranslations"] }),
    ).toEqual(["key:pages.home.hero.title()", "key:errors.generic()"]);
  });
});

describe("scanner: TypeScript syntax around calls", () => {
  it("sees calls inside as/satisfies/non-null, with type arguments and in typed bodies", () => {
    expect(
      refs(`
        type Labels = { a: string };
        interface Props { label: string }
        const label = t("ts.as") as string;
        const typed = t<string>("ts.generic", { n: 1 } satisfies Record<string, number>);
        const forced = intl.t("ts.nonNull")!;
        function view<T extends string>(value: T): T { return t("ts.body") as T; }
        class Store implements Props { label = t("ts.field"); }
      `),
    ).toEqual([
      "key:ts.as()",
      "key:ts.generic(n)",
      "key:ts.nonNull()",
      "key:ts.body()",
      "key:ts.field()",
    ]);
  });
});

describe("check with member-call translators", () => {
  it("reports missing params, undefined keys and no false unused-key", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({
        greet: "Hi {name}",
        used: "Used",
        nav: { home: "Home" },
        wrapped: "Wrapped",
      }),
      "src/App.tsx": `
        intl.t("greet");
        const translate = intl.t;
        translate("used");
        intl.t.scope("nav")("home");
        intl.t("nope");
        myT("wrapped");
      `,
      "typedintl.config.json": "{}",
    });
    const result = await checkProject(sources, {
      workers: false,
      translationFunctions: ["myT"],
    });
    const summary = result.diagnostics.map((d) => `${d.rule}:${d.key ?? ""}`);
    expect(summary).toContain("missing-param:greet");
    expect(summary).toContain("undefined-key:nope");
    expect(summary.filter((line) => line.startsWith("unused-key"))).toEqual([]);
  });
});
