import { execFile } from "node:child_process";
import path from "node:path";

const MAX_LIST_BYTES = 256 * 1024 * 1024;

/**
 * Whether git ignores a file below `root`: build output and generated files an app keeps out of its
 * repository (`.tanstack/`, `*.gen.ts`), which a codemod neither edits nor reports. A file git tracks
 * is not ignored, whatever a pattern says. Nothing is ignored where git cannot tell: outside a
 * repository, without git, or when the repository ignores `root` itself.
 *
 * @param root - A project's directory (absolute).
 * @returns The test, for absolute paths.
 */
export async function gitIgnored(root: string): Promise<(file: string) => boolean> {
  const output = await new Promise<string>((resolve) => {
    execFile(
      "git",
      ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
      { cwd: root, maxBuffer: MAX_LIST_BYTES, windowsHide: true },
      (error, stdout) => {
        resolve(error === null ? stdout : "");
      },
    );
  });
  // Relative to `root`; a folder ignored whole ends with a slash.
  const entries = new Set(output.split("\0").filter((entry) => entry.length > 0));
  if (entries.size === 0 || entries.has("./")) return () => false;
  return (file) => {
    const relative = path.relative(root, file).replaceAll("\\", "/");
    if (relative.startsWith("../")) return false;
    if (entries.has(relative)) return true;
    for (let at = relative.indexOf("/"); at !== -1; at = relative.indexOf("/", at + 1)) {
      if (entries.has(relative.slice(0, at + 1))) return true;
    }
    return false;
  };
}
