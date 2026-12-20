import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  defineErrors,
  errorMessages,
  p,
  type CheckErrorMessagePart,
  type ErrorCatalogIssues,
  type ExcessErrorKeys,
  type Presentation,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["cart"],
  enums: { reason: ["expired", "used"] },
  context: { unsavedWork: p.boolean() },
  codes: {
    "cart.stale": { status: 409, params: { reason: p.enum("reason"), count: p.integer() } },
  },
});
type ApiErrors = typeof apiErrors;

const base = {
  cart: {
    stale: { message: "{reason, select, expired {Expired.} other {Changed.}} {count}" },
  },
  generic: {
    client: { title: "Request not processed", message: "Check and try again." },
    server: { message: "Something went wrong." },
    network: { message: "Offline." },
    404: { title: "Not found", message: "Gone." },
    409: {
      message: "{unsavedWork, select, true {Save first.} other {Refresh the page.}}",
    },
  },
  support: "{id}",
} as const;

type Issues<T> = ErrorCatalogIssues<ApiErrors, T, "icu">;

describe("enum params in messages", () => {
  it("refuse printing and selecting on one enum, however the braces are spaced", () => {
    type Spaced = Issues<{
      cart: { stale: { message: "{ reason } {reason, select, expired {E} other {O}} {count}" } };
      generic: typeof base.generic;
      support: "{id}";
    }>;
    expectTypeOf<Spaced>().toEqualTypeOf<
      | "[typedintl] errors.cart.stale.message both prints {reason} and selects on it: a select on an enum param sees its wire value and printing it shows its label, so do one"
      | "[typedintl] errors.enums.reason.expired label is missing"
      | "[typedintl] errors.enums.reason.used label is missing"
    >();
  });

  it("refuse a select case that is not a value of the enum", () => {
    type Extra = Issues<{
      cart: {
        stale: { message: "{reason, select, expired {E} refund {R} other {O}} {count}" };
      };
      generic: typeof base.generic;
      support: "{id}";
    }>;
    expectTypeOf<Extra>().toEqualTypeOf<'[typedintl] errors.cart.stale.message selects on {reason} with case "refund", which is not a value of enum "reason"'>();
  });
});

describe("generic copy", () => {
  it("takes a message and a title per status class or 4xx/5xx status", () => {
    expectTypeOf<Issues<typeof base>>().toEqualTypeOf<never>();
    errorMessages(apiErrors, icuSyntax)(base);
  });

  it("requires each class's message, and uses only context params", () => {
    type NoNetwork = Issues<
      Omit<typeof base, "generic"> & {
        generic: { client: { message: "c" }; server: { message: "s" } };
      }
    >;
    expectTypeOf<NoNetwork>().toEqualTypeOf<"[typedintl] errors.generic.network.message is missing">();
    type CodeParam = Issues<
      Omit<typeof base, "generic"> & {
        generic: Omit<typeof base.generic, 404> & {
          404: { title: "Gone {count}"; message: "Gone." };
        };
      }
    >;
    expectTypeOf<CodeParam>().toEqualTypeOf<"[typedintl] errors.generic.404.title may only use context params (it stands in for any problem)">();
  });

  it("refuses the old string form and keys that are no class or status", () => {
    // @ts-expect-error -- generic.client is { message, title? }, not a string
    errorMessages(apiErrors, icuSyntax)({ ...base, generic: { ...base.generic, client: "c" } });
    const teapot = { ...base, generic: { ...base.generic, teapot: { message: "t" } } } as const;
    // @ts-expect-error -- generic.teapot is no status class or status
    errorMessages(apiErrors, icuSyntax)(teapot);
  });
});

describe("client options and presentations", () => {
  it("take a time zone function and formatters that hide a value with null", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locale: "en",
      locales: { en: { errors: base } },
      syntax: icuSyntax,
    });
    const errors = createErrorClient(apiErrors, {
      intl,
      timeZone: () => "Asia/Bangkok",
      formatters: { datetime: () => null, date: () => undefined },
      context: { unsavedWork: false },
    });
    expectTypeOf<ReturnType<typeof errors.present>>().toEqualTypeOf<Presentation<ApiErrors>>();
    expectTypeOf<Presentation<ApiErrors>["contextUsed"]>().toEqualTypeOf<
      readonly "unsavedWork"[] | undefined
    >();
  });
});

describe("review fixes", () => {
  it("checks unquoted status keys like any other key", () => {
    type Typo = ExcessErrorKeys<
      ApiErrors,
      Omit<typeof base, "generic"> & {
        generic: typeof base.generic & { 410: { mesage: "typo" }; 399: { message: "x" } };
      }
    >;
    expectTypeOf<Typo>().toEqualTypeOf<"generic.410.mesage" | "generic.399.message">();
    type TooHigh = ExcessErrorKeys<
      ApiErrors,
      Omit<typeof base, "generic"> & { generic: typeof base.generic & { 600: { message: "x" } } }
    >;
    expectTypeOf<TooHigh>().toEqualTypeOf<"generic.600.message">();
    const typo = { ...base, generic: { ...base.generic, 410: { mesage: "typo" } } } as const;
    // @ts-expect-error -- generic.410.mesage is not in the contract
    errorMessages(apiErrors, icuSyntax)(typo);
  });

  it("refuses a boolean select case other than true, false and other", () => {
    type Ture = Issues<
      Omit<typeof base, "generic"> & {
        generic: Omit<typeof base.generic, 409> & {
          409: { message: "{unsavedWork, select, ture {Save first.} other {Refresh.}}" };
        };
      }
    >;
    expectTypeOf<Ture>().toEqualTypeOf<'[typedintl] errors.generic.409.message selects on {unsavedWork} with case "ture", which is not true, false or other'>();
  });
});

describe("select cases on context params in titles and actions", () => {
  const themed = defineErrors({
    name: "shop-api",
    version: "1.0.0",
    domains: ["cart"],
    enums: { theme: ["dark", "light"] },
    context: { unsavedWork: p.boolean(), theme: p.enum("theme") },
    codes: { "cart.stale": { status: 409 } },
  });
  const generic = {
    client: { message: "Check and try again." },
    server: { message: "Something went wrong." },
    network: { message: "Offline." },
  } as const;

  it("refuses a case the boolean or enum cannot take, as in messages and generic copy", () => {
    type Bad = ErrorCatalogIssues<
      typeof themed,
      {
        cart: {
          stale: {
            message: "Changed.";
            title: "{unsavedWork, select, ture {Save first} other {Changed}}";
            action: "{theme, select, dark {Dim} bogus {Bogus} other {Reload}}";
          };
        };
        generic: typeof generic;
        support: "{id}";
      },
      "icu"
    >;
    expectTypeOf<Bad>().toEqualTypeOf<
      | '[typedintl] errors.cart.stale.title selects on {unsavedWork} with case "ture", which is not true, false or other'
      | '[typedintl] errors.cart.stale.action selects on {theme} with case "bogus", which is not a value of enum "theme"'
    >();
    type Good = ErrorCatalogIssues<
      typeof themed,
      {
        cart: {
          stale: {
            message: "Changed.";
            title: "{unsavedWork, select, true {Save first} other {Changed}}";
            action: "{theme, select, dark {Dim} light {Light} other {Reload}}";
          };
        };
        generic: typeof generic;
        support: "{id}";
      },
      "icu"
    >;
    expectTypeOf<Good>().toEqualTypeOf<never>();
  });

  it("refuses such a case in the support text too", () => {
    type Support = ErrorCatalogIssues<
      typeof themed,
      {
        cart: { stale: { message: "Changed." } };
        generic: typeof generic;
        support: "{theme, select, dark {Ref} bogus {Bogus} other {Error ID}}: {id}";
      },
      "icu"
    >;
    expectTypeOf<Support>().toEqualTypeOf<'[typedintl] errors.support selects on {theme} with case "bogus", which is not a value of enum "theme"'>();
    type Part = CheckErrorMessagePart<
      typeof themed,
      { support: "{unsavedWork, select, ture {Saved} other {Error ID}}: {id}" },
      "icu"
    >;
    expectTypeOf<
      keyof Part
    >().toEqualTypeOf<'[typedintl] errors.support selects on {unsavedWork} with case "ture", which is not true, false or other'>();
  });

  it("refuses a number format on a boolean or enum context param in every slot", () => {
    type Formatted = ErrorCatalogIssues<
      typeof themed,
      {
        cart: {
          stale: {
            message: "{unsavedWork, selectordinal, one {#st} other {#th}}";
            title: "{unsavedWork, selectordinal, one {#st} other {#th}}";
            action: "{theme, plural, one {One} other {Many}}";
          };
        };
        generic: typeof generic & { 409: { message: "{theme, number}" } };
        // A number format prints the enum, so its labels are needed (as typedintl check says).
        enums: { theme: { dark: "Dark"; light: "Light" } };
        support: "{unsavedWork, selectordinal, one {#st} other {#th}} {id}";
      },
      "icu"
    >;
    expectTypeOf<Formatted>().toEqualTypeOf<
      | '[typedintl] errors.cart.stale.message uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
      | '[typedintl] errors.cart.stale.title uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
      | "[typedintl] errors.cart.stale.action uses {theme} as a number or date but enum params are text: write {theme} (its label) or a select over its values"
      | "[typedintl] errors.generic.409.message uses {theme} as a number or date but enum params are text: write {theme} (its label) or a select over its values"
      | '[typedintl] errors.support uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
    >();
  });

  it("words an enum given a number format alike in a code's message", () => {
    type InMessage = ErrorCatalogIssues<
      typeof themed,
      {
        cart: { stale: { message: "{theme, number}" } };
        generic: typeof generic;
        enums: { theme: { dark: "Dark"; light: "Light" } };
        support: "{id}";
      },
      "icu"
    >;
    expectTypeOf<InMessage>().toEqualTypeOf<"[typedintl] errors.cart.stale.message uses {theme} as a number or date but enum params are text: write {theme} (its label) or a select over its values">();
  });

  it("accepts what fits: every boolean case, nested selects, a prose select, part titles", () => {
    type Fits = ErrorCatalogIssues<
      typeof themed,
      {
        cart: {
          stale: {
            message: "Changed.";
            title: "{unsavedWork, select, true {Saved} false {Not saved} other {Changed}}";
            action: "{theme, select, dark {{unsavedWork, select, true {Save, dim} other {Dim}}} other {Reload}}";
          };
        };
        generic: typeof generic & { 409: { title: "Select another item"; message: "Pick again." } };
        support: "Error ID: {id}";
      },
      "icu"
    >;
    expectTypeOf<Fits>().toEqualTypeOf<never>();
    type Nested = ErrorCatalogIssues<
      typeof themed,
      {
        cart: {
          stale: {
            message: "Changed.";
            action: "{theme, select, dark {{unsavedWork, select, ture {Save} other {Dim}}} other {Reload}}";
          };
        };
        generic: typeof generic;
        support: "{id}";
      },
      "icu"
    >;
    expectTypeOf<Nested>().toEqualTypeOf<'[typedintl] errors.cart.stale.action selects on {unsavedWork} with case "ture", which is not true, false or other'>();
    type PartOk = CheckErrorMessagePart<
      typeof themed,
      {
        cart: {
          stale: {
            title: "{unsavedWork, select, true {Saved} false {Not saved} other {Changed}}";
            action: "{theme, select, dark {Dim} light {Light} other {Reload}}";
          };
        };
      },
      "icu"
    >;
    expectTypeOf<PartOk>().toEqualTypeOf<unknown>();
    type PartBad = CheckErrorMessagePart<
      typeof themed,
      {
        cart: {
          stale: {
            title: "{unsavedWork, select, ture {Saved} other {Changed}}";
            action: "{theme, select, dark {Dim} bogus {Bogus} other {Reload}}";
          };
        };
      },
      "icu"
    >;
    expectTypeOf<keyof PartBad>().toEqualTypeOf<
      | '[typedintl] errors.cart.stale.title selects on {unsavedWork} with case "ture", which is not true, false or other'
      | '[typedintl] errors.cart.stale.action selects on {theme} with case "bogus", which is not a value of enum "theme"'
    >();
  });

  it("checks generic copy in one part of a catalog spread over namespaces", () => {
    type Part = CheckErrorMessagePart<
      typeof themed,
      {
        generic: { 409: { message: "{unsavedWork, select, ture {Save first.} other {Reload.}}" } };
      },
      "icu"
    >;
    expectTypeOf<
      keyof Part
    >().toEqualTypeOf<'[typedintl] errors.generic.409.message selects on {unsavedWork} with case "ture", which is not true, false or other'>();
  });
});

describe("a boolean param printed as {flag}, as typedintl check reports it", () => {
  const flagged = defineErrors({
    name: "shop-api",
    version: "1.0.0",
    domains: ["cart"],
    context: { unsavedWork: p.boolean() },
    codes: { "cart.stale": { status: 409, params: { flag: p.boolean() } } },
  });
  const generic = {
    client: { message: "Check and try again." },
    server: { message: "Something went wrong." },
    network: { message: "Offline." },
  } as const;

  it("refuses a plain {flag} for a code or context param in every slot under ICU", () => {
    type Printed = ErrorCatalogIssues<
      typeof flagged,
      {
        cart: {
          stale: {
            message: "Flag {flag}, unsaved {unsavedWork}";
            title: "Unsaved: {unsavedWork}";
          };
        };
        generic: typeof generic & { 409: { message: "Unsaved { unsavedWork }" } };
        support: "{id} {unsavedWork}";
      },
      "icu"
    >;
    expectTypeOf<Printed>().toEqualTypeOf<
      | '[typedintl] errors.cart.stale.message uses {flag} but boolean params arrive as "true" | "false": write {flag, select, true {…} false {…} other {…}}'
      | '[typedintl] errors.cart.stale.message uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
      | '[typedintl] errors.cart.stale.title uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
      | '[typedintl] errors.generic.409.message uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
      | '[typedintl] errors.support uses {unsavedWork} but boolean params arrive as "true" | "false": write {unsavedWork, select, true {…} false {…} other {…}}'
    >();
  });

  it("accepts a select, and a plain placeholder in a syntax without select", () => {
    type Selected = ErrorCatalogIssues<
      typeof flagged,
      {
        cart: {
          stale: {
            message: "{flag, select, true {Flagged} other {{unsavedWork, select, true {Save} other {Ok}}}}";
          };
        };
        generic: typeof generic;
        support: "{id}";
      },
      "icu"
    >;
    expectTypeOf<Selected>().toEqualTypeOf<never>();
    type Simple = ErrorCatalogIssues<
      typeof flagged,
      {
        cart: { stale: { message: "Flag {flag}"; title: "Unsaved {unsavedWork}" } };
        generic: typeof generic;
        support: "{id}";
      }
    >;
    expectTypeOf<Simple>().toEqualTypeOf<never>();
  });
});
