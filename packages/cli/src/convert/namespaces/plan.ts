import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Project } from "./project.js";
import type { Finding } from "./source-file.js";

/** One file the migration changes. */
export interface FileChange {
  /** Absolute path. */
  readonly file: string;
  readonly kind: "modify" | "create" | "delete";
  readonly before: string;
  readonly after: string;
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

  set(file: string, content: string | null): void {
    // Edits insert `\n` lines: a file checked out with `\r\n` (Windows) keeps one line ending.
    const crlf = this.before.get(file)?.includes("\r\n") === true;
    this.after.set(
      file,
      crlf && content !== null ? content.replaceAll(/\r?\n/gu, "\r\n") : content,
    );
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
  /** Default-locale catalog file → the named export that became its default export. */
  readonly exportNames: Map<string, string>;
  /** Default-locale JSON catalog → the `.ts` module it became. */
  readonly movedJson: Map<string, string>;
  /** `{ pattern }` entries each project's config needs. */
  readonly patterns: Map<Project, string[]>;
}

/** A fresh state. */
export const createState = (): RunState => ({
  plan: new Plan(),
  findings: [],
  exportNames: new Map(),
  movedJson: new Map(),
  patterns: new Map(),
});
