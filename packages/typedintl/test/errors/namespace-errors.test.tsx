/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime ("jsx": "react-jsx") */
import { renderToReadableStream, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defineI18n, defineMessages } from "../../src/core/index.js";
import { bindErrors, createProblems } from "../../src/errors/index.js";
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

  it("useErrorClient waits for the namespace and records it for the page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, errors, id } = errorsApp();
    const i18n = defineReactI18n({
      load: namespaces(),
      locales: ["en", "th"],
      syntax: icuSyntax,
      errors: bindErrors(apiErrors, { namespace: errors }),
    });
    function Message() {
      const client = i18n.useErrorClient();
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
    const short = error("name.short", { min: 3 });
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
