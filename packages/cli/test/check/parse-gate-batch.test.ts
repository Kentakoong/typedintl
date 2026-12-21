/**
 * The parse gate's batches: the files it is not sure of, tried together in few children, with the
 * answers each would have had alone.
 */
import type * as ChildProcess from "node:child_process";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { parseCatalogModule, prepareCatalogModules } from "../../src/catalog/parse-gate.js";
import { checkProject } from "../../src/check/checker.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof ChildProcess>();
  return { ...original, spawnSync: vi.fn<typeof spawnSync>(original.spawnSync) };
});

// Where the system cannot start a process, `spawnSync` gives no output at all.
const failure = (): ReturnType<typeof spawnSync> => ({
  status: null,
  signal: null,
  // @ts-expect-error the shape `spawnSync` has when the child never started
  stdout: undefined,
  // @ts-expect-error the shape `spawnSync` has when the child never started
  stderr: undefined,
  output: [],
  pid: 0,
  error: Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN" }),
});

const honoured = (): boolean => true;
const starts = (): number => vi.mocked(spawnSync).mock.calls.length;
const bang = `${"!".repeat(70_000)}1`;

/** A catalog the gate is not sure of (a name outside ASCII), different for each `tag`. */
const unsure = (tag: string): string =>
  `export default { k${tag}: "${tag}" };\nconst \u00FC = 1;\n`;
/** A catalog nested deep enough to crash the parser on the child's stack, different for each `tag`. */
const crashing = (tag: string): string => `export default { k${tag}: ${bang} };\n`;

interface Entry {
  readonly file: string;
  readonly source: string;
}
const entry = (tag: string, source: string): Entry => ({ file: `${tag}.ts`, source });
const parse = (item: Entry): ReturnType<typeof parseCatalogModule> =>
  parseCatalogModule(item.file, item.source, undefined, honoured);

// Where the small stack is not honoured (Windows), these files are not tried in a child at all.
describe.skipIf(process.platform === "win32")(
  "the parse gate's batches",
  { timeout: 120_000 },
  () => {
    it("tries many files the gate is unsure of in one process", () => {
      vi.mocked(spawnSync).mockClear();
      const items = Array.from({ length: 60 }, (_, at) =>
        entry(`many${String(at)}`, unsure(`m${String(at)}`)),
      );
      prepareCatalogModules(items, honoured);
      expect(starts()).toBe(1);
      for (const item of items) expect(parse(item).errors).toEqual([]);
      // Each answer is kept: reading them starts nothing.
      expect(starts()).toBe(1);
      // The same files again are not tried again.
      prepareCatalogModules(items, honoured);
      expect(starts()).toBe(1);
    });

    it("keeps the answers before a crash, refuses the file that crashed and parses those after it", () => {
      vi.mocked(spawnSync).mockClear();
      const items = [
        entry("c0", unsure("c0")),
        entry("c1", unsure("c1")),
        entry("c2", crashing("c2")),
        entry("c3", unsure("c3")),
        entry("c4", unsure("c4")),
      ];
      // A shorter limit than a child gets in a real check, so a machine that is slow to end a
      // crashed process (the system writing a crash report) costs seconds here, not a minute.
      prepareCatalogModules(items, honoured, () => 5000);
      // The batch, the file it crashed on alone, and the files after it in a new child: three on
      // a machine that keeps up. Never fewer than the batch and the resume; never more than two
      // children per file, since each round settles at least one file with at most two children.
      const prepared = starts();
      expect(prepared).toBeGreaterThanOrEqual(2);
      expect(prepared).toBeLessThanOrEqual(2 * items.length);
      const results = items.map((item) => parse(item).errors);
      // What was prepared is kept: reading it starts nothing.
      expect(starts()).toBe(prepared);
      for (const at of [0, 1, 3, 4]) expect(results[at]).toEqual([]);
      expect(results[2]).toHaveLength(1);
      // A crash, or, where the system ends a crashed process slowly, the limit it ran into: the
      // file is refused either way, and its neighbours are not.
      expect(results[2]?.[0]?.message).toMatch(
        /^(nested too deep to parse safely: the parser crashed|timed out after )/u,
      );
    });

    it("refuses each of several crashing files and none of the files around them", () => {
      vi.mocked(spawnSync).mockClear();
      const items = [
        entry("d0", crashing("d0")),
        entry("d1", unsure("d1")),
        entry("d2", crashing("d2")),
        entry("d3", crashing("d3")),
        entry("d4", unsure("d4")),
      ];
      prepareCatalogModules(items, honoured, () => 5000);
      const refused = items.map((item) => parse(item).errors.length);
      expect(refused).toEqual([1, 0, 1, 1, 0]);
    });

    it("does not refuse a file that only crashed the batch", () => {
      vi.mocked(spawnSync).mockClear();
      const items = Array.from({ length: 5 }, (_, at) =>
        entry(`i${String(at)}`, unsure(`i${String(at)}`)),
      );
      // The batch child dies on the third file, which parses fine on its own.
      const crashedBatch: ReturnType<typeof spawnSync> = {
        status: null,
        signal: "SIGSEGV",
        stdout: "K 0\nK 1\n",
        stderr: "",
        output: [null, "K 0\nK 1\n", ""],
        pid: 0,
      };
      vi.mocked(spawnSync).mockImplementationOnce(() => crashedBatch);
      prepareCatalogModules(items, honoured);
      // The crashed batch (mocked), the third file alone, the files after it.
      expect(starts()).toBe(3);
      for (const item of items) expect(parse(item).errors).toEqual([]);
      expect(starts()).toBe(3);
    });

    it("refuses with the reason, and does not throw, where a child cannot be started", () => {
      vi.mocked(spawnSync).mockClear();
      const items = ["u0", "u1", "u2"].map((tag) => entry(tag, unsure(tag)));
      vi.mocked(spawnSync).mockImplementation(failure);
      try {
        prepareCatalogModules(items, honoured);
      } finally {
        vi.mocked(spawnSync).mockReset();
      }
      for (const item of items) {
        expect(parse(item).errors[0]?.message).toBe(
          "could not be parsed in a separate process (EAGAIN)",
        );
      }
    });

    it("gives a file its own time limit and goes on after one that outlasts it", () => {
      vi.mocked(spawnSync).mockClear();
      const slow = `export default { s: [${"1,".repeat(4_000_000)}] };\nconst \u00FC = 1;\n`;
      const items = [
        entry("t0", unsure("t0")),
        entry("t1", slow),
        entry("t2", unsure("t2")),
        entry("t3", unsure("t3")),
      ];
      prepareCatalogModules(items, honoured, (source) => (source.length > 1_000_000 ? 10 : 20_000));
      // The batch, which ends on the slow file, and the files after it in a new child.
      expect(starts()).toBe(2);
      const results = items.map((item) => parse(item).errors);
      expect(results[0]).toEqual([]);
      expect(results[1]).toEqual([
        { message: "timed out after 0.01 s parsing in a separate process", labels: [] },
      ]);
      expect(results[2]).toEqual([]);
      expect(results[3]).toEqual([]);
      expect(starts()).toBe(2);
    });

    it("starts one process for the catalogs of a project it checks", async () => {
      vi.mocked(spawnSync).mockClear();
      const files: Record<string, string> = { "package.json": "{}", "src/a.ts": "export {};\n" };
      for (let at = 0; at < 20; at++) {
        files[`src/locales/n${String(at)}/en.ts`] = unsure(`pe${String(at)}`);
        files[`src/locales/n${String(at)}/th.ts`] = unsure(`pt${String(at)}`);
      }
      await checkProject(createMemorySourceProvider(files), {
        defaultLocale: "en",
        locales: ["en", "th"],
        catalogs: "src/locales/{namespace}/{locale}.ts",
        include: ["src/**/*.ts"],
        workers: false,
      });
      expect(starts()).toBe(1);
    });
  },
);
