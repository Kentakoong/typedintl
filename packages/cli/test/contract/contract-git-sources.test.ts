import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadRegistrySource, parseGitSource } from "../../src/contract/source.js";
import { checkContract, pullContract } from "../../src/contract/vendor.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";

const REGISTRY = {
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth"],
  codes: { "auth.email_taken": { status: 409, title: "Email taken" } },
};
const text = (registry: object): string => `${JSON.stringify(registry, null, 2)}\n`;
const FIRST = text(REGISTRY);
const SECOND = text({
  ...REGISTRY,
  version: "1.1.0",
  codes: { ...REGISTRY.codes, "auth.locked": { status: 423 } },
});
const FILE = "contracts/errors.json";
/** A code list without contractVersion, committed next to {@link FILE}. */
const CODE_LIST_FILE = "contracts/codes.json";
const CODE_LIST = text({
  version: 3,
  name: "errors",
  domains: [{ id: "team" }],
  codes: [{ code: "team.denied", status: 403, title: "Denied" }],
});
/** The https URL the test git config rewrites to a local bare repository. */
const REMOTE = "https://git.example.test/acme/api.git";

const dirs: string[] = [];
async function temp(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "typedintl-git-source-"));
  dirs.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

let upstream = "";
let first = "";
let second = "";

beforeAll(async () => {
  upstream = await temp();
  git(upstream, "init", "--quiet", "-b", "main");
  await mkdir(path.join(upstream, "contracts"));
  await writeFile(path.join(upstream, FILE), FIRST);
  await writeFile(path.join(upstream, CODE_LIST_FILE), CODE_LIST);
  git(upstream, "add", ".");
  git(upstream, "commit", "--quiet", "-m", "first");
  first = git(upstream, "rev-parse", "HEAD");
  await writeFile(path.join(upstream, FILE), SECOND);
  git(upstream, "commit", "--quiet", "-am", "second");
  second = git(upstream, "rev-parse", "HEAD");
  // The working tree differs from every commit: a local source reads committed blobs only.
  await writeFile(path.join(upstream, FILE), "not json");

  const bare = path.join(await temp(), "api.git");
  git(upstream, "clone", "--quiet", "--bare", upstream, bare);
  git(bare, "config", "uploadpack.allowFilter", "true");
  git(bare, "config", "uploadpack.allowAnySHA1InWant", "true");
  // https://git.example.test/acme/api.git -> the bare repository, over file:// (tests only).
  const config = path.join(await temp(), "gitconfig");
  await writeFile(
    config,
    `[url "${pathToFileURL(bare).href}"]\n\tinsteadOf = ${REMOTE}\n[protocol "file"]\n\tallow = always\n`,
  );
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  // The local checkout's origin is the https remote (as written over ssh, as most clones are).
  git(upstream, "remote", "add", "origin", "git@git.example.test:acme/api.git");
}, 30_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function project() {
  const dir = await temp();
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ workspaces: [] }));
  return {
    dir,
    sources: createDiskSourceProvider(dir),
    // A checkout outside the workspace root needs --allow-outside-root.
    trusted: createDiskSourceProvider(dir, { allowOutsideRoot: true }),
  };
}

async function lockOf(dir: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(
    await readFile(path.join(dir, "errors.registry.lock.json"), "utf8"),
  );
  if (typeof parsed !== "object" || parsed === null) throw new TypeError("not a lock");
  return { ...parsed };
}
const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

describe("git sources pinned to a commit", { timeout: 30_000 }, () => {
  it("parses a commit SHA as the ref", () => {
    expect(parseGitSource(`git+${REMOTE}#${first}:${FILE}`)).toEqual({
      repo: REMOTE,
      ref: first,
      file: FILE,
    });
  });

  it("fetches the file at a commit SHA and records the commit in the lock", async () => {
    const { dir, sources } = await project();
    const result = await pullContract(sources, { from: `git+${REMOTE}#${first}:${FILE}` });
    expect(result.issues).toEqual([]);
    expect(await readFile(path.join(dir, "errors.registry.json"), "utf8")).toBe(FIRST);
    expect(await lockOf(dir)).toMatchObject({
      source: `git+${REMOTE}#${first}:${FILE}`,
      commit: first,
      sourceSha256: sha256(FIRST),
      fileSha256: sha256(FIRST),
    });
  });

  it("records the commit a branch resolved to, and --frozen refuses a moved commit", async () => {
    const { dir, sources } = await project();
    const from = `git+${REMOTE}#main:${FILE}`;
    const loaded = await loadRegistrySource(sources, from);
    expect(loaded.commit).toBe(second);
    await pullContract(sources, { from });
    expect(await lockOf(dir)).toMatchObject({ source: from, commit: second });
    expect((await pullContract(sources, { frozen: true })).issues).toEqual([]);

    // The lock pinned another commit of the branch: --frozen refuses, even for the same file.
    const lock = await lockOf(dir);
    await writeFile(
      path.join(dir, "errors.registry.lock.json"),
      JSON.stringify({ ...lock, commit: first }),
    );
    const refused = await pullContract(sources, { frozen: true });
    expect(refused.issues.map((issue) => issue.path)).toEqual(["commit"]);
    expect(refused.issues[0]?.message).toContain(`resolved to commit ${second}, but`);
  });

  it("reports a commit the repository does not have", async () => {
    const { sources } = await project();
    const missing = "0".repeat(40);
    await expect(
      pullContract(sources, { from: `git+${REMOTE}#${missing}:${FILE}` }),
    ).rejects.toThrow(/Cannot read .*: /u);
  });
});

describe("a code list pulled at --contract-version from git", { timeout: 30_000 }, () => {
  it("stays in sync in check --against, from the remote and from a checkout", async () => {
    const { dir, trusted: sources } = await project();
    const relative = path.relative(dir, upstream).replaceAll("\\", "/");
    for (const from of [
      `git+${REMOTE}#main:${CODE_LIST_FILE}`,
      `${relative}#main:${CODE_LIST_FILE}`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- One source after the other.
      const pulled = await pullContract(sources, { from, contractVersion: "2.3.0" });
      expect(pulled.lock?.version).toBe("2.3.0");
      // oxlint-disable-next-line no-await-in-loop -- One source after the other.
      expect((await checkContract(sources, { against: from })).findings).toEqual([]);
      // oxlint-disable-next-line no-await-in-loop -- One source after the other.
      expect((await checkContract(sources)).findings).toEqual([]);
    }
  });
});

describe("a local checkout as a source", { timeout: 30_000 }, () => {
  it("reads the committed blob at a ref, records the remote at the resolved commit, not the path", async () => {
    const { dir, trusted: sources } = await project();
    const relative = path.relative(dir, upstream).replaceAll("\\", "/");
    const result = await pullContract(sources, { from: `${relative}#${first}:${FILE}` });
    expect(result.issues).toEqual([]);
    // The committed blob, never the working tree (which is not even JSON here).
    expect(await readFile(path.join(dir, "errors.registry.json"), "utf8")).toBe(FIRST);
    expect(await lockOf(dir)).toMatchObject({
      source: `git+${REMOTE}#${first}:${FILE}`,
      commit: first,
    });

    // A branch is recorded at the commit it resolved to: a local branch (or a local main ahead
    // of origin) is not on the remote under that name.
    await pullContract(sources, { from: `${relative}#main:${FILE}` });
    expect(await lockOf(dir)).toMatchObject({
      source: `git+${REMOTE}#${second}:${FILE}`,
      commit: second,
    });
    // A re-pull reads the lock's source (the remote) and gets the same commit.
    expect((await pullContract(sources, { frozen: true })).issues).toEqual([]);
    expect((await checkContract(sources)).findings).toEqual([]);
  });

  it("keeps the path when the checkout has no https-reachable origin", async () => {
    const { dir, trusted: sources } = await project();
    const repo = await temp();
    git(repo, "init", "--quiet", "-b", "main");
    await writeFile(path.join(repo, "errors.json"), FIRST);
    git(repo, "add", ".");
    git(repo, "commit", "--quiet", "-m", "only");
    const relative = path.relative(dir, repo).replaceAll("\\", "/");
    await pullContract(sources, { from: `${relative}#main:errors.json` });
    expect(await lockOf(dir)).toMatchObject({
      source: `${relative}#main:errors.json`,
      commit: git(repo, "rev-parse", "HEAD"),
    });
  });

  it("keeps the port of an https origin in the recorded remote, and drops an ssh one", async () => {
    for (const [origin, remote] of [
      ["https://git.example.test:8443/acme/api.git", "https://git.example.test:8443/acme/api.git"],
      ["ssh://git@git.example.test:2222/acme/api.git", "https://git.example.test/acme/api.git"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- One checkout at a time.
      const { dir, trusted: sources } = await project();
      // oxlint-disable-next-line no-await-in-loop -- One checkout at a time.
      const repo = await temp();
      git(repo, "init", "--quiet", "-b", "main");
      // oxlint-disable-next-line no-await-in-loop -- One checkout at a time.
      await writeFile(path.join(repo, "errors.json"), FIRST);
      git(repo, "add", ".");
      git(repo, "commit", "--quiet", "-m", "only");
      git(repo, "remote", "add", "origin", origin);
      const relative = path.relative(dir, repo).replaceAll("\\", "/");
      // oxlint-disable-next-line no-await-in-loop -- One checkout at a time.
      await pullContract(sources, { from: `${relative}#main:errors.json` });
      // oxlint-disable-next-line no-await-in-loop -- One checkout at a time.
      expect(await lockOf(dir)).toMatchObject({
        source: `git+${remote}#${git(repo, "rev-parse", "HEAD")}:errors.json`,
      });
    }
  });

  it("refuses a missing file and a symlink", async () => {
    const { dir, trusted: sources } = await project();
    const relative = path.relative(dir, upstream).replaceAll("\\", "/");
    await expect(pullContract(sources, { from: `${relative}#main:nope.json` })).rejects.toThrow(
      /nope\.json is not in commit/u,
    );
    const linked = await temp();
    git(linked, "init", "--quiet", "-b", "main");
    // A symlink entry (mode 120000) written straight into the index: no symlink on disk, so it
    // works on Windows too.
    const target = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: linked,
      input: "/etc/hosts",
      encoding: "utf8",
    }).trim();
    git(linked, "update-index", "--add", "--cacheinfo", `120000,${target},errors.json`);
    git(linked, "commit", "--quiet", "-m", "link");
    await expect(
      pullContract(sources, { from: `${path.relative(dir, linked)}#main:errors.json` }),
    ).rejects.toThrow(/is a symlink/u);
  });

  it("refuses a checkout outside the workspace root without --allow-outside-root, from the lock too", async () => {
    const { dir, sources, trusted } = await project();
    const relative = path.relative(dir, upstream).replaceAll("\\", "/");
    const outside = pullContract(sources, { from: `${relative}#main:${FILE}` });
    await expect(outside).rejects.toThrow(
      /^Checkout ".*" is outside the workspace root .*\. The CLI reads a local checkout source only from inside the workspace: pass --allow-outside-root if you trust it\.$/su,
    );
    await expect(outside).rejects.not.toThrow(/registry modules|Move the file/u);
    const repo = await temp();
    git(repo, "init", "--quiet", "-b", "main");
    await writeFile(path.join(repo, "errors.json"), FIRST);
    git(repo, "add", ".");
    git(repo, "commit", "--quiet", "-m", "only");
    const local = `${path.relative(dir, repo).replaceAll("\\", "/")}#main:errors.json`;
    expect((await pullContract(trusted, { from: local })).issues).toEqual([]);
    // The lock names the checkout by its path: a re-pull from the lock is refused the same way.
    await expect(pullContract(sources, {})).rejects.toThrow(/outside the workspace root/u);
  });

  it("reads a path with # as a file unless the part before it is a git checkout", async () => {
    const { dir, sources } = await project();
    await mkdir(path.join(dir, "plain"));
    await mkdir(path.join(dir, "contracts#v2"));
    await writeFile(path.join(dir, "contracts#v2", "errors.json"), FIRST);
    expect((await pullContract(sources, { from: "contracts#v2/errors.json" })).lock?.source).toBe(
      "contracts#v2/errors.json",
    );
    await expect(pullContract(sources, { from: "plain#main:errors.json" })).rejects.toThrow(
      /plain#main:errors\.json/u,
    );
  });

  it("ignores GIT_DIR and the other repository variables of the environment", async () => {
    const { dir, trusted } = await project();
    const elsewhere = await temp();
    git(elsewhere, "init", "--quiet", "-b", "main");
    vi.stubEnv("GIT_DIR", path.join(elsewhere, ".git"));
    vi.stubEnv("GIT_WORK_TREE", elsewhere);
    vi.stubEnv("GIT_INDEX_FILE", path.join(elsewhere, "index"));
    try {
      const relative = path.relative(dir, upstream).replaceAll("\\", "/");
      const result = await pullContract(trusted, { from: `${relative}#${first}:${FILE}` });
      expect(result.lock?.commit).toBe(first);
    } finally {
      vi.stubEnv("GIT_DIR", undefined);
      vi.stubEnv("GIT_WORK_TREE", undefined);
      vi.stubEnv("GIT_INDEX_FILE", undefined);
    }
  });
});
