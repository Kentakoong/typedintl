import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide, type ReuseDeps, workflowJobIds } from "./ci-reuse.js";

const repo = "owner/repo";
const sha = "m".repeat(40);
const head = "h".repeat(40);
const base = "b".repeat(40);
const jobs = ["node-versions", "verify", "cross-platform"];
const passed = [
  { name: "reuse", conclusion: "skipped" },
  { name: "node-versions", conclusion: "success" },
  { name: "verify", conclusion: "success" },
  { name: "cross-platform (windows-latest)", conclusion: "success" },
  { name: "cross-platform (macos-latest)", conclusion: "success" },
];

interface Fixture {
  pulls?: unknown;
  headTree?: string;
  runs?: { id: number; event: string; conclusion: string }[];
  jobs?: Record<number, { name: string; conclusion: string | null }[]>;
  compare?: string;
  failOn?: string;
}

/** A fake GitHub API and git: a squash merge of #7 whose head has HEAD's tree, CI passed. */
function deps(fixture: Fixture = {}): ReuseDeps & { calls: string[] } {
  const calls: string[] = [];
  const pulls = fixture.pulls ?? [
    { number: 7, merged_at: "2026-12-20T10:59:30Z", merge_commit_sha: sha, head: { sha: head } },
  ];
  const runs = fixture.runs ?? [{ id: 1, event: "workflow_dispatch", conclusion: "success" }];
  const ran = fixture.jobs ?? { 1: passed };
  return {
    calls,
    api(path) {
      calls.push(path);
      if (fixture.failOn !== undefined && path.includes(fixture.failOn)) {
        throw new Error("gh: Not Found (HTTP 404)");
      }
      if (path === `repos/${repo}/commits/${sha}/pulls`) return pulls;
      if (path.startsWith(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}`)) {
        return { workflow_runs: runs };
      }
      const job = /actions\/runs\/(\d+)\/jobs/u.exec(path);
      if (job !== null) return { jobs: ran[Number(job[1])] ?? [] };
      if (path === `repos/${repo}/commits/${sha}`) return { parents: [{ sha: base }] };
      if (path === `repos/${repo}/compare/${base}...${head}`) {
        return { status: fixture.compare ?? "ahead" };
      }
      throw new Error(`unexpected ${path}`);
    },
    git(args) {
      calls.push(`git ${args.join(" ")}`);
      if (args[0] === "fetch") return "";
      if (args[1] === `${head}^{tree}`) return fixture.headTree ?? "tree-1";
      if (args[1] === "HEAD^{tree}") return "tree-1";
      throw new Error(`unexpected git ${args.join(" ")}`);
    },
  };
}

describe("ci reuse", () => {
  it("reuses a passed run on a head with the same tree", () => {
    const d = deps();
    expect(decide(d, { repo, sha, jobs })).toEqual({
      reuse: true,
      reason: `#7's head ${head} has this tree and CI run 1 (workflow_dispatch) passed`,
    });
    expect(d.calls).toContain(`git fetch --no-tags --depth=1 origin ${head}`);
  });

  it("reuses a pull_request run only when the head contains main before the merge", () => {
    const run = [{ id: 2, event: "pull_request", conclusion: "success" }];
    expect(decide(deps({ runs: run, jobs: { 2: passed } }), { repo, sha, jobs }).reuse).toBe(true);
    const behind = decide(deps({ runs: run, jobs: { 2: passed }, compare: "diverged" }), {
      repo,
      sha,
      jobs,
    });
    expect(behind).toEqual({
      reuse: false,
      reason: `no successful CI run on #7's head ${head}: run 2 tested the head merged into an older main`,
    });
  });

  it("runs the full CI when the tree differs", () => {
    const d = decide(deps({ headTree: "tree-2" }), { repo, sha, jobs });
    expect(d).toEqual({ reuse: false, reason: `#7's head ${head} has tree tree-2, not tree-1` });
  });

  it("runs the full CI when the run failed, or lacks or skipped a job", () => {
    expect(decide(deps({ runs: [] }), { repo, sha, jobs }).reuse).toBe(false);
    const failedRun = [{ id: 1, event: "workflow_dispatch", conclusion: "failure" }];
    expect(decide(deps({ runs: failedRun }), { repo, sha, jobs }).reuse).toBe(false);
    const failedJob = passed.map((job) =>
      job.name === "verify" ? { ...job, conclusion: "failure" } : job,
    );
    expect(decide(deps({ jobs: { 1: failedJob } }), { repo, sha, jobs }).reason).toContain(
      "run 1 has verify failure",
    );
    const skippedJob = passed.map((job) =>
      job.name === "verify" ? { ...job, conclusion: "skipped" } : job,
    );
    expect(decide(deps({ jobs: { 1: skippedJob } }), { repo, sha, jobs }).reuse).toBe(false);
    const missing = passed.filter((job) => !job.name.startsWith("cross-platform"));
    expect(decide(deps({ jobs: { 1: missing } }), { repo, sha, jobs }).reason).toContain(
      "has no cross-platform job",
    );
    // A push run on the head (a reused run, say) never counts.
    const push = [{ id: 1, event: "push", conclusion: "success" }];
    expect(decide(deps({ runs: push }), { repo, sha, jobs }).reuse).toBe(false);
  });

  it("runs the full CI with no merged pull request", () => {
    expect(decide(deps({ pulls: [] }), { repo, sha, jobs })).toEqual({
      reuse: false,
      reason: `no pull request was merged as ${sha}`,
    });
    const open = [{ number: 7, merged_at: null, merge_commit_sha: sha, head: { sha: head } }];
    expect(decide(deps({ pulls: open }), { repo, sha, jobs }).reuse).toBe(false);
  });

  it("runs the full CI on an API or git error", () => {
    expect(decide(deps({ failOn: "/pulls" }), { repo, sha, jobs })).toEqual({
      reuse: false,
      reason: "error: gh: Not Found (HTTP 404)",
    });
    expect(decide(deps({ failOn: "/jobs" }), { repo, sha, jobs }).reuse).toBe(false);
    const broken = deps();
    broken.git = () => {
      throw new Error("fatal: remote error");
    };
    expect(decide(broken, { repo, sha, jobs }).reason).toBe("error: fatal: remote error");
  });

  it("reads every job of ci.yml but reuse", () => {
    const ids = workflowJobIds(
      readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
    );
    expect(ids).toEqual([
      "node-versions",
      "verify",
      "scale",
      "minimum-node",
      "latest-node",
      "minimum-types",
      "cross-platform",
      "examples",
      "codegen",
    ]);
  });
});
