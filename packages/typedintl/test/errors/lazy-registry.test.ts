/* oxlint-disable typescript/require-await, require-await, typescript/strict-void-return, typescript/no-unnecessary-type-assertion, typescript/no-unsafe-type-assertion, typescript/consistent-type-assertions, typescript/no-unsafe-assignment, eslint/no-void, eslint/no-nested-ternary, unicorn/consistent-function-scoping -- Partial catalogs and failing loaders the typed API refuses. */
import { describe, expect, it } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import {
  bindErrors,
  createErrorClient,
  defineErrors,
  p,
  type ErrorClient,
  type ErrorClientIssue,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const apiErrors = defineErrors({
  name: "lazy-api",
  version: "1.0.0",
  domains: ["room"],
  codes: { "room.full": { status: 409, surface: "field", params: { name: p.string() } } },
});

const intl = {
  getLocale: () => "en",
  has: (key: string) => key === "errors.room.full.message" || key === "errors.generic.500.message",
  t: (key: string, params?: Record<string, unknown>) =>
    key === "errors.room.full.message"
      ? `Room ${String(params?.["name"])} is full.`
      : key === "errors.generic.500.message"
        ? "Server trouble."
        : key,
};

const wire = { code: "room.full", status: 409, params: { name: "A" } };

/** A loader that resolves when `release()` is called, counting its calls. */
function gate<T>(value: T) {
  let release: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = { calls: 0 };
  return {
    state,
    release,
    load: () => {
      state.calls += 1;
      return opened.then(() => value);
    },
  };
}

describe("a registry given as a loader", () => {
  it("is not loaded when the client is created", () => {
    const loader = gate(apiErrors);
    createErrorClient(loader.load, { intl });
    expect(loader.state.calls).toBe(0);
  });

  it("parse() waits for the load, then decodes with the registry", async () => {
    const loader = gate(apiErrors);
    const errors = createErrorClient(loader.load, { intl });
    const pending = errors.parse(wire);
    expect(errors.ready).toBe(false);
    loader.release();
    const problem = await pending;
    expect(errors.ready).toBe(true);
    expect(problem.kind).toBe("known");
    expect(errors.present(problem)).toMatchObject({ message: "Room A is full.", surface: "field" });
    expect(loader.state.calls).toBe(1);
  });

  it("accepts the module namespace and finds its registry export", async () => {
    const errors = createErrorClient(() => Promise.resolve({ apiErrors, other: 1 }), { intl });
    await errors.preload();
    expect(errors.from(wire).kind).toBe("known");
    expect(errors.registry).toBe(apiErrors);
  });

  it("before the load, synchronous calls give the generic copy and start the load", async () => {
    const loader = gate(apiErrors);
    const issues: ErrorClientIssue[] = [];
    const errors = createErrorClient(loader.load, {
      intl,
      onIssue: (issue) => void issues.push(issue),
    });
    const early = errors.from(wire);
    expect(early.kind).toBe("unknown");
    expect(errors.message(early)).toBe("Something went wrong.");
    expect(errors.is(early, "room.full")).toBe(false);
    expect(loader.state.calls).toBe(1);
    expect(issues).toEqual([]);
    loader.release();
    await errors.preload();
    expect(errors.from(wire).kind).toBe("known");
    expect(errors.message(errors.from(wire))).toBe("Room A is full.");
  });

  it("shares one load between preload(), parse() and further clients of a binding", async () => {
    const loader = gate(apiErrors);
    const binding = bindErrors(loader.load);
    const first = binding.create(intl);
    const second = binding.create(intl);
    const all = Promise.all([first.preload(), first.parse(wire), second.parse(wire)]);
    loader.release();
    await all;
    expect(loader.state.calls).toBe(1);
    expect(second.from(wire).kind).toBe("known");
  });

  it("works through defineI18n({ errors }), one load for the instance and its views", async () => {
    const loader = gate(apiErrors);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a partial catalog
    const i18n = defineI18n({
      messages: { errors: { room: { full: { message: "Room {name} is full." } } } },
      syntax: icuSyntax,
      errors: bindErrors(loader.load),
    } as never) as unknown as { readonly errors: ErrorClient<typeof apiErrors> };
    expect(loader.state.calls).toBe(0);
    loader.release();
    const problem = await i18n.errors.parse(wire);
    expect(problem.kind).toBe("known");
    expect(i18n.errors.message(problem)).toBe("Room A is full.");
    expect(loader.state.calls).toBe(1);
  });

  it("a failed load reports once, decodes as unknown and retries on the next call", async () => {
    const issues: ErrorClientIssue[] = [];
    let attempts = 0;
    const errors = createErrorClient(
      (): Promise<typeof apiErrors> => {
        attempts += 1;
        return attempts === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(apiErrors);
      },
      { intl, onIssue: (issue) => void issues.push(issue) },
    );
    expect((await errors.parse(wire)).kind).toBe("unknown");
    expect(issues).toEqual([{ kind: "registry-load-failed", error: expect.any(Error) }]);
    expect(errors.ready).toBe(false);
    expect((await errors.parse(wire)).kind).toBe("known");
    expect(errors.ready).toBe(true);
  });

  it("a module with no registry export is a failed load, not a throw", async () => {
    const issues: ErrorClientIssue[] = [];
    const noRegistry = (() => Promise.resolve({ nope: 1 })) as unknown as () => Promise<
      typeof apiErrors
    >;
    const errors = createErrorClient(noRegistry, {
      intl,
      onIssue: (issue) => void issues.push(issue),
    });
    expect((await errors.parse(wire)).kind).toBe("unknown");
    expect(issues.map((issue) => issue.kind)).toEqual(["registry-load-failed"]);
  });

  describe("which registry a module gives", () => {
    const other = defineErrors({
      name: "other-api",
      version: "1.0.0",
      domains: ["room"],
      codes: { "room.full": { status: 409, surface: "field", params: { name: p.string() } } },
    });
    const cast = (load: () => Promise<unknown>) => load as () => Promise<typeof apiErrors>;

    it("takes the default export when it is a registry", async () => {
      const errors = createErrorClient(
        cast(async () => ({ default: other, apiErrors })),
        { intl },
      );
      await errors.preload();
      expect(errors.registry.name).toBe("other-api");
    });

    it("takes the one registry export, whatever else the module exports", async () => {
      const errors = createErrorClient(
        cast(async () => ({ name: "module", codes: {}, helper: () => 1, apiErrors })),
        { intl },
      );
      await errors.preload();
      expect(errors.registry.name).toBe("lazy-api");
      expect((await errors.parse(wire)).kind).toBe("known");
    });

    it("fails the load, naming the exports, when two exports are registries", async () => {
      const issues: ErrorClientIssue[] = [];
      const errors = createErrorClient(
        cast(async () => ({ zeta: apiErrors, alpha: other })),
        {
          intl,
          onIssue: (issue) => void issues.push(issue),
        },
      );
      await errors.preload();
      expect(errors.ready).toBe(false);
      expect(issues).toHaveLength(1);
      expect(String((issues[0] as { error: unknown }).error)).toMatch(/alpha.*zeta|zeta.*alpha/u);
    });

    it("does not take a plain object shaped like a registry for one", async () => {
      const issues: ErrorClientIssue[] = [];
      const errors = createErrorClient(
        cast(async () => ({ name: "x", codes: {} })),
        {
          intl,
          onIssue: (issue) => void issues.push(issue),
        },
      );
      await errors.preload();
      expect(errors.ready).toBe(false);
      expect(issues.map((issue) => issue.kind)).toEqual(["registry-load-failed"]);
    });
  });

  it("reading registry does not start the load, so spreading or serializing a client does not", () => {
    const loader = gate(apiErrors);
    const errors = createErrorClient(loader.load, { intl });
    void { ...errors };
    JSON.stringify(errors);
    expect(loader.state.calls).toBe(0);
  });

  it("is() does not read the registry, so it does not start the load", () => {
    const loader = gate(apiErrors);
    const errors = createErrorClient(loader.load, { intl });
    errors.is({}, "room.full");
    expect(loader.state.calls).toBe(0);
  });

  it("throwIfProblem decodes with the registry", async () => {
    const errors = createErrorClient(() => Promise.resolve(apiErrors), { intl });
    const response = new Response(JSON.stringify(wire), {
      status: 409,
      headers: { "Content-Type": "application/problem+json" },
    });
    await expect(errors.throwIfProblem(response)).rejects.toMatchObject({
      problem: { kind: "known", code: "room.full" },
    });
  });
});

describe("subscribing to readiness", () => {
  it("calls listeners once when the registry loads, and not after unsubscribing", async () => {
    const loader = gate(apiErrors);
    const errors = createErrorClient(loader.load, { intl });
    const seen: boolean[] = [];
    const kept = errors.subscribe(() => seen.push(errors.ready));
    errors.subscribe(() => seen.push(false))();
    expect(loader.state.calls).toBe(0);
    const loading = errors.preload();
    loader.release();
    await loading;
    expect(seen).toEqual([true]);
    kept();
  });

  it("an eager client never calls a listener", () => {
    const errors = createErrorClient(apiErrors, { intl });
    const seen: number[] = [];
    errors.subscribe(() => seen.push(1))();
    expect(seen).toEqual([]);
  });
});

describe("a registry loader under Vitest", () => {
  it("takes a real dynamic import of a module with other exports", async () => {
    const errors = createErrorClient(() => import("../fixtures/error-contract.js"), {
      intl,
    } as never) as unknown as ErrorClient<typeof apiErrors>;
    expect(errors.ready).toBe(false);
    await errors.preload();
    expect(errors.ready).toBe(true);
    expect(errors.registry.name).toBe("example-api");
  });
});

describe("a registry given as a value", () => {
  it("is ready at once", async () => {
    const errors = createErrorClient(apiErrors, { intl });
    expect(errors.ready).toBe(true);
    expect(errors.registry).toBe(apiErrors);
    await errors.preload();
    expect(errors.from(wire).kind).toBe("known");
  });
});
