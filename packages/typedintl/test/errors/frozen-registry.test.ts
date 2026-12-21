/* oxlint-disable eslint/no-loop-func, typescript/no-unsafe-assignment -- Each case reads only its own `lock`; the wrapper registry is built with Object.create. */
import { describe, expect, it } from "vitest";
import {
  createErrorClient,
  defineErrors,
  p,
  toRegistryJson,
  validationCodes,
} from "../../src/errors/index.js";

const input = {
  name: "frozen-api",
  version: "1.0.0",
  domains: ["room"],
  extends: [validationCodes],
  codes: { "room.full": { status: 409, surface: "field", params: { name: p.string() } } },
} as const;

const intl = {
  getLocale: () => "en",
  has: () => false,
  t: (key: string) => key,
};

const fresh = () => defineErrors(input);

/** Freezes the value and everything reachable from it, like an immutable-state library does. */
function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const inner of Object.values(value)) deepFreeze(inner);
}

const reference = fresh();
const expected = {
  codes: Object.keys(reference.codes),
  domains: reference.domains,
  surfaces: reference.surfaces,
  json: JSON.stringify(reference),
  registryJson: JSON.stringify(toRegistryJson(reference)),
};

describe("a frozen or sealed registry", () => {
  const forms: [string, (registry: object) => void][] = [
    [
      "frozen",
      (registry) => {
        Object.freeze(registry);
      },
    ],
    [
      "sealed",
      (registry) => {
        Object.seal(registry);
      },
    ],
    [
      "not extensible",
      (registry) => {
        Object.preventExtensions(registry);
      },
    ],
    ["deep-frozen", deepFreeze],
  ];

  for (const [label, lock] of forms) {
    it(`reads every field when ${label} before the first read`, () => {
      const registry = fresh();
      lock(registry);
      expect(Object.keys(registry.codes)).toEqual(expected.codes);
      expect(registry.domains).toEqual(expected.domains);
      expect(registry.surfaces).toEqual(expected.surfaces);
      expect(registry.enums).toEqual(reference.enums);
      expect(registry.retired).toEqual(reference.retired);
      expect(registry.codes).toBe(registry.codes);
    });

    it(`gives the same JSON and registry JSON when ${label}`, () => {
      const registry = fresh();
      lock(registry);
      expect(JSON.stringify(registry)).toBe(expected.json);
      expect(JSON.stringify(toRegistryJson(registry))).toBe(expected.registryJson);
      expect(Object.keys({ ...registry })).toEqual(Object.keys(reference));
    });

    it(`builds a client and extends it when ${label}`, () => {
      const registry = fresh();
      lock(registry);
      const client = createErrorClient(registry, { intl });
      expect(client.from({ code: "room.full", status: 409, params: { name: "A" } }).code).toBe(
        "room.full",
      );
      const child = defineErrors({
        name: "child",
        version: "1.0.0",
        domains: [],
        extends: [registry],
        codes: {},
      });
      expect(Object.keys(child.codes)).toContain("room.full");
    });
  }

  it("reads the same after it was read before being frozen", () => {
    const registry = fresh();
    const before = registry.codes;
    Object.freeze(registry);
    expect(registry.codes).toBe(before);
    expect(registry.domains).toEqual(expected.domains);
  });
});

describe("reading a registry through a client", () => {
  it("reads codes and enums once, not once per problem", () => {
    const base = fresh();
    const registry: typeof base = Object.create(base);
    let reads = 0;
    for (const key of ["codes", "enums"] as const) {
      Object.defineProperty(registry, key, {
        get() {
          reads += 1;
          return base[key];
        },
      });
    }
    const client = createErrorClient(registry, { intl });
    const wire = { code: "room.full", status: 409, params: { name: "A" } };
    for (let i = 0; i < 1000; i += 1) client.from(wire);
    expect(reads).toBeLessThanOrEqual(4);
  });
});
