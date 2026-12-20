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
    "lock.until": { status: 423, params: { until: p.datetime() } },
  },
});

/** The client's registry: the server's, plus what only the screen knows. */
const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: [],
  extends: [serverErrors],
  codes: {},
  context: { unsavedWork: p.boolean(), shopName: p.string() },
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
      },
      order: {
        items: {
          title: "Order not placed",
          message: "{itemsCount, plural, one {# item} other {# items}} could not be ordered.",
        },
      },
      lock: { until: { title: "Locked", message: "Locked until {until}." } },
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
    context: () => ({ unsavedWork: options.unsavedWork?.() ?? false, shopName: "Acme" }),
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
