/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
import { renderToReadableStream, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defineI18n, defineMessages } from "../../src/core/index.js";
import { bindErrors, createProblems, errorMessages } from "../../src/errors/index.js";
import { formatError, formErrors } from "../../src/forms/index.js";
import { createNamespaceSet, namespaces } from "../../src/namespace/index.js";
import { defineI18n as defineReactI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { apiErrors, enErrors, thErrors } from "../fixtures/error-contract.js";
import { namespaceModules } from "../helpers/namespaces.js";

const problems = createProblems(apiErrors);
const emailTaken = problems.toBody(problems.problem("auth.email_taken", { email: "a@x" })).body;

/** An app whose error messages are a namespace module of their own. */
function errorsApp() {
  const modules = namespaceModules();
  const errors = modules.namespace("errors", { en: enErrors, th: thErrors });
  return { ...modules, errors };
}

describe("bindErrors(registry, { namespace: handle })", () => {
  it("reads the messages of the namespace once it loaded, in each locale", async () => {
    const { errors } = errorsApp();
    const i18n = defineI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: errors, timeZone: "UTC" }),
    });
    await i18n.preload("en", { namespaces: [errors] });
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
    await i18n.preload("th", { namespaces: [errors] });
    const th = i18n.forLocale("th").errors;
    expect(th.present(th.from(emailTaken))).toMatchObject({
      title: "อีเมลถูกใช้แล้ว",
      message: "a@x ถูกใช้แล้ว",
    });
  });

  it("reads a defineMessages namespace (no plugin) with no load, in a whole-catalog app too", () => {
    const errors = defineMessages(enErrors);
    const i18n = defineI18n({
      messages: { hi: "Hi" },
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: errors }),
    });
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
  });

  it("useErrorClient({ suspense: true }) waits for the namespace and records it for the page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, errors, id } = errorsApp();
    const i18n = defineReactI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: errors }),
    });
    function Message() {
      const client = i18n.useErrorClient({ suspense: true });
      return <p>{client.message(client.from(emailTaken))}</p>;
    }
    const set = createNamespaceSet(i18n);
    const stream = await renderToReadableStream(
      <i18n.IntlProvider locale="th" namespaceSet={set}>
        <Message />
      </i18n.IntlProvider>,
    );
    await stream.allReady;
    expect(await new Response(stream).text()).toContain("<p>a@x ถูกใช้แล้ว</p>");
    expect(calls).toContain("errors/th");
    expect(set.dehydrate()["th"]).toEqual([id("errors")]);
    // Loaded now: a synchronous render reads it.
    expect(
      renderToString(
        <i18n.IntlProvider locale="th">
          <Message />
        </i18n.IntlProvider>,
      ),
    ).toBe("<p>a@x ถูกใช้แล้ว</p>");
    vi.restoreAllMocks();
  });
});

/** A catalog split in two: every code's copy, and the words every page reads. */
function split(catalog: typeof enErrors) {
  const { enums, generic, support, ...codes } = catalog;
  return { codes, words: { enums, generic, support } };
}

/** The same messages spread over two namespaces: every code's copy, and the words every page reads. */
function splitErrorsApp() {
  const modules = namespaceModules();
  const en = split(enErrors);
  // The Thai catalog has no actions: typed as the English one for the test's namespaces.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
  const th = split(thErrors as unknown as typeof enErrors);
  const errors = modules.namespace("errors", { en: en.codes, th: th.codes });
  const errorWords = modules.namespace("errorWords", { en: en.words, th: th.words });
  return { ...modules, errors, errorWords };
}

describe("bindErrors(registry, { namespace: [handle, handle] })", () => {
  it("reads each key from the first namespace that has it, in each locale", async () => {
    const { errors, errorWords } = splitErrorsApp();
    const i18n = defineI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: [errors, errorWords], timeZone: "UTC" }),
    });
    await i18n.preload("en", { namespaces: [errors, errorWords] });
    expect(i18n.errors.message(i18n.errors.from(emailTaken))).toBe("a@x is already registered.");
    const unknown = i18n.errors.from({ status: 503, code: "x.y", requestId: "req_1" });
    expect(i18n.errors.present(unknown)).toMatchObject({
      message: "Something went wrong on our side.",
      supportText: "Error ID: req_1",
    });
    const plan = problems.toBody(problems.problem("credits.plan", { plan: "pro" })).body;
    expect(i18n.errors.message(i18n.errors.from(plan))).toBe("Requires the Pro plan.");
  });

  it("useErrorClient({ suspense: true }) waits for every namespace value", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, errors, errorWords } = splitErrorsApp();
    const i18n = defineReactI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: [errors, errorWords] }),
    });
    function Message() {
      const client = i18n.useErrorClient({ suspense: true });
      const unknown = client.from({ status: 503, code: "x.y" });
      return (
        <p>
          {client.message(client.from(emailTaken))} {client.message(unknown)}
        </p>
      );
    }
    const stream = await renderToReadableStream(
      <i18n.IntlProvider locale="th">
        <Message />
      </i18n.IntlProvider>,
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("a@x ถูกใช้แล้ว");
    expect(html).not.toContain("Something went wrong");
    expect(calls).toEqual(expect.arrayContaining(["errors/th", "errorWords/th"]));
    vi.restoreAllMocks();
  });

  it("checks the parts together where they meet, and each part alone with errorMessages part", () => {
    const { errors, errorWords } = splitErrorsApp();
    defineI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: [errors, errorWords] }),
    });
    // A key both namespaces have is the first one's: the later copy does not clash with it.
    const words = namespaceModules().namespace("wordsAndMore", {
      en: { ...split(enErrors).words, auth: { email_taken: { message: "Taken: {email}." } } },
      th: { ...split(enErrors).words, auth: { email_taken: { message: "Taken: {email}." } } },
    });
    defineI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: [errors, words] }),
    });
    // @ts-expect-error -- the generic copy, support text and enum labels are in neither namespace
    defineI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: [errors] }),
    });
    const part = errorMessages(apiErrors, icuSyntax, { part: true });
    expect(part({ generic: { client: { message: "Try again." } } })).toEqual({
      generic: { client: { message: "Try again." } },
    });
    // @ts-expect-error -- {nope} is not a param, even in a part
    part({ auth: { email_taken: { message: "{nope}" } } });
    // @ts-expect-error -- a part holds no code the registry lacks
    part({ auth: { unknown_code: { message: "Hi" } } });
  });
});

describe("formErrors(handle)", () => {
  it("encodes codes of the namespace that its translator renders", async () => {
    const modules = namespaceModules();
    const signup = modules.namespace("signup", {
      en: { name: { required: "Name is required", short: "At least {min} letters" } },
      th: { name: { required: "กรุณากรอกชื่อ", short: "อย่างน้อย {min} ตัว" } },
    });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const error = formErrors(signup);
    const required = error("name.required");
    const short = error("name.short", { min: "3" });
    const en = await i18n.intl.loadNamespace(signup);
    expect(formatError(required, en)).toBe("Name is required");
    expect(formatError(short, en)).toBe("At least 3 letters");
    const th = await i18n.intl.loadNamespace(signup, "th");
    expect(formatError(short, th)).toBe("อย่างน้อย 3 ตัว");
  });

  it("formErrors(handle, subtree) encodes codes below it, for the translator of that subtree", async () => {
    const modules = namespaceModules();
    const payment = modules.namespace("payment", {
      en: { billing: { required: "Enter {field}" }, title: "Payment" },
      th: { billing: { required: "กรอก{field}" }, title: "ชำระเงิน" },
    });
    const i18n = defineI18n({ load: namespaces(), locales: ["en", "th"] });
    const error = formErrors(payment, "billing");
    const required = error("required", { field: "ZIP" });
    await i18n.preload("th", { namespaces: [payment] });
    expect(formatError(required, i18n.forLocale("th").t.scope(payment, "billing"))).toBe("กรอกZIP");
  });
});
