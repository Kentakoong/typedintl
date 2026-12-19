import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { OutsideImport } from "./outside.js";
import type { Project } from "./project.js";
import { SpecifierResolver } from "./resolve.js";
import type { Finding } from "./source-file.js";
import { createLocator, localeHome, type LocaleHome, type Locator } from "./specifiers.js";
import type { Workspace } from "./workspace.js";

export type { Finding } from "./source-file.js";

/** One file the migration changes. */
export interface FileChange {
  /** Absolute path. */
  readonly file: string;
  readonly kind: "modify" | "create" | "delete";
  readonly before: string;
  readonly after: string;
}

const LINE_RE = /([^\n]*)\n/gu;

/**
 * `after` with the line endings of `before`: when most of `before`'s lines end with `\r\n`, a
 * line ending with `\n` alone gets `\r\n`, unless `before` has that line with `\n` alone (a
 * template literal of a file with mixed endings keeps its own). Lines the edits copied keep theirs.
 *
 * @param before - The file as it was.
 * @param after - Its new content, the lines the edits wrote ending with `\n`.
 * @returns The new content.
 */
export function keepLineEndings(before: string, after: string): string {
  const crlf = before.split("\r\n").length - 1;
  const lf = before.split("\n").length - 1 - crlf;
  if (crlf <= lf) return after;
  const lone = new Map<string, number>();
  for (const [, line = ""] of before.matchAll(LINE_RE)) {
    if (!line.endsWith("\r")) lone.set(line, (lone.get(line) ?? 0) + 1);
  }
  return after.replaceAll(LINE_RE, (whole: string, line: string) => {
    if (line.endsWith("\r")) return whole;
    const left = lone.get(line) ?? 0;
    if (left === 0) return `${line}\r\n`;
    lone.set(line, left - 1);
    return whole;
  });
}

/** The plan of a run: every file's new content (`null`: deleted), nothing written yet. */
export class Plan {
  readonly before = new Map<string, string>();
  readonly after = new Map<string, string | null>();

  /** A file's content as planned so far (read from disk the first time). */
  async read(file: string): Promise<string> {
    const known = this.after.get(file);
    if (typeof known === "string") return known;
    let code = this.before.get(file);
    if (code === undefined) {
      code = await readFile(file, "utf8");
      this.before.set(file, code);
    }
    return code;
  }

  /**
   * Plan a file's content (`null`: delete it). Edits write `\n`: the lines they write take the
   * file's own line ending (that of `like`, for a file made from another one).
   */
  set(file: string, content: string | null, like: string = file): void {
    const before = this.before.get(like);
    this.after.set(
      file,
      content === null || before === undefined ? content : keepLineEndings(before, content),
    );
  }

  /** Whether the plan creates (`true`) or deletes (`false`) a file; `undefined`: neither. */
  has(file: string): boolean | undefined {
    const after = this.after.get(file);
    if (after === undefined) return undefined;
    return after !== null;
  }

  /** The content a file ends with (`undefined`: deleted, or never read). */
  final(file: string): string | undefined {
    const after = this.after.get(file);
    if (after === null) return undefined;
    return after ?? this.before.get(file);
  }

  /** The changes the plan makes, by path. */
  changes(): FileChange[] {
    const changes: FileChange[] = [];
    for (const [file, after] of this.after) {
      const before = this.before.get(file);
      if (after === null) {
        if (before !== undefined) changes.push({ file, kind: "delete", before, after: "" });
      } else if (before === undefined) changes.push({ file, kind: "create", before: "", after });
      else if (before !== after) changes.push({ file, kind: "modify", before, after });
    }
    return changes.toSorted((left, right) =>
      left.file < right.file ? -1 : Number(left.file > right.file),
    );
  }
}

/**
 * Run `step` over `items` one after another: each step reads what the previous ones planned.
 *
 * @param items - The items.
 * @param step - The step.
 */
export async function inOrder<Item>(
  items: Iterable<Item>,
  step: (item: Item) => Promise<void>,
): Promise<void> {
  for (const item of items) {
    // oxlint-disable-next-line no-await-in-loop -- each step reads what the previous ones planned
    await step(item);
  }
}

/**
 * Write a plan's changes.
 *
 * @param changes - The changes.
 */
export async function apply(changes: readonly FileChange[]): Promise<void> {
  await inOrder(changes, async (change) => {
    if (change.kind === "delete") {
      await rm(change.file, { force: true });
      return;
    }
    await mkdir(path.dirname(change.file), { recursive: true });
    await writeFile(change.file, change.after);
  });
}

/** What the steps of a run share. */
export interface RunState {
  readonly plan: Plan;
  readonly findings: Finding[];
  /** Language file → the named export that became its default export. */
  readonly exportNames: Map<string, string>;
  /** JSON catalog → the `.ts` module it became. */
  readonly movedJson: Map<string, string>;
  /** Packages whose namespaces another package imports (they export `./locales/*`). */
  readonly exported: Set<Project>;
  /** Where each project's namespaces are imported from. */
  readonly homes: ReadonlyMap<Project, LocaleHome>;
  readonly resolver: SpecifierResolver;
  /** The imports of the workspace's files the run does not rewrite. */
  outside: readonly OutsideImport[];
  /**
   * Files whose uses of namespaces' words a step reported already, and `<file>\0<main-language
   * file>` for those of one namespace.
   */
  readonly listed: Set<string>;
  /** Every name the projects' code calls a translation hook by. */
  readonly hooks: Set<string>;
  /** How a file imports a namespace. */
  readonly locate: Locator;
}

/** A fresh state for a run over a workspace. */
export function createState({ root, packages, projects }: Workspace): RunState {
  const resolver = new SpecifierResolver(root, packages);
  const findings: Finding[] = [];
  const exported = new Set<Project>();
  const homes = new Map(projects.map((project) => [project, localeHome(project, resolver)]));
  const plan = new Plan();
  resolver.planned = (file) => plan.has(file);
  return {
    plan,
    findings,
    exportNames: new Map(),
    movedJson: new Map(),
    exported,
    homes,
    resolver,
    outside: [],
    listed: new Set(),
    hooks: new Set(),
    locate: createLocator({ homes, resolver, findings, exported }),
  };
}
