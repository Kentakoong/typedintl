import { describe, expect, it } from "vitest";
import { formatDiagnostics } from "../../src/check/formatters.js";
import { runCli, type CliIo } from "../../src/cli.js";
import type { RegistryDiff } from "../../src/contract/diff.js";
import {
  formatContractCheck,
  formatContractDiff,
  type ContractFormat,
} from "../../src/contract/vendor.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import { escapeControls } from "../../src/terminal-text.js";
import type { CheckResult, SourceProvider } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

/** A catalog key that would forge an annotation, set a terminal title and reverse the text. */
const HOSTILE = "a\n::error file=src/x.ts::forged\u001B]0;pwned\u0007\u202E\u009B";
const UNSAFE_RE = /[\p{Cc}\p{Cf}]/u;

/** Lines of `out` other than the ones `allowed` says are real annotations. */
const forgedAnnotations = (out: string, allowed = 0): number =>
  out.split("\n").filter((line) => line.trimStart().startsWith("::")).length - allowed;

function result(message: string, file: string): CheckResult {
  return {
    diagnostics: [{ rule: "missing-key", severity: "error", message, file, line: 1, column: 1 }],
    errors: 1,
    warnings: 0,
    infos: 0,
    passed: false,
    stats: { filesScanned: 1, locales: ["en"], totalKeys: 1, usedKeys: 1 },
  };
}

function capture(sources: SourceProvider): { io: CliIo; out: string[] } {
  const out: string[] = [];
  const io: CliIo = {
    stdout: (message) => {
      out.push(message);
    },
    stderr: (message) => {
      out.push(message);
    },
    createProvider: () => sources,
  };
  return { io, out };
}

/** No control or format character, other than the newlines between lines. */
const hasUnsafe = (out: string): boolean => out.split("\n").some((line) => UNSAFE_RE.test(line));

describe("project text in human-readable reports", () => {
  it("escapes controls, format characters and line separators as \\uXXXX", () => {
    expect(escapeControls("a\u001B[31mb\u202Ec\u2028d\u0085e\tf")).toBe(
      String.raw`a\u001B[31mb\u202Ec\u2028d\u0085e\u0009f`,
    );
    expect(escapeControls("Grüße 👋 {name}")).toBe("Grüße 👋 {name}");
  });

  it("pretty, github and sarif reports carry no terminal sequence or forged annotation", () => {
    const hostile = result(`Missing key "${HOSTILE}".`, `locales/${HOSTILE}.ts`);
    const pretty = formatDiagnostics(hostile, "pretty");
    expect(hasUnsafe(pretty)).toBe(false);
    expect(forgedAnnotations(pretty)).toBe(0);
    expect(pretty).toContain(String.raw`a\u000A::error file=src/x.ts::forged\u001B]0;pwned`);
    const github = formatDiagnostics(hostile, "github");
    expect(hasUnsafe(github)).toBe(false);
    expect(forgedAnnotations(github, 1)).toBe(0);
    expect(github).toContain(String.raw`a%0A::error file=src/x.ts::forged\u001B]0;pwned\u0007`);
    expect(hasUnsafe(formatDiagnostics(hostile, "sarif"))).toBe(false);
  });

  it("typedintl check escapes a hostile catalog key end to end", async () => {
    const sources = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({ locales: ["en", "fr"], defaultLocale: "en" }),
      "locales/en.ts": catalogModule({ [HOSTILE]: "Hi" }),
      "locales/fr.ts": catalogModule({}),
      "src/a.ts": "export const a = 1;\n",
    });
    for (const format of ["pretty", "github"]) {
      const { io, out } = capture(sources);
      // oxlint-disable-next-line no-await-in-loop -- One format at a time.
      expect(await runCli(["check", "--format", format], io)).toBe(1);
      const text = out.join("\n");
      expect(text).toContain("::error");
      expect(hasUnsafe(text)).toBe(false);
      expect(text).not.toMatch(/^::error file=src\/x\.ts/mu);
    }
  });

  it("typedintl compile escapes a hostile key in its error lines", async () => {
    const sources = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({
        locales: ["en"],
        defaultLocale: "en",
        syntax: "icu",
      }),
      "locales/en.ts": catalogModule({ [HOSTILE]: "Hi {name" }),
    });
    const { io, out } = capture(sources);
    expect(await runCli(["compile"], io)).toBe(1);
    const text = out.join("\n");
    expect(text).toContain("Invalid ICU syntax");
    expect(hasUnsafe(text)).toBe(false);
    expect(forgedAnnotations(text)).toBe(0);
  });

  it("contract reports escape registry paths and messages", () => {
    const diff: RegistryDiff = {
      changes: [{ class: "forbidden", path: `codes.${HOSTILE}`, message: HOSTILE }],
      level: "forbidden",
      fromVersion: `1.0.0${HOSTILE}`,
      toVersion: "2.0.0",
      bump: "major",
      bumpOk: true,
    };
    const formats: readonly ContractFormat[] = ["pretty", "github"];
    for (const format of formats) {
      const out = formatContractDiff(diff, format, true);
      expect(hasUnsafe(out)).toBe(false);
      expect(forgedAnnotations(out, format === "github" ? 1 : 0)).toBe(0);
    }
    const check = formatContractCheck(
      {
        findings: [{ rule: "contract-lock-missing", file: "errors.lock.json", message: HOSTILE }],
        diff,
      },
      "pretty",
    );
    expect(hasUnsafe(check)).toBe(false);
    expect(forgedAnnotations(check)).toBe(0);
  });
});
