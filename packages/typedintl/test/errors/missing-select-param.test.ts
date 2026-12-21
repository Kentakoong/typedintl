/* oxlint-disable typescript/no-unsafe-type-assertion -- Catalogs the typed client would refuse. */
import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { createErrorClient, defineErrors, p } from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const registry = defineErrors({
  name: "select-api",
  version: "1.0.0",
  domains: ["file"],
  enums: { kind: ["heic", "office", "text"], tier: ["free", "pro"] },
  codes: {
    "file.unsupported": {
      status: 415,
      params: { fileKind: p.enum("kind"), allowedTypes: p.list(p.string()) },
    },
    "file.nested": {
      status: 415,
      params: { fileKind: p.enum("kind"), tier: p.enum("tier") },
    },
    "file.noother": { status: 415, params: { fileKind: p.enum("kind") } },
    "file.printed": { status: 415, params: { fileKind: p.enum("kind") } },
    "file.listed": {
      status: 415,
      params: { fileKind: p.enum("kind"), allowedTypes: p.list(p.string()) },
    },
    "file.count": { status: 415, params: { n: p.integer() } },
    "file.ordinal": { status: 415, params: { n: p.integer() } },
  },
  context: { cueName: p.string() },
});

const messages = {
  file: {
    unsupported: {
      message:
        "{fileKind, select, heic {Convert HEIC first.} office {Export Office files first.} other {{cueName} can read images, PDFs and text files. Add one of those instead.}}",
    },
    nested: {
      message:
        "{fileKind, select, heic {{tier, select, free {A} other {B}}} other {{tier, select, free {C} other {D}}}}",
    },
    noother: { message: "{fileKind, select, heic {Convert it.} office {Export it.}}" },
    printed: { message: "Cannot read {fileKind}." },
    listed: { message: "{fileKind, select, heic {Convert.} other {Allowed: {allowedTypes}.}}" },
    count: { message: "{n, plural, =0 {None.} other {Some.}}" },
    ordinal: { message: "{n, selectordinal, one {1st} other {Nth}}" },
  },
  generic: {
    client: { message: "Generic client." },
    415: { message: "Generic 415." },
  },
  enums: {
    kind: { heic: "HEIC", office: "Office", text: "Text" },
    tier: { free: "Free", pro: "Pro" },
  },
};

function client() {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { errors: messages as never } },
    syntax: icuSyntax,
  });
  return createErrorClient(registry, {
    intl: intl as never,
    context: () => ({ cueName: "Cue" }),
  });
}

function show(code: string, params: Record<string, unknown> | undefined) {
  const errors = client();
  return errors.present(errors.from({ code, status: 415, params })).message;
}

const other = "Cue can read images, PDFs and text files. Add one of those instead.";

describe("a select param the problem does not carry", () => {
  it("renders the other case, as an unknown value does", () => {
    expect(show("file.unsupported", { fileKind: "bmp", allowedTypes: ["a"] })).toBe(other);
    expect(show("file.unsupported", {})).toBe(other);
    expect(show("file.unsupported", undefined)).toBe(other);
  });

  it("still picks the real case when the value arrives", () => {
    expect(show("file.unsupported", { fileKind: "heic", allowedTypes: ["a"] })).toBe(
      "Convert HEIC first.",
    );
  });

  it("renders nested selects when every missing value lands on other", () => {
    expect(show("file.nested", {})).toBe("D");
  });

  it("falls back when there is no other case to land on", () => {
    expect(show("file.noother", {})).toBe("Generic 415.");
  });

  it("falls back when the message prints the missing param", () => {
    expect(show("file.printed", {})).toBe("Generic 415.");
    expect(show("file.listed", {})).toBe("Generic 415.");
  });

  it("falls back when a missing number would pick between cases", () => {
    expect(show("file.count", {})).toBe("Generic 415.");
    expect(show("file.ordinal", {})).toBe("Generic 415.");
  });
});
