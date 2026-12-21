import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  defineErrors,
  errorMessages,
  p,
  type ErrorCatalogIssues,
  type ErrorParamFormatters,
  type MessageArgsOf,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const apiErrors = defineErrors({
  name: "school-api",
  version: "1.0.0",
  domains: ["trial", "template"],
  enums: { reason: ["expired", "used"], step: ["about", "payment"], unused: ["a", "b"] },
  codes: {
    "trial.unavailable": { status: 422, params: { reason: p.enum("reason") } },
    "template.in_use": {
      status: 409,
      params: { courses: p.list(p.string()), tags: p.list(p.string()).optional() },
    },
    "template.step": { status: 422, params: { step: p.enum("step"), total: p.integer() } },
  },
});
type ApiErrors = typeof apiErrors;

const base = {
  trial: {
    unavailable: {
      message: "{reason, select, expired {Ended.} used {Used.} other {Unavailable.}}",
    },
  },
  template: {
    in_use: { message: "{courses} {coursesCount, plural, one {uses} other {use}} this." },
    step: { message: "Finish {step} ({total})." },
  },
  enums: { step: { about: "About", payment: "Payment" } },
  generic: { client: { message: "c" }, server: { message: "s" }, network: { message: "n" } },
  support: "{id}",
} as const;

type Issues<T> = ErrorCatalogIssues<ApiErrors, T, "icu">;

describe("enum params in messages", () => {
  it("accept a select over the wire values, with labels only for enums a message prints", () => {
    expectTypeOf<Issues<typeof base>>().toEqualTypeOf<never>();
    errorMessages(apiErrors, icuSyntax)(base);
  });

  it("require every label of an enum a message prints", () => {
    type NoPayment = Issues<Omit<typeof base, "enums"> & { enums: { step: { about: "About" } } }>;
    expectTypeOf<NoPayment>().toEqualTypeOf<"[typedintl] errors.enums.step.payment label is missing">();
    // @ts-expect-error -- enums.step.payment is missing
    errorMessages(apiErrors, icuSyntax)({ ...base, enums: { step: { about: "About" } } });
  });

  it("refuse an enum that one message both prints and selects on", () => {
    type Both = Issues<
      Omit<typeof base, "trial"> & {
        trial: {
          unavailable: { message: "{reason, select, expired {Ended} other {{reason}}}." };
        };
      }
    >;
    expectTypeOf<Both>().toEqualTypeOf<
      | "[typedintl] errors.trial.unavailable.message both prints {reason} and selects on it: a select on an enum param sees its wire value and printing it shows its label, so do one"
      | "[typedintl] errors.enums.reason.expired label is missing"
      | "[typedintl] errors.enums.reason.used label is missing"
    >();
  });
});

describe("a number param printed plain", () => {
  it("is accepted, though a call's plain {name} takes a string", () => {
    // `Finish {step} ({total}).`: `total` is an integer the server sends, and `{total}` prints it.
    expectTypeOf<Issues<typeof base>>().toEqualTypeOf<never>();
    type Formatted = Issues<
      Omit<typeof base, "template"> & {
        template: {
          in_use: (typeof base)["template"]["in_use"];
          step: { message: "Finish {step} ({total, number})." };
        };
      }
    >;
    expectTypeOf<Formatted>().toEqualTypeOf<never>();
  });

  it("is still refused where text is selected on", () => {
    type Selected = Issues<
      Omit<typeof base, "template"> & {
        template: {
          in_use: (typeof base)["template"]["in_use"];
          step: { message: "{step} {total, select, other {x}}" };
        };
      }
    >;
    expectTypeOf<Selected>().toEqualTypeOf<"[typedintl] errors.template.step.message uses {total} as text but integer params are numbers: write {total}, {total, number} or a plural">();
  });
});

describe("the count of a list param", () => {
  it("is a number argument named <list>Count", () => {
    expectTypeOf<MessageArgsOf<ApiErrors, "template.in_use">>().toEqualTypeOf<{
      readonly courses: string;
      readonly coursesCount: number;
    }>();
  });

  it("follows the list: text is refused, and an optional list has an optional count", () => {
    type AsText = Issues<
      Omit<typeof base, "template"> & {
        template: {
          in_use: { message: "{courses} {coursesCount, select, other {x}}" };
          step: { message: "{step} {total}" };
        };
      }
    >;
    expectTypeOf<AsText>().toEqualTypeOf<"[typedintl] errors.template.in_use.message uses {coursesCount} as text but integer params are numbers: write {coursesCount}, {coursesCount, number} or a plural">();
    type OptionalCount = Issues<
      Omit<typeof base, "template"> & {
        template: {
          in_use: { message: "{courses} {tagsCount, number}" };
          step: { message: "{step} {total}" };
        };
      }
    >;
    expectTypeOf<OptionalCount>().toEqualTypeOf<"[typedintl] errors.template.in_use.message uses {tagsCount}: optional params cannot appear in messages">();
    type NotAList = Issues<
      Omit<typeof base, "template"> & {
        template: {
          in_use: { message: "{courses}" };
          step: { message: "{step} {totalCount, number}" };
        };
      }
    >;
    expectTypeOf<NotAList>().toEqualTypeOf<"[typedintl] errors.template.step.message uses {totalCount}, which is not a param of template.step">();
  });
});

describe("the formatters option", () => {
  it("takes one formatter per formatted param type, each given its decoded value", () => {
    const formatters = {
      datetime: (value, { locale, timeZone }) => {
        expectTypeOf(value).toEqualTypeOf<`${number}-${number}-${number}T${string}Z`>();
        expectTypeOf(timeZone).toEqualTypeOf<string | undefined>();
        return `${value} ${locale}`;
      },
      duration_seconds: (seconds) => `${seconds}s`,
      money: (value) => `${value.amountMinor} ${value.currency}`,
      list: (items) => items.join(", "),
    } satisfies ErrorParamFormatters;
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { errors: base } },
      syntax: icuSyntax,
    });
    createErrorClient(apiErrors, { intl, formatters });
    // @ts-expect-error -- enums are labels, not formatted values
    createErrorClient(apiErrors, { intl, formatters: { enum: () => "" } });
    // @ts-expect-error -- a formatter returns text
    createErrorClient(apiErrors, { intl, formatters: { bytes: (size: number) => size } });
  });
});
