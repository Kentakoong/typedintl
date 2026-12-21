import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { diffRegistries, versionBump, type ChangeClass } from "../../src/contract/diff.js";
import { registryHash } from "../../src/contract/vendor.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

interface Param {
  type: string;
  optional?: boolean;
  enum?: string;
  description?: string;
}
interface Code {
  status?: number;
  origin?: string;
  surface?: string;
  retryable?: boolean;
  safeDetails?: boolean;
  title?: string;
  description?: string;
  since?: string;
  visibility?: string;
  deprecated?: { since?: string; reason?: string };
  params?: Record<string, Param>;
}
interface Registry {
  name: string;
  version: string;
  typeBase?: string;
  surfaces: string[];
  domains: (string | { id: string; owner?: string; description?: string })[];
  enums: Record<string, string[]>;
  codes: Record<string, Code>;
  retired: { code: string; since?: string }[];
  extensions?: Record<string, unknown>;
}

const BASE: Registry = {
  name: "shop-api",
  version: "1.2.0",
  typeBase: "https://errors.example.com/",
  surfaces: ["toast", "field", "form", "screen"],
  domains: [{ id: "auth", owner: "identity", description: "Accounts" }, "credits"],
  enums: { unit: ["items", "boxes"] },
  codes: {
    "auth.email_taken": {
      status: 409,
      surface: "field",
      title: "Email taken",
      description: "Sign-up with a known email.",
      params: { email: { type: "string" }, hint: { type: "string", optional: true } },
    },
    "credits.insufficient": {
      status: 402,
      params: {
        required: { type: "integer" },
        unit: { type: "enum", enum: "unit", optional: true },
      },
    },
  },
  retired: [{ code: "auth.locked", since: "1.1.0" }],
};

function code(registry: Registry, name: string): Code {
  const found = registry.codes[name];
  if (found === undefined) throw new Error(`no code ${name}`);
  return found;
}

function params(registry: Registry, name: string): Record<string, Param> {
  const def = code(registry, name);
  def.params ??= {};
  return def.params;
}

/** BASE with `change` applied to a deep copy. */
function edit(change: (registry: Registry) => void): Registry {
  const copy = structuredClone(BASE);
  change(copy);
  return copy;
}

const ROWS: readonly (readonly [string, ChangeClass, Registry])[] = [
  // minor
  [
    "add a code",
    "minor",
    edit((r) => {
      r.codes["credits.expired"] = { status: 410 };
    }),
  ],
  [
    "add an optional param",
    "minor",
    edit((r) => {
      params(r, "credits.insufficient")["balance"] = { type: "integer", optional: true };
    }),
  ],
  [
    "add an enum value",
    "minor",
    edit((r) => {
      r.enums = { unit: ["items", "boxes", "pallets"] };
    }),
  ],
  [
    "add an enum",
    "minor",
    edit((r) => {
      r.enums["size"] = ["s", "m"];
    }),
  ],
  [
    "deprecate a code",
    "minor",
    edit((r) => {
      code(r, "auth.email_taken").deprecated = { since: "1.3.0", reason: "split" };
    }),
  ],
  [
    "add a surface value",
    "minor",
    edit((r) => {
      r.surfaces.push("media");
    }),
  ],
  [
    "add a domain",
    "minor",
    edit((r) => {
      r.domains.push("billing");
    }),
  ],
  [
    "change surface",
    "minor",
    edit((r) => {
      code(r, "credits.insufficient").surface = "screen";
    }),
  ],
  // patch
  [
    "change title",
    "patch",
    edit((r) => {
      code(r, "auth.email_taken").title = "Email in use";
    }),
  ],
  [
    "change description",
    "patch",
    edit((r) => {
      code(r, "auth.email_taken").description = "Other text";
    }),
  ],
  [
    "change retryable",
    "patch",
    edit((r) => {
      code(r, "credits.insufficient").retryable = true;
    }),
  ],
  [
    "change safeDetails",
    "patch",
    edit((r) => {
      code(r, "credits.insufficient").safeDetails = true;
    }),
  ],
  [
    "change since",
    "patch",
    edit((r) => {
      code(r, "credits.insufficient").since = "1.0.0";
    }),
  ],
  [
    "change a param description",
    "patch",
    edit((r) => {
      params(r, "auth.email_taken")["email"] = { type: "string", description: "Address" };
    }),
  ],
  [
    "change a domain owner",
    "patch",
    edit((r) => {
      r.domains = [{ id: "auth", owner: "growth" }, "credits"];
    }),
  ],
  [
    "change extensions",
    "patch",
    edit((r) => {
      r.extensions = { "x-acme": { a: 1 } };
    }),
  ],
  // major
  [
    "add a required param",
    "major",
    edit((r) => {
      params(r, "credits.insufficient")["balance"] = { type: "integer" };
    }),
  ],
  [
    "make an optional param required",
    "major",
    edit((r) => {
      params(r, "auth.email_taken")["hint"] = { type: "string" };
    }),
  ],
  [
    "make a required param optional",
    "major",
    edit((r) => {
      params(r, "auth.email_taken")["email"] = { type: "string", optional: true };
    }),
  ],
  [
    "change a param type",
    "major",
    edit((r) => {
      params(r, "credits.insufficient")["required"] = { type: "number" };
    }),
  ],
  [
    "change status",
    "major",
    edit((r) => {
      code(r, "credits.insufficient").status = 400;
    }),
  ],
  [
    "change origin",
    "major",
    edit((r) => {
      code(r, "credits.insufficient").origin = "both";
    }),
  ],
  [
    "remove a param",
    "major",
    edit((r) => {
      delete params(r, "auth.email_taken")["hint"];
    }),
  ],
  [
    "retire a code",
    "major",
    edit((r) => {
      delete r.codes["credits.insufficient"];
      r.retired.push({ code: "credits.insufficient", since: "2.0.0" });
    }),
  ],
  [
    "remove a code without retiring it",
    "major",
    edit((r) => {
      delete r.codes["credits.insufficient"];
    }),
  ],
  [
    "remove an enum value",
    "major",
    edit((r) => {
      r.enums = { unit: ["items"] };
    }),
  ],
  [
    "remove a surface value",
    "major",
    edit((r) => {
      r.surfaces = ["toast", "field", "form"];
    }),
  ],
  [
    "change typeBase",
    "major",
    edit((r) => {
      r.typeBase = "https://errors.example.org/";
    }),
  ],
  [
    "make a code internal",
    "major",
    edit((r) => {
      code(r, "credits.insufficient").visibility = "internal";
    }),
  ],
  // forbidden
  [
    "rename a code",
    "forbidden",
    edit((r) => {
      r.codes["credits.short"] = code(r, "credits.insufficient");
      delete r.codes["credits.insufficient"];
    }),
  ],
  [
    "reuse a retired code",
    "forbidden",
    edit((r) => {
      r.codes["auth.locked"] = { status: 423 };
      r.retired = [];
    }),
  ],
  [
    "remove a code from retired",
    "forbidden",
    edit((r) => {
      r.retired = [];
    }),
  ],
];

function row(name: string): Registry {
  const found = ROWS.find(([rowName]) => rowName === name);
  if (found === undefined) throw new Error(`no row ${name}`);
  return found[2];
}

const bumped = (version: string, after: Registry): Registry => ({ ...after, version });

/** BASE with an `x-acme` vendor field on auth.email_taken. */
const vendor = (value: unknown): Registry =>
  edit((r) => {
    Object.assign(code(r, "auth.email_taken"), { "x-acme": value });
  });

async function runDiff(after: Registry, ...flags: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sources = createMemorySourceProvider({
    "old.json": JSON.stringify(BASE),
    "new.json": JSON.stringify(after),
  });
  const io = {
    stdout: (message: string) => {
      stdout.push(message);
    },
    stderr: (message: string) => {
      stderr.push(message);
    },
    createProvider: () => sources,
  };
  const exit = await runCli(["contract", "diff", "old.json", "new.json", ...flags], io);
  return { code: exit, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

describe("contract diff classification", () => {
  it.each(ROWS)("%s is %s", (_name, expected, after) => {
    const diff = diffRegistries(BASE, after);
    expect(diff.level).toBe(expected);
    expect(diff.changes.length).toBeGreaterThan(0);
  });

  it("ignores key order and explicit defaults", () => {
    const reordered = edit((r) => {
      const insufficient = code(r, "credits.insufficient");
      const email = code(r, "auth.email_taken");
      r.codes = {
        "credits.insufficient": {
          ...insufficient,
          origin: "server",
          retryable: false,
          safeDetails: false,
          surface: "toast",
        },
        "auth.email_taken": email,
      };
    });
    expect(diffRegistries(BASE, reordered)).toMatchObject({ level: "none", changes: [] });
  });

  it("a code's x-* vendor field is a patch change and leaves the contract hash alone", () => {
    const added = diffRegistries(BASE, vendor({ legacyCode: 4020 }));
    expect(added.level).toBe("patch");
    expect(added.changes.map((change) => change.path)).toEqual([
      "codes.auth.email_taken.x-acme.legacyCode",
    ]);
    const changed = diffRegistries(vendor({ legacyCode: 4020 }), vendor({ legacyCode: 4021 }));
    expect(changed.level).toBe("patch");
    expect(diffRegistries(vendor({ legacyCode: 4020 }), BASE).level).toBe("patch");
    expect(registryHash(vendor({ legacyCode: 4020 }))).toBe(registryHash(BASE));
  });

  it("reports a rename with both codes in the message", () => {
    const change = diffRegistries(BASE, row("rename a code")).changes.find(
      (item) => item.class === "forbidden",
    );
    expect(change?.message).toContain('renamed to "credits.short"');
  });

  it("a shared status alone is no rename: different last segment and no params", () => {
    const removed = diffRegistries(
      twoDomains({ "auth.a": { status: 400 } }),
      twoDomains({ "billing.b": { status: 400 } }),
    ).changes.find((item) => item.path === "codes.auth.a");
    expect(removed).toMatchObject({
      class: "major",
      message: "removed without being retired (retire it instead)",
    });
    const moved = diffRegistries(
      twoDomains({ "auth.a": { status: 400 } }),
      twoDomains({ "billing.a": { status: 400 } }),
    ).changes.find((item) => item.path === "codes.auth.a");
    expect(moved?.class).toBe("forbidden");
  });
});

/** A registry with the auth and billing domains and `codes`. */
const twoDomains = (codes: Record<string, unknown>) => ({
  name: "a",
  version: "1.0.0",
  domains: ["auth", "billing"],
  codes,
});

describe("version bumps", () => {
  it.each([
    ["1.2.0", "2.0.0", "major"],
    ["1.2.0", "1.3.0", "minor"],
    ["1.2.0", "1.2.1", "patch"],
    ["1.2.0", "1.2.0", "none"],
    ["1.2.0", "1.1.9", "downgrade"],
    ["1.2.0", "next", "invalid"],
    ["1.2.0-rc.1", "1.2.0", "none"],
  ] as const)("%s -> %s is %s", (from, to, bump) => {
    expect(versionBump(from, to)).toBe(bump);
  });

  it.each([
    ["minor change, minor bump", "add a code", "1.3.0", true],
    ["minor change, patch bump", "add a code", "1.2.1", false],
    ["minor change, major bump", "add a code", "2.0.0", true],
    ["major change, minor bump", "add a required param", "1.3.0", false],
    ["major change, major bump", "add a required param", "2.0.0", true],
    ["patch change, no bump", "change title", "1.2.0", false],
    ["patch change, patch bump", "change title", "1.2.1", true],
  ] as const)("%s -> bumpOk %s", (_name, change, version, ok) => {
    expect(diffRegistries(BASE, bumped(version, row(change))).bumpOk).toBe(ok);
  });

  it("before 1.0.0 a minor bump covers major changes and a patch bump minor ones", () => {
    const base = { ...BASE, version: "0.4.0" };
    expect(diffRegistries(base, bumped("0.5.0", row("add a required param"))).bumpOk).toBe(true);
    expect(diffRegistries(base, bumped("0.4.1", row("add a code"))).bumpOk).toBe(true);
    expect(diffRegistries(base, bumped("0.4.1", row("add a required param"))).bumpOk).toBe(false);
  });

  it("forbidden changes are never covered", () => {
    expect(diffRegistries(BASE, bumped("9.0.0", row("rename a code"))).bumpOk).toBe(false);
  });
});

describe("typedintl contract diff", () => {
  it("prints the classification and passes without --require-bump", async () => {
    const result = await runDiff(row("add a required param"));
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 change(s), major (1.2.0 -> 1.2.0, none bump):");
    expect(result.stdout).toContain(
      "codes.credits.insufficient.params.balance: added required param",
    );
  });

  it("--require-bump fails when the bump is too small", async () => {
    const result = await runDiff(bumped("1.3.0", row("add a required param")), "--require-bump");
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      "version 1.2.0 -> 1.3.0 is a minor bump, but the changes are major.",
    );
    expect(
      (await runDiff(bumped("2.0.0", row("add a required param")), "--require-bump")).code,
    ).toBe(0);
  });

  it("fails on forbidden changes even without --require-bump", async () => {
    const result = await runDiff(row("reuse a retired code"));
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("reuses a retired code");
  });

  it("supports json and github formats", async () => {
    const json = await runDiff(row("add a required param"), "--format", "json");
    const parsed: unknown = JSON.parse(json.stdout);
    expect(parsed).toMatchObject({ level: "major", bump: "none", bumpOk: false });
    const github = await runDiff(
      bumped("1.2.1", row("add a required param")),
      "--format",
      "github",
      "--require-bump",
    );
    expect(github.code).toBe(1);
    expect(github.stdout).toContain("::notice::[major] codes.credits.insufficient.params.balance");
    expect(github.stdout).toContain("::error::version 1.2.0 -> 1.2.1 is a patch bump");
  });

  it("rejects bad usage", async () => {
    expect((await runDiff(BASE, "--format", "sarif")).code).toBe(2);
    const stderr: string[] = [];
    const io = {
      stdout: () => undefined,
      stderr: (message: string) => {
        stderr.push(message);
      },
      createProvider: () => createMemorySourceProvider({}),
    };
    expect(await runCli(["contract", "diff", "only.json"], io)).toBe(2);
    expect(await runCli(["contract", "nope"], io)).toBe(2);
    expect(stderr.join("\n")).toContain('Expected: "pull" | "check" | "diff"');
    expect(await runCli(["contract", "--help"], io)).toBe(0);
  });
});

describe("diffRegistries: nested params, retired entries and surfaces", () => {
  interface ItemField {
    type: string;
    optional?: boolean;
    description?: string;
  }
  interface ItemsParam {
    type: "list";
    description?: string;
    of: { type: "object"; fields: Record<string, ItemField> };
  }
  const ITEMS: ItemsParam = {
    type: "list",
    description: "Unavailable items",
    of: {
      type: "object",
      fields: {
        sku: { type: "string", description: "Stock keeping unit" },
        qty: { type: "integer", optional: true },
      },
    },
  };
  /** BASE plus a code with a list-of-object param, after `change` (on copies). */
  const nested = (change: (registry: Registry, items: ItemsParam) => void = () => undefined) => {
    const registry = structuredClone(BASE);
    const items = structuredClone(ITEMS);
    change(registry, items);
    return {
      ...registry,
      codes: { ...registry.codes, "credits.items": { status: 400, params: { items } } },
    };
  };
  const NESTED = nested();
  const FIELDS = "codes.credits.items.params.items.of.fields";

  const TABLE: readonly (readonly [string, ChangeClass, unknown, string, string])[] = [
    [
      "item field description",
      "patch",
      nested((_r, items) => {
        items.of.fields["sku"] = { type: "string", description: "SKU" };
      }),
      `${FIELDS}.sku`,
      "param description changed",
    ],
    [
      "list description",
      "patch",
      nested((_r, items) => {
        items.description = "Other";
      }),
      "codes.credits.items.params.items",
      "param description changed",
    ],
    [
      "add an optional item field",
      "minor",
      nested((_r, items) => {
        items.of.fields["note"] = { type: "string", optional: true };
      }),
      `${FIELDS}.note`,
      "added optional param",
    ],
    [
      "add a required item field",
      "major",
      nested((_r, items) => {
        items.of.fields["note"] = { type: "string" };
      }),
      `${FIELDS}.note`,
      "added required param",
    ],
    [
      "remove an item field",
      "major",
      nested((_r, items) => {
        items.of.fields = { sku: { type: "string", description: "Stock keeping unit" } };
      }),
      `${FIELDS}.qty`,
      "removed param",
    ],
    [
      "make an optional item field required",
      "major",
      nested((_r, items) => {
        items.of.fields["qty"] = { type: "integer" };
      }),
      `${FIELDS}.qty`,
      "optional param became required",
    ],
    [
      "change an item field type",
      "major",
      nested((_r, items) => {
        items.of.fields["qty"] = { type: "number", optional: true };
      }),
      `${FIELDS}.qty`,
      'param type changed from {"type":"integer"} to {"type":"number"}',
    ],
    [
      "edit retired[].since",
      "patch",
      nested((r) => {
        r.retired = [{ code: "auth.locked", since: "1.0.0" }];
      }),
      "retired.auth.locked",
      'since changed from "1.1.0" to "1.0.0"',
    ],
    [
      "surface away from field",
      "major",
      nested((r) => {
        code(r, "auth.email_taken").surface = "toast";
      }),
      "codes.auth.email_taken.surface",
      'surface changed from "field" to "toast" (removes the field error constructors)',
    ],
    [
      "surface to field",
      "minor",
      nested((r) => {
        code(r, "credits.insufficient").surface = "field";
      }),
      "codes.credits.insufficient.surface",
      'surface changed from "toast" to "field"',
    ],
    [
      "surface between other surfaces",
      "minor",
      nested((r) => {
        code(r, "credits.insufficient").surface = "screen";
      }),
      "codes.credits.insufficient.surface",
      'surface changed from "toast" to "screen"',
    ],
  ];

  it.each(TABLE)("%s is %s", (_name, expected, after, path, message) => {
    const diff = diffRegistries(NESTED, after);
    expect(diff.changes).toEqual([{ class: expected, path, message }]);
    expect(diff.level).toBe(expected);
  });
});
