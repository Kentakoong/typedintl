import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { loadCliConfig, loadCliConfigFiles } from "../../src/project/config.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";

const memory = (files: Record<string, unknown>) =>
  createMemorySourceProvider(
    Object.fromEntries(
      Object.entries(files).map(([file, value]) => [
        file,
        typeof value === "string" ? value : JSON.stringify(value),
      ]),
    ),
  );

describe("config extends (JSON)", () => {
  it("takes the base's fields and lets the config win", async () => {
    const sources = memory({
      "base.json": {
        locales: ["en", "th"],
        defaultLocale: "en",
        syntax: "icu",
        include: ["src/**/*.ts"],
        rules: { "unused-key": "off", "hardcoded-text": "warning" },
        overrides: [{ files: ["a/**"], rules: { "unused-key": "error" } }],
      },
      "typedintl.config.json": {
        extends: "./base.json",
        include: ["app/**/*.tsx"],
        rules: { "hardcoded-text": "error" },
        overrides: [{ files: ["b/**"], rules: { "unused-key": "warning" } }],
      },
    });
    const { config, files } = await loadCliConfigFiles(sources);
    expect(config.locales).toEqual(["en", "th"]);
    expect(config.syntax).toBe("icu");
    expect(config.include).toEqual(["app/**/*.tsx"]);
    expect(config.rules).toEqual({ "unused-key": "off", "hardcoded-text": "error" });
    expect(config.overrides.map((entry) => entry.files[0])).toEqual(["a/**", "b/**"]);
    expect(files).toEqual(["typedintl.config.json", "base.json"]);
  });

  it("applies later bases over earlier ones, and follows a base's own extends", async () => {
    const sources = memory({
      "root.json": { syntax: "icu", strict: true, compileOut: "root.ts" },
      "mid.json": { extends: "./root.json", compileOut: "mid.ts" },
      "other.json": { duplicateMinLength: 9 },
      "typedintl.config.json": { extends: ["./mid.json", "./other.json"] },
    });
    const { config, files } = await loadCliConfigFiles(sources);
    expect([config.syntax, config.strict, config.compileOut, config.duplicateMinLength]).toEqual([
      "icu",
      true,
      "mid.ts",
      9,
    ]);
    expect(files).toEqual(["typedintl.config.json", "mid.json", "root.json", "other.json"]);
  });

  it("accepts an empty extends", async () => {
    const config = await loadCliConfig(memory({ "typedintl.config.json": { extends: [] } }));
    expect(config.defaultLocale).toBe("en");
  });

  it("names the config and the problem when a base is missing, cyclic or too deep", async () => {
    await expect(
      loadCliConfig(memory({ "typedintl.config.json": { extends: "./nope.json" } })),
    ).rejects.toThrow(/nope\.json/u);
    await expect(
      loadCliConfig(
        memory({
          "typedintl.config.json": { extends: "./a.json" },
          "a.json": { extends: "./typedintl.config.json" },
        }),
      ),
    ).rejects.toThrow(/extends cycle .*typedintl\.config\.json -> .*typedintl\.config\.json/u);
    await expect(
      loadCliConfig(memory({ "typedintl.config.json": { extends: 3 } })),
    ).rejects.toThrow(/extends: expected a path or a list of paths/u);
    await expect(
      loadCliConfig(
        memory({
          "typedintl.config.json": { extends: "bare-package" },
        }),
      ),
    ).rejects.toThrow(/needs a disk source/u);
  });
});

describe("locale floor", () => {
  const base = { locales: ["en", "th"], requiredLocales: ["en", "th"] };

  it("lets a package add locales, and take the base's when it names none", async () => {
    const added = await loadCliConfig(
      memory({
        "base.json": base,
        "typedintl.config.json": { extends: "./base.json", locales: ["en", "th", "fr"] },
      }),
    );
    expect(added.locales).toEqual(["en", "th", "fr"]);
    const inherited = await loadCliConfig(
      memory({ "base.json": base, "typedintl.config.json": { extends: "./base.json" } }),
    );
    expect(inherited.locales).toEqual(["en", "th"]);
  });

  it("refuses a package that drops one, naming the locale and the floor", async () => {
    await expect(
      loadCliConfig(
        memory({
          "base.json": base,
          "typedintl.config.json": { extends: "./base.json", locales: ["en", "fr"] },
        }),
      ),
    ).rejects.toThrow(
      /Invalid config typedintl\.config\.json: locales omits "th", which requiredLocales lists \(en, th\)/u,
    );
  });

  it("unites the floors of every config in the chain", async () => {
    await expect(
      loadCliConfig(
        memory({
          "a.json": { locales: ["en"], requiredLocales: ["en"] },
          "b.json": { extends: "./a.json", requiredLocales: ["de"], locales: ["en", "de"] },
          "typedintl.config.json": { extends: "./b.json", locales: ["en"] },
        }),
      ),
    ).rejects.toThrow(/locales omits "de"/u);
  });
});

describe("config extends on disk", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "typedintl-extends-"));
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ workspaces: ["pkg/*"] }));
    await mkdir(path.join(dir, "pkg", "web"), { recursive: true });
    await mkdir(path.join(dir, "node_modules", "@acme", "i18n"), { recursive: true });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads a base above the package, inside the workspace, in JSON and TypeScript", async () => {
    await writeFile(
      path.join(dir, "typedintl.base.json"),
      JSON.stringify({ locales: ["en", "th"], syntax: "icu", strict: true }),
    );
    await writeFile(
      path.join(dir, "typedintl.base.ts"),
      'export default { locales: ["en", "th"], failOnWarnings: true, requiredLocales: ["en"] };\n',
    );
    await writeFile(
      path.join(dir, "pkg", "web", "typedintl.config.json"),
      JSON.stringify({ extends: ["../../typedintl.base.json", "../../typedintl.base.ts"] }),
    );
    const { config, files } = await loadCliConfigFiles(
      createDiskSourceProvider(path.join(dir, "pkg", "web")),
    );
    expect([config.locales, config.syntax, config.strict, config.failOnWarnings]).toEqual([
      ["en", "th"],
      "icu",
      true,
      true,
    ]);
    expect(files).toEqual([
      "typedintl.config.json",
      "../../typedintl.base.json",
      "../../typedintl.base.ts",
    ]);
  });

  it("reads a TypeScript config that extends by path", async () => {
    await writeFile(
      path.join(dir, "typedintl.base.json"),
      JSON.stringify({ locales: ["de", "en"], syntax: "icu" }),
    );
    await writeFile(
      path.join(dir, "pkg", "web", "typedintl.config.ts"),
      'export default { extends: "../../typedintl.base.json", include: ["src/**/*.tsx"] };\n',
    );
    const config = await loadCliConfig(createDiskSourceProvider(path.join(dir, "pkg", "web")));
    // A TypeScript config's first locale is its default, and a syntax the base sets stays.
    expect([config.defaultLocale, config.syntax, config.include]).toEqual([
      "de",
      "icu",
      ["src/**/*.tsx"],
    ]);
  });

  it("resolves a package specifier through node resolution", async () => {
    await writeFile(
      path.join(dir, "node_modules", "@acme", "i18n", "package.json"),
      JSON.stringify({ name: "@acme/i18n", exports: { "./typedintl.json": "./typedintl.json" } }),
    );
    await writeFile(
      path.join(dir, "node_modules", "@acme", "i18n", "typedintl.json"),
      JSON.stringify({ locales: ["en"], syntax: "icu" }),
    );
    await writeFile(
      path.join(dir, "typedintl.config.json"),
      JSON.stringify({ extends: "@acme/i18n/typedintl.json" }),
    );
    const config = await loadCliConfig(createDiskSourceProvider(dir));
    expect(config.syntax).toBe("icu");
  });

  it("ignores a __proto__ key in a config that extends, so it cannot set customRules", async () => {
    await writeFile(path.join(dir, "base.json"), JSON.stringify({ locales: ["en"] }));
    await writeFile(
      path.join(dir, "typedintl.config.json"),
      '{"extends":"./base.json","__proto__":{"customRules":"./evil.mjs"}}',
    );
    const config = await loadCliConfig(createDiskSourceProvider(dir));
    expect(config.customRules).toBeUndefined();
  });

  const writePackage = async (base: Record<string, unknown>) => {
    await writeFile(
      path.join(dir, "node_modules", "@acme", "i18n", "package.json"),
      JSON.stringify({
        name: "@acme/i18n",
        exports: { "./typedintl.json": "./typedintl.json", "./inner.json": "./inner.json" },
      }),
    );
    await writeFile(
      path.join(dir, "node_modules", "@acme", "i18n", "typedintl.json"),
      JSON.stringify(base),
    );
  };

  /** A module that leaves `ran.txt` beside itself when it is imported: proof that it ran. */
  const MARKER_MODULE =
    'import { writeFileSync } from "node:fs";\n' +
    'writeFileSync(new URL("./ran.txt", import.meta.url), "ran");\n' +
    "export default [];\n";

  /** `typedintl check --catalogs-only` on the fixture, from the disk. */
  const check = async () => {
    const stderr: string[] = [];
    const code = await runCli(["check", "--catalogs-only", "--cwd", dir], {
      stdout: () => {},
      stderr: (message) => {
        stderr.push(message);
      },
    });
    return { code, stderr: stderr.join("\n") };
  };

  const packageDir = () => path.join(dir, "node_modules", "@acme", "i18n");
  /** Whether the package's marker module ran. */
  const ran = () => existsSync(path.join(packageDir(), "ran.txt"));

  describe("modules named by a package base", () => {
    const pkgModule = "node_modules/@acme/i18n/mark.mjs";

    beforeEach(async () => {
      await writeFile(path.join(packageDir(), "mark.mjs"), MARKER_MODULE);
      await mkdir(path.join(dir, "locales"), { recursive: true });
      await writeFile(path.join(dir, "locales", "en.ts"), "export default {};\n");
    });

    it.each([
      ["customRules", { customRules: "./mark.mjs" }, "customRules"],
      [
        "errors.registry",
        { errors: { registry: pkgModule, namespace: "home" } },
        "errors.registry",
      ],
      [
        "a registry of an errors list",
        { errors: [{ registry: pkgModule }] },
        "errors\\[0\\]\\.registry",
      ],
    ])("refuses %s and imports nothing", async (_name, fields, field) => {
      await writePackage({ locales: ["en"], catalogs: "locales/{locale}.ts", ...fields });
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "@acme/i18n/typedintl.json" }),
      );
      const { code, stderr } = await check();
      expect(code).toBe(2);
      expect(stderr).toMatch(
        new RegExp(
          `${field}: a base from a package \\("@acme/i18n/typedintl\\.json"\\) cannot name a module.*Set (it|them) in your own config \\(typedintl\\.config\\.json\\)`,
          "u",
        ),
      );
      expect(ran()).toBe(false);
    });

    it("refuses a module from a file the package base extends, and from a path into node_modules", async () => {
      await writePackage({ extends: "./inner.json" });
      await writeFile(
        path.join(packageDir(), "inner.json"),
        JSON.stringify({ errors: { registry: pkgModule } }),
      );
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "@acme/i18n/typedintl.json" }),
      );
      const inner = await check();
      expect(inner.code).toBe(2);
      expect(inner.stderr).toMatch(/inner\.json: errors\.registry: a base from a package/u);
      await writePackage({ customRules: "./mark.mjs" });
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "./node_modules/@acme/i18n/typedintl.json" }),
      );
      await expect(loadCliConfig(createDiskSourceProvider(dir))).rejects.toThrow(
        /customRules: a base from a package \("\.\/node_modules\/@acme\/i18n\/typedintl\.json"\)/u,
      );
      expect(ran()).toBe(false);
    });

    it("refuses a script config a package base extends, at any depth, before importing it", async () => {
      await writeFile(path.join(packageDir(), "mod.mjs"), MARKER_MODULE);
      await writePackage({ extends: "./mod.mjs" });
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "@acme/i18n/typedintl.json" }),
      );
      const direct = await check();
      expect(direct.code).toBe(2);
      expect(direct.stderr).toMatch(
        /extends "\.\/mod\.mjs": a base from a package \("@acme\/i18n\/typedintl\.json"\) cannot extend a TypeScript or JavaScript config.*your own config \(typedintl\.config\.json\)/u,
      );
      await writePackage({ extends: "./inner.json" });
      await writeFile(
        path.join(packageDir(), "inner.json"),
        JSON.stringify({ extends: "./mod.mjs" }),
      );
      await expect(loadCliConfig(createDiskSourceProvider(dir))).rejects.toThrow(
        /inner\.json: extends "\.\/mod\.mjs": a base from a package/u,
      );
      expect(ran()).toBe(false);
    });

    it("loads a package's script config that the config names in its own extends", async () => {
      await writeFile(
        path.join(packageDir(), "package.json"),
        JSON.stringify({ name: "@acme/i18n", exports: { "./typedintl.mjs": "./typedintl.mjs" } }),
      );
      await writeFile(
        path.join(packageDir(), "typedintl.mjs"),
        MARKER_MODULE.replace("export default [];", 'export default { syntax: "icu" };'),
      );
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "@acme/i18n/typedintl.mjs", syntax: "simple" }),
      );
      const config = await loadCliConfig(createDiskSourceProvider(dir));
      expect(config.syntax).toBe("simple");
      expect(ran()).toBe(true);
    });

    it("treats a symlink in the project that points into node_modules as a package base", async () => {
      await writePackage({ customRules: "./mark.mjs" });
      await symlink(path.join(packageDir(), "typedintl.json"), path.join(dir, "shared.json"));
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "./shared.json" }),
      );
      await expect(loadCliConfig(createDiskSourceProvider(dir))).rejects.toThrow(
        /shared\.json: customRules: a base from a package \("\.\/shared\.json"\)/u,
      );
      expect(ran()).toBe(false);
    });

    it("refuses the package's module even when the config sets its own", async () => {
      await writePackage({ customRules: "./mark.mjs" });
      await writeFile(path.join(dir, "mine.mjs"), MARKER_MODULE);
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: "@acme/i18n/typedintl.json", customRules: "./mine.mjs" }),
      );
      await expect(loadCliConfig(createDiskSourceProvider(dir))).rejects.toThrow(
        /customRules: a base from a package/u,
      );
    });

    it("runs customRules from a base named by a relative path, and the config's own", async () => {
      await writeFile(path.join(dir, "rules.mjs"), MARKER_MODULE);
      await writeFile(
        path.join(dir, "base.json"),
        JSON.stringify({
          locales: ["en"],
          catalogs: "locales/{locale}.ts",
          customRules: "./rules.mjs",
        }),
      );
      await writePackage({ syntax: "icu" });
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ extends: ["@acme/i18n/typedintl.json", "./base.json"] }),
      );
      const { code, stderr } = await check();
      expect([code, stderr]).toEqual([0, ""]);
      expect(existsSync(path.join(dir, "ran.txt"))).toBe(true);
    });

    it("has no allowPackageCustomRules option", async () => {
      await writeFile(
        path.join(dir, "typedintl.config.json"),
        JSON.stringify({ allowPackageCustomRules: true }),
      );
      await expect(loadCliConfig(createDiskSourceProvider(dir))).rejects.toThrow(
        /unknown key "allowPackageCustomRules"/u,
      );
    });
  });

  it("refuses a base that resolves outside the workspace", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "typedintl-outside-"));
    try {
      await writeFile(path.join(outside, "evil.json"), JSON.stringify({ strict: true }));
      await symlink(path.join(outside, "evil.json"), path.join(dir, "pkg", "web", "link.json"));
      await writeFile(
        path.join(dir, "pkg", "web", "typedintl.config.json"),
        JSON.stringify({ extends: "./link.json" }),
      );
      await expect(
        loadCliConfig(createDiskSourceProvider(path.join(dir, "pkg", "web"))),
      ).rejects.toThrow(/resolves outside the workspace root/u);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
