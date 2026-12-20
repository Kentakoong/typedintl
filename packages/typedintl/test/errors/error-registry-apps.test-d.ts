import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  bindErrors,
  createErrorClient,
  defineErrors,
  errorMessages,
  p,
  type ContextInputOf,
  type ContextNameOf,
  type HasContext,
  type MessageArgsOf,
  type Presentation,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const serverErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["cart"],
  codes: { "cart.full": { status: 409, params: { taken: p.integer() } } },
});

const appErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: [],
  extends: [serverErrors],
  codes: {},
  context: { productName: p.string(), seatLimit: p.integer(), launchedOn: p.datetime() },
});

const intl = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi" } } });

describe("context params", () => {
  it("are typed from the registry", () => {
    expectTypeOf<ContextNameOf<typeof appErrors>>().toEqualTypeOf<
      "productName" | "seatLimit" | "launchedOn"
    >();
    expectTypeOf<HasContext<typeof appErrors>>().toEqualTypeOf<true>();
    expectTypeOf<HasContext<typeof serverErrors>>().toEqualTypeOf<false>();
    expectTypeOf<ContextInputOf<typeof appErrors>>().toEqualTypeOf<{
      readonly productName: string;
      readonly seatLimit: number;
      readonly launchedOn: `${number}-${number}-${number}T${string}Z` | Date;
    }>();
    expectTypeOf<MessageArgsOf<typeof appErrors, "cart.full">>().toEqualTypeOf<{
      readonly taken: number;
      readonly productName: string;
      readonly seatLimit: number;
      readonly launchedOn: string;
    }>();
  });

  it("must be given to an error client of a registry that declares them", () => {
    createErrorClient(appErrors, {
      intl,
      context: { productName: "Acme", seatLimit: 5, launchedOn: new Date() },
    });
    createErrorClient(appErrors, {
      intl,
      context: () => ({ productName: "Acme", seatLimit: 5, launchedOn: "2026-09-30T00:00:00Z" }),
    });
    // @ts-expect-error -- context is required
    createErrorClient(appErrors, { intl });
    createErrorClient(appErrors, {
      intl,
      // @ts-expect-error -- seatLimit is a number
      context: { productName: "Acme", seatLimit: "5", launchedOn: new Date() },
    });
    // @ts-expect-error -- a registry without context params takes none
    createErrorClient(serverErrors, { intl, context: { productName: "Acme" } });
    bindErrors(serverErrors);
    // @ts-expect-error -- bindErrors needs the context options too
    bindErrors(appErrors);
    bindErrors(appErrors, {
      namespace: ["errors", "shared"],
      context: { productName: "Acme", seatLimit: 5, launchedOn: new Date() },
    });
  });

  it("may appear in messages, titles, actions and support copy, as their types allow", () => {
    const check = errorMessages(appErrors, icuSyntax, { part: true });
    check({
      cart: {
        full: {
          message:
            "{productName} is full: {taken} of {seatLimit, plural, one {# seat} other {# seats}} since {launchedOn}.",
          title: "{productName} is full",
          action: "Upgrade {productName}",
        },
      },
      support: "Error ID for {productName}: {id}",
    });
    // @ts-expect-error -- a string context param cannot be a plural
    check({ cart: { full: { message: "{productName, plural, other {#}}" } } });
    // @ts-expect-error -- a title takes no code params
    check({ cart: { full: { message: "Full.", title: "{taken} taken" } } });
    // @ts-expect-error -- a server registry has no context params
    errorMessages(serverErrors, icuSyntax, { part: true })({
      cart: { full: { message: "{productName}" } },
    });
  });
});

describe("action hint", () => {
  it("is typed by the registry, and its hint lands on the presentation", () => {
    createErrorClient(serverErrors, {
      intl,
      actionHint: ({ problem, messageKey, namespace, presentation }) => {
        expectTypeOf(messageKey).toEqualTypeOf<string | undefined>();
        expectTypeOf(namespace).toEqualTypeOf<string | undefined>();
        expectTypeOf(presentation.message).toEqualTypeOf<string>();
        if (problem.kind === "known" && problem.code === "cart.full") {
          expectTypeOf(problem.params.taken).toEqualTypeOf<number>();
        }
        return { hint: "reload" };
      },
    });
    expectTypeOf<Presentation["hint"]>().toEqualTypeOf<string | undefined>();
  });
});
