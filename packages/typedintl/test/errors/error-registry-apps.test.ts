import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  bindErrors,
  createErrorClient,
  defineErrors,
  p,
  toRegistryJson,
  validateRegistry,
  type ErrorClientIssue,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

/** What a server sends: no context params. */
const serverErrors = defineErrors({
  name: "shop-api",
  version: "1.2.0",
  domains: ["cart", "seats"],
  enums: { step: ["about", "payment"] },
  codes: {
    "cart.stale": { status: 409, title: "Cart changed" },
    "cart.step_missing": { status: 422, params: { step: p.enum("step") } },
    "seats.full": { status: 409, params: { taken: p.integer() } },
  },
});

/** The client's registry: the server's codes plus what the client fills in. */
const appErrors = defineErrors({
  name: serverErrors.name,
  version: serverErrors.version,
  domains: [],
  extends: [serverErrors],
  codes: {},
  context: { productName: p.string(), seatLimit: p.integer(), launchedOn: p.date() },
});

const messages = {
  en: {
    errors: {
      cart: {
        stale: {
          message: "{productName} changed this cart. Reload the page and try again.",
          title: "Changed in {productName}",
          action: "Open {productName}",
        },
      },
      seats: {
        full: {
          message:
            "{taken} of {seatLimit, plural, one {# seat} other {# seats}} are taken since {launchedOn}.",
        },
      },
    },
    shared: {
      cart: { step_missing: { message: "Finish the {step} step first." } },
      enums: { step: { about: "About", payment: "Payment" } },
      generic: {
        client: { message: "{productName} could not do that." },
        server: { message: "{productName} is having trouble." },
        network: { message: "You are offline." },
      },
      support: "Error ID for {productName}: {id}",
    },
    editor: { saveFirst: "Your work is kept. Save it before you reload." },
  },
} as const;

function intlFor() {
  return createIntl({ defaultLocale: "en", locales: messages, syntax: icuSyntax });
}

function client(onIssue?: (issue: ErrorClientIssue) => void) {
  const intl = intlFor();
  let productName = "Acme";
  const errors = createErrorClient(appErrors, {
    intl,
    timeZone: "UTC",
    namespace: ["errors", "shared"],
    context: () => ({ productName, seatLimit: 5, launchedOn: "2026-09-30" }),
    onIssue,
  });
  return {
    intl,
    errors,
    rename: (name: string) => {
      productName = name;
    },
  };
}

/** A context with no productName and a seatLimit of the wrong type. */
const wrongContext = (): unknown => ({ seatLimit: "5", launchedOn: "2026-09-30" });

describe("context params in the registry", () => {
  it("are merged from extends, validated and kept out of codes", () => {
    expect(JSON.parse(JSON.stringify(appErrors.context))).toEqual({
      productName: { type: "string" },
      seatLimit: { type: "integer" },
      launchedOn: { type: "date" },
    });
    expect(Object.keys(appErrors.codes)).toEqual(expect.arrayContaining(["cart.stale"]));
    expect(validateRegistry(appErrors)).toEqual([]);
  });

  it("rejects an optional context param and a code param of the same name", () => {
    const issues = validateRegistry({
      name: "x",
      version: "1.0.0",
      domains: ["cart"],
      context: { productName: { type: "string", optional: true }, bad: { type: "object" } },
      codes: { "cart.stale": { status: 409, params: { productName: { type: "string" } } } },
    });
    expect(issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "context.productName.optional",
        "context.bad",
        "codes.cart.stale.params.productName",
      ]),
    );
    const reasons = issues.map((issue) => issue.message).join("\n");
    expect(reasons).toContain("none is optional");
    expect(reasons).toContain("object params are only allowed as list items");
    expect(reasons).toContain('"productName" is a context param');
    expect(
      validateRegistry({ name: "x", version: "1.0.0", domains: [], codes: {}, context: 3 }),
    ).toEqual([{ path: "context", message: "must be an object of param definitions" }]);
  });

  it("are in the canonical JSON only when there are any, so other registries hash as before", () => {
    expect(toRegistryJson(serverErrors)).not.toHaveProperty("context");
    expect(toRegistryJson(appErrors)["context"]).toEqual({
      launchedOn: { type: "date" },
      productName: { type: "string" },
      seatLimit: { type: "integer" },
    });
    const documented = {
      ...appErrors,
      context: { productName: { type: "string", description: "Shown name" } },
    };
    expect(toRegistryJson(documented, { public: true })["context"]).toEqual({
      productName: { type: "string" },
    });
    // A context param that uses an enum keeps the enum in the public projection.
    const withEnum = {
      ...serverErrors,
      codes: {},
      context: { step: { type: "enum", enum: "step" } },
    };
    expect(toRegistryJson(withEnum, { public: true })["enums"]).toEqual({
      step: ["about", "payment"],
    });
  });
});

describe("error client with context params, several namespaces and an action hint", () => {
  it("fills context params into messages, titles, actions, generic and support copy", async () => {
    const { errors } = client();
    const stale = await errors.parse(
      Response.json({ type: "about:blank", status: 409, code: "cart.stale" }, { status: 409 }),
    );
    expect(errors.present(stale)).toMatchObject({
      title: "Changed in Acme",
      message: "Acme changed this cart. Reload the page and try again.",
      action: "Open Acme",
    });
    const unknown = errors.from({
      type: "about:blank",
      status: 500,
      code: "cart.gone",
      requestId: "req_9",
    });
    expect(errors.present(unknown)).toMatchObject({
      message: "Acme is having trouble.",
      supportText: "Error ID for Acme: req_9",
    });
    const full = errors.from({ status: 409, code: "seats.full", params: { taken: 5 } });
    // Numbers stay numbers for plurals; a date is formatted like a date param.
    expect(errors.message(full)).toBe("5 of 5 seats are taken since Sep 30, 2026.");
  });

  it("reads the context on every message and never takes it from the wire", () => {
    const { errors, rename } = client();
    const stale = errors.from({ status: 409, code: "cart.stale", params: { productName: "Evil" } });
    expect(errors.message(stale)).toBe("Acme changed this cart. Reload the page and try again.");
    rename("Widgets");
    expect(errors.message(stale)).toBe("Widgets changed this cart. Reload the page and try again.");
  });

  it("reads each key from the first namespace that has it", () => {
    const { errors } = client();
    const missing = errors.from({
      status: 422,
      code: "cart.step_missing",
      params: { step: "payment" },
    });
    expect(errors.message(missing)).toBe("Finish the Payment step first.");
    expect(errors.t("shared.cart.step_missing.message", { step: "about" })).toBe(
      "Finish the About step first.",
    );
    expect(errors.t("errors.cart.stale.message")).toContain("Acme changed");
    expect(errors.t.has("shared.cart.step_missing.message")).toBe(true);
    // A generic key of an error namespace gets the context params through `t` too.
    expect(errors.t("shared.generic.client.message")).toBe("Acme could not do that.");
    expect(errors.toFormErrors(errors.from({ status: 400, code: "cart.gone" })).code).toBe(
      "shared.generic.client.message",
    );
  });

  it("tells which key and namespace the message came from, as message() renders it", () => {
    const { errors } = client();
    const stale = errors.from({ status: 409, code: "cart.stale" });
    expect(errors.present(stale)).toMatchObject({
      messageKey: "cart.stale.message",
      namespace: "errors",
      message: errors.message(stale),
    });
    const generic = errors.from({ status: 500, code: "cart.gone" });
    expect(errors.present(generic)).toMatchObject({
      messageKey: "generic.server.message",
      namespace: "shared",
      message: errors.message(generic),
    });
    // No key for the registry title fallback.
    const intl = createIntl({ defaultLocale: "en", locales: { en: {} }, syntax: icuSyntax });
    const bare = createErrorClient(serverErrors, { intl });
    const shown = bare.present(bare.from({ status: 409, code: "cart.stale" }));
    expect(shown.message).toBe("Cart changed");
    expect(shown).not.toHaveProperty("messageKey");
    expect(shown).not.toHaveProperty("namespace");
  });

  it("reports a missing, wrong-typed or throwing context and never shows a raw placeholder", () => {
    const intl = intlFor();
    const issues: ErrorClientIssue[] = [];
    let context: () => unknown = wrongContext;
    const errors = createErrorClient(appErrors, {
      intl,
      timeZone: "UTC",
      namespace: ["errors", "shared"],
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A context of the wrong shape on purpose.
      context: (() => context()) as () => never,
      onIssue: (issue) => {
        issues.push(issue);
      },
    });
    const stale = errors.from({ status: 409, code: "cart.stale" });
    const shown = errors.present(stale);
    // The message, title and action use {productName}: the generic copy uses it too, so the
    // registry title is left.
    expect(shown.message).toBe("Cart changed");
    expect(shown.title).toBeUndefined();
    expect(shown.action).toBeUndefined();
    expect(issues).toContainEqual({
      kind: "invalid-context",
      invalid: ["productName", "seatLimit"],
    });
    // A message that does not use the missing params still renders.
    const missing = errors.from({
      status: 422,
      code: "cart.step_missing",
      params: { step: "about" },
    });
    expect(errors.message(missing)).toBe("Finish the About step first.");
    // A message that uses a missing param falls back to the generic copy, once it renders.
    const full = errors.from({ status: 409, code: "seats.full", params: { taken: 2 } });
    expect(errors.message(full)).not.toContain("{");
    context = () => ({ productName: "Acme", launchedOn: "2026-09-30" });
    expect(errors.message(full)).toBe("Acme could not do that.");
    context = () => {
      throw new Error("boom");
    };
    expect(errors.message(stale)).toBe("Cart changed");
    expect(errors.t("shared.generic.client.message")).toBe("");
    expect(issues.at(-1)).toEqual({
      kind: "invalid-context",
      invalid: ["productName", "seatLimit", "launchedOn"],
    });
  });

  it("binds context and namespaces with bindErrors", () => {
    const binding = bindErrors(appErrors, {
      namespace: ["errors", "shared"],
      context: { productName: "Bound", seatLimit: 2, launchedOn: "2026-01-01" },
    });
    expect(binding.namespace).toEqual(["errors", "shared"]);
    const errors = binding.create(intlFor());
    expect(errors.message(errors.from({ status: 500, code: "x.y" }))).toBe(
      "Bound is having trouble.",
    );
  });

  it("leaves a registry without context params as it was", () => {
    const intl = intlFor();
    const errors = createErrorClient(serverErrors, { intl, namespace: "shared" });
    // `{productName}` is not filled in: the registry has no context params.
    expect(
      errors.message(
        errors.from({ status: 422, code: "cart.step_missing", params: { step: "about" } }),
      ),
    ).toBe("Finish the About step first.");
  });
});
