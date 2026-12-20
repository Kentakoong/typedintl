import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  defineErrors,
  p,
  type ErrorParamFormatters,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const serverErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["cart", "order", "lock"],
  codes: {
    "cart.stale": { status: 409 },
    "cart.gone": { status: 404 },
    "cart.untitled": { status: 409 },
    "order.items": {
      status: 422,
      params: { items: p.list(p.string()).optional(), note: p.string().optional() },
    },
    "lock.until": { status: 423, title: "Locked", params: { until: p.datetime() } },
    "lock.quiet": { status: 423, params: { until: p.datetime() } },
    "cart.seats": { status: 409 },
    "cart.greeting": { status: 409 },
  },
  extensions: { "x-code-list": { legacyNumericCodes: { "cart.stale": [4090] } } },
});

/** The client's registry: the server's, plus what only the screen knows. */
const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: [],
  extends: [serverErrors],
  codes: {},
  context: { unsavedWork: p.boolean(), shopName: p.string(), seats: p.integer() },
});

const generic = {
  client: { title: "Request not processed", message: "Check what you entered and try again." },
  server: { title: "Unexpected error", message: "Unable to complete the request. Try again." },
  network: { title: "You're offline", message: "Check your connection." },
  404: { title: "Not found", message: "This doesn't exist or was deleted." },
  409: {
    title: "Changed since you opened it",
    message:
      "{unsavedWork, select, true {Your edits are kept. Save them before you refresh.} other {Refresh the page and try again.}}",
  },
  503: { message: "{shopName} is down for a moment." },
};

const messages = {
  en: {
    errors: {
      cart: {
        stale: {
          title: "Cart changed",
          message:
            "{unsavedWork, select, true {Your edits are kept. Save them before you refresh.} other {The cart changed. Refresh the page.}}",
        },
        gone: { title: "Cart gone", message: "This cart was checked out in {shopName}." },
        untitled: { message: "Someone else changed this cart." },
        seats: { message: "{seats, plural, =0 {No seats left.} other {Seats are left.}}" },
        greeting: { message: "{shopName, select, Acme {Acme has your cart.} other {Your cart.}}" },
      },
      order: {
        items: {
          title: "Order not placed",
          message: "{itemsCount, plural, one {# item} other {# items}} could not be ordered.",
        },
      },
      lock: {
        until: { title: "Locked", message: "Locked until {until}." },
        quiet: { title: "Locked", message: "This is locked for now." },
      },
      generic,
      support: "Error ID: {id}",
    },
  },
} as const;

function client(
  options: {
    readonly unsavedWork?: () => boolean;
    readonly timeZone?: string | (() => string | undefined);
    readonly formatters?: ErrorParamFormatters;
  } = {},
) {
  const intl = createIntl({
    defaultLocale: "en",
    locale: "en",
    locales: messages,
    syntax: icuSyntax,
  });
  return createErrorClient(apiErrors, {
    intl,
    namespace: ["errors"],
    timeZone: options.timeZone ?? "UTC",
    formatters: options.formatters,
    context: () => ({ unsavedWork: options.unsavedWork?.() ?? false, shopName: "Acme", seats: 5 }),
  });
}

describe("generic copy by status", () => {
  it("picks the status's own copy, with its title, before the status class's", () => {
    const errors = client();
    const notFound = errors.present(errors.from({ code: "nope", status: 404, requestId: "r1" }));
    expect(notFound).toMatchObject({
      title: "Not found",
      message: "This doesn't exist or was deleted.",
      messageKey: "generic.404.message",
      supportText: "Error ID: r1",
    });
    expect(errors.present(errors.from({ code: "nope", status: 405 }))).toMatchObject({
      title: "Request not processed",
      message: "Check what you entered and try again.",
      messageKey: "generic.client.message",
    });
    expect(errors.present(errors.from({ code: "nope", status: 502 }))).toMatchObject({
      title: "Unexpected error",
      message: "Unable to complete the request. Try again.",
    });
    // A status entry without a title takes its class's; its message may use context params.
    expect(errors.present(errors.from({ code: "nope", status: 503 }))).toMatchObject({
      title: "Unexpected error",
      message: "Acme is down for a moment.",
    });
    expect(errors.present(errors.from({ code: "network.offline" }))).toMatchObject({
      title: "You're offline",
      message: "Check your connection.",
    });
    expect(errors.message(errors.from({ code: "nope", status: 404 }))).toBe(
      "This doesn't exist or was deleted.",
    );
  });

  it("titles a known code without its own title by its status", () => {
    const errors = client();
    expect(errors.present(errors.from({ code: "cart.untitled", status: 409 }))).toMatchObject({
      title: "Changed since you opened it",
      message: "Someone else changed this cart.",
    });
  });
});

describe("a message that cannot be shown", () => {
  it("shows the generic copy under the code's title, not the title twice, with the support id", () => {
    const errors = client({ formatters: { datetime: () => null } });
    const problem = errors.from({
      code: "lock.until",
      status: 423,
      requestId: "r2",
      params: { until: "2026-10-18T09:00:00Z" },
    });
    expect(errors.present(problem)).toMatchObject({
      title: "Locked",
      message: "Check what you entered and try again.",
      messageKey: "generic.client.message",
      supportText: "Error ID: r2",
    });
    // A single line has no title beside it: it keeps the code's title.
    expect(errors.message(problem)).toBe("Locked");
  });

  it("is never a raw count or placeholder of an optional param that was not sent", () => {
    const errors = client();
    const sent = errors.from({ code: "order.items", status: 422, params: { items: ["a", "b"] } });
    expect(errors.message(sent)).toBe("2 items could not be ordered.");
    const unsent = errors.from({ code: "order.items", status: 422, params: {} });
    expect(errors.message(unsent)).toBe("Order not placed");
    expect(errors.present(unsent).message).toBe("Check what you entered and try again.");
  });

  it("keeps the code's own message, without a support id, when it shows", () => {
    const errors = client();
    const shown = errors.present(errors.from({ code: "cart.gone", status: 404, requestId: "r3" }));
    expect(shown).toMatchObject({
      title: "Cart gone",
      message: "This cart was checked out in Acme.",
    });
    expect(shown.supportText).toBeUndefined();
  });
});

describe("copy that depends on the screen", () => {
  it("varies by a context param, and says which context params the message uses", () => {
    let unsaved = false;
    const errors = client({ unsavedWork: () => unsaved });
    const problem = errors.from({ code: "cart.stale", status: 409 });
    expect(errors.present(problem)).toMatchObject({
      message: "The cart changed. Refresh the page.",
      contextUsed: ["unsavedWork"],
    });
    unsaved = true;
    expect(errors.present(problem).message).toBe(
      "Your edits are kept. Save them before you refresh.",
    );
    const generic409 = errors.present(errors.from({ code: "nope", status: 409 }));
    expect(generic409.contextUsed).toEqual(["unsavedWork"]);
    const gone = errors.present(errors.from({ code: "cart.gone", status: 404 }));
    expect(gone.contextUsed).toEqual(["shopName"]);
    const plain = errors.present(errors.from({ code: "cart.untitled", status: 409 }));
    expect(plain.contextUsed).toBeUndefined();
  });
});

describe("param formatters", () => {
  it("reads a time zone function for every message", () => {
    let zone = "Asia/Bangkok";
    const errors = client({
      timeZone: () => zone,
      formatters: {
        datetime: (value, { timeZone }) =>
          new Intl.DateTimeFormat("en", { timeStyle: "short", hourCycle: "h23", timeZone }).format(
            new Date(value),
          ),
      },
    });
    const problem = errors.from({
      code: "lock.until",
      status: 423,
      params: { until: "2026-10-18T09:00:00Z" },
    });
    expect(errors.message(problem)).toBe("Locked until 16:00.");
    zone = "Asia/Tokyo";
    expect(errors.message(problem)).toBe("Locked until 18:00.");
  });

  it("never throws from a formatters object whose property read throws", () => {
    const formatters = Object.defineProperty({}, "datetime", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    const errors = client({ formatters });
    const problem = errors.from({
      code: "lock.until",
      status: 423,
      params: { until: "2026-10-18T09:00:00Z" },
    });
    expect(errors.message(problem)).toMatch(/^Locked until .*2026.*\.$/u);
  });
});

describe("review fixes", () => {
  const until = { until: "2026-10-18T09:00:00Z" };

  it("hides a value a formatter returns null for only where the message prints it", () => {
    const errors = client({ formatters: { datetime: () => null } });
    expect(errors.message(errors.from({ code: "lock.quiet", status: 423, params: until }))).toBe(
      "This is locked for now.",
    );
    expect(errors.message(errors.from({ code: "lock.until", status: 423, params: until }))).toBe(
      "Locked",
    );
  });

  it("ignores formatters inherited through the prototype", () => {
    class Inherited {
      readonly kind = "inherited";
      datetime(): string {
        return this.kind;
      }
    }
    const inherited: ErrorParamFormatters = new Inherited();
    const errors = client({ formatters: inherited });
    const text = errors.message(errors.from({ code: "lock.until", status: 423, params: until }));
    expect(text).not.toContain("inherited");
    expect(text).toContain("2026");
  });

  it("sees a context param a number case or the current value's select case uses", () => {
    const errors = client();
    const seats = errors.present(errors.from({ code: "cart.seats", status: 409 }));
    expect(seats).toMatchObject({ message: "Seats are left.", contextUsed: ["seats"] });
    const greeting = errors.present(errors.from({ code: "cart.greeting", status: 409 }));
    expect(greeting).toMatchObject({ message: "Acme has your cart.", contextUsed: ["shopName"] });
  });

  it("says something went wrong, not the title again, when no generic copy renders", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locale: "en",
      locales: {
        en: {
          errors: {
            ...messages.en.errors,
            generic: {
              client: { message: "{shopName}: check and try again." },
              server: { message: "{shopName}: try again." },
              network: { message: "Offline." },
            },
          },
        },
      },
      syntax: icuSyntax,
    });
    // The context lacks shopName, which every generic message uses.
    const withoutShop: object = { unsavedWork: false, seats: 1 };
    const errors = createErrorClient(apiErrors, {
      intl,
      namespace: ["errors"],
      formatters: { datetime: () => null },
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A context missing a param.
      context: () => withoutShop as never,
    });
    expect(
      errors.present(errors.from({ code: "lock.until", status: 423, params: until })),
    ).toMatchObject({ title: "Locked", message: "Something went wrong." });
  });

  it("writes dates in the viewer's zone when the runtime does not know the time zone", () => {
    const seen: (string | undefined)[] = [];
    const problem = { code: "lock.until", status: 423, params: until };
    const viewer = client({ timeZone: () => undefined });
    const expected = viewer.message(viewer.from(problem));
    expect(client({ timeZone: "Not/AZone" }).message(viewer.from(problem))).toBe(expected);
    // A formatter gets the zone as given; one that throws on it hands over to the built-in.
    const errors = client({
      timeZone: "Not/AZone",
      formatters: {
        datetime: (value, { locale, timeZone }) => {
          seen.push(timeZone);
          return new Intl.DateTimeFormat(locale, { timeZone }).format(new Date(value));
        },
      },
    });
    expect(errors.message(errors.from(problem))).toBe(expected);
    expect(seen).toEqual(["Not/AZone"]);
  });
});

describe("a client registry that extends a pulled one", () => {
  it("keeps the extensions of its one base, unless it has its own", () => {
    expect(apiErrors.extensions).toEqual(serverErrors.extensions);
    const own = defineErrors({
      name: "shop-api",
      version: "1.0.0",
      domains: [],
      extends: [serverErrors],
      codes: {},
      extensions: { mine: true },
    });
    expect(own.extensions).toEqual({ mine: true });
    const other = defineErrors({
      name: "other-api",
      version: "1.0.0",
      domains: ["x"],
      codes: { "x.y": { status: 400 } },
      extensions: { theirs: true },
    });
    const two = defineErrors({
      name: "both",
      version: "1.0.0",
      domains: [],
      extends: [serverErrors, other],
      codes: {},
    });
    expect(two.extensions).toBeUndefined();
  });
});
