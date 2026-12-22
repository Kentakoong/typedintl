/* oxlint-disable typescript/no-explicit-any, typescript/no-unsafe-assignment, typescript/no-unsafe-member-access, typescript/no-unsafe-call, typescript/no-unsafe-type-assertion, typescript/consistent-type-assertions, unicorn/no-array-callback-reference, vitest/valid-expect -- Compares loosely typed registry projections. */
import {
  createErrorClient,
  defineErrors,
  errorFacts,
  toRegistryJson,
  type RegistryLike,
} from "@typedintl/core/errors";
import { describe, expect, it } from "vitest";
import { generateErrors } from "../../src/codegen/generate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const REGISTRY = {
  name: "example-api",
  version: "1.3.0",
  typeBase: "https://errors.example.com/",
  domains: [{ id: "auth", owner: "identity", description: "Accounts" }, { id: "checkout" }],
  enums: { length_unit: ["characters", "items"] },
  codes: {
    "auth.email_taken": {
      status: 409,
      surface: "field",
      params: { email: { type: "string", description: "The address" } },
      since: "1.0.0",
      title: "Email already registered",
      description: "Sign-up with an email that already has an account.",
    },
    "checkout.price_changed": { status: 409, params: { total: { type: "money" } } },
    "checkout.client_only": { origin: "client", surface: "toast" },
    "checkout.flaky": { status: 503, retryable: true, safeDetails: true },
    "checkout.debug": { status: 500, visibility: "internal" },
    "checkout.old": { status: 422, deprecated: { since: "1.2.0", replacedBy: "checkout.flaky" } },
    "checkout.enum": {
      status: 422,
      params: { unit: { type: "enum", enum: "length_unit", optional: true } },
    },
  },
  retired: [{ code: "auth.locked", since: "1.1.0", reason: "gone" }],
  extensions: { "x-team": { name: "web" } },
};

const sources = createMemorySourceProvider({ "r.json": JSON.stringify(REGISTRY) });

const VENDORED = {
  name: "acme-api",
  version: "1.0.0",
  domains: ["cart"],
  codes: { "cart.limit": { status: 409, "x-acme": { legacyCode: 3002 } } },
  extensions: { "x-team": { name: "web" } },
};

async function emitVendored(isPublic: boolean): Promise<string> {
  const { content, issues } = await generateErrors(
    createMemorySourceProvider({ "r.json": JSON.stringify(VENDORED) }),
    { lang: "ts", registry: "r.json", public: isPublic },
  );
  expect(issues).toEqual([]);
  return content;
}

describe("vendor fields in a --lang ts module", () => {
  it("keep each code's x-* data, which errorFacts reads", async () => {
    const registry = defineErrors(literalOf(await emitVendored(false)) as any) as RegistryLike;
    expect(errorFacts(registry, "cart.limit")?.extensions).toEqual({
      "x-acme": { legacyCode: 3002 },
    });
  });

  it("are stripped by --public, so none reaches a client that imports the module", async () => {
    const content = await emitVendored(true);
    expect(content).toContain("cart.limit");
    expect(content).not.toMatch(/x-acme|x-team|legacyCode|3002/u);
    const registry = defineErrors(literalOf(content) as any) as RegistryLike;
    expect(errorFacts(registry, "cart.limit")?.extensions).toEqual({});
  });
});

async function emit(titles?: boolean): Promise<string> {
  const { content, issues } = await generateErrors(sources, {
    lang: "ts",
    registry: "r.json",
    titles,
  });
  expect(issues).toEqual([]);
  return content;
}

/** Params without the `description` of any definition. */
function withoutDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDescriptions);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "description")
      .map(([key, entry]) => [key, withoutDescriptions(entry)]),
  );
}

/** The data literal of the generated module (it is JSON). */
function literalOf(content: string): Record<string, unknown> {
  const start = content.indexOf("defineErrors(") + "defineErrors(".length;
  const end = content.indexOf(" as const);");
  return JSON.parse(content.slice(start, end)) as Record<string, unknown>;
}

describe("gen errors --lang ts emits only what the runtime reads", () => {
  it("omits defaults, documentation and the built-in transport codes", async () => {
    const content = await emit(false);
    for (const dropped of [
      '"since"',
      '"description"',
      '"title"',
      '"deprecated"',
      '"owner"',
      '"params":{}',
      '"retryable":false',
      '"safeDetails":false',
      '"origin":"server"',
      '"surface":"toast"',
      "network.offline",
      "internal.unexpected",
      '"reason"',
    ]) {
      expect(content, dropped).not.toContain(dropped);
    }
    expect(content).toContain('"auth.email_taken":{"params":{"email":{"type":"string"}}');
    expect(content).toContain('"origin":"client"');
    expect(content).toContain('"retryable":true');
    expect(content).toContain('"visibility":"internal"');
    expect(content).toContain('"extensions":{"x-team"');
  });

  it("is compact: one line per code, no indentation", async () => {
    const content = await emit(false);
    expect(content).not.toMatch(/^ {2}/mu);
    const lines = content.split("\n").filter((line) => line.startsWith('"'));
    expect(lines.length).toBe(Object.keys(REGISTRY.codes).length);
  });

  it("keeps the titles by default, the only documentation a client may render", async () => {
    const content = await emit();
    expect(content).toBe(await emit(true));
    expect(content).toContain('"title":"Email already registered"');
    expect(content).not.toContain('"since"');
    expect(content).not.toContain('"description"');
  });

  it("defines the same registry the full projection describes", async () => {
    const full = toRegistryJson(REGISTRY);
    const compact = defineErrors(literalOf(await emit(false)) as never);
    const back = toRegistryJson(compact) as Record<string, any>;
    for (const [code, def] of Object.entries(full["codes"] as Record<string, any>)) {
      const { since: _s, title: _t, description: _d, deprecated: _p, ...runtime } = def;
      const { params, ...rest } = runtime;
      const { title: _title, ...got } = back["codes"][code];
      expect(got, code).toEqual({ ...rest, params: withoutDescriptions(params) });
    }
    expect(back["domains"].map((domain: { id: string }) => domain.id)).toEqual(
      (full["domains"] as { id: string }[]).map((domain) => domain.id),
    );
    expect(back["enums"]).toEqual(full["enums"]);
    expect(back["retired"]).toEqual([{ code: "auth.locked" }]);
    expect(back["typeBase"]).toBe(full["typeBase"]);
    expect(back["surfaces"]).toEqual(full["surfaces"]);
  });

  it("decodes and renders as the full registry does", async () => {
    const intl = {
      getLocale: () => "en",
      t: (key: string) => (key.endsWith(".message") ? `msg:${key}` : key),
      has: (key: string) => key.endsWith(".message"),
    };
    const full = createErrorClient(defineErrors(REGISTRY as never), {
      intl,
      supportId: () => "s",
    } as never);
    const compact = createErrorClient(defineErrors(literalOf(await emit(false)) as never), {
      intl,
      supportId: () => "s",
    } as never);
    const inputs = [
      { code: "auth.email_taken", status: 409, params: { email: "a@b.c" } },
      {
        code: "checkout.price_changed",
        status: 409,
        params: { total: { amount: 1, currency: "USD" } },
      },
      { code: "checkout.flaky", status: 503, detail: "try later" },
      { code: "checkout.enum", status: 422, params: { unit: "items" } },
      { code: "network.offline" },
      { code: "nope.missing", status: 500 },
    ];
    for (const input of inputs) {
      const left = compact.present(compact.from(input));
      const right = full.present(full.from(input));
      expect(left).toEqual(right);
      expect(compact.from(input)).toEqual(full.from(input));
    }
  });

  it("is a fraction of the pretty-printed projection", async () => {
    const codes: Record<string, unknown> = {};
    for (let index = 0; index < 1100; index += 1) {
      codes[`d${index % 20}.group${index % 7}.code${index}`] = {
        status: 400 + (index % 90),
        surface: index % 3 === 0 ? "field" : "toast",
        since: "1.0.0",
        title: `Title of code ${index}`,
        params: index % 2 === 0 ? { x: { type: "string", description: "x" } } : {},
      };
    }
    const domains = Array.from({ length: 20 }, (_, index) => `d${index}`);
    const big = createMemorySourceProvider({
      "big.json": JSON.stringify({ name: "big", version: "1.0.0", domains, codes }),
    });
    const { content } = await generateErrors(big, {
      lang: "ts",
      registry: "big.json",
      titles: false,
    });
    const json = await generateErrors(big, { lang: "json", registry: "big.json" });
    expect(content.length).toBeLessThan(json.content.length * 0.4);
  });
});
