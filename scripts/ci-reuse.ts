// `node scripts/ci-reuse.ts`: the `reuse` job of `.github/workflows/ci.yml`, on a push to main.
//
// Decides whether the push may reuse the CI run of the pull request it merged, instead of running
// every job again on the same code. It prints `reuse=true` to $GITHUB_OUTPUT only when all hold:
//
// - a pull request was merged as this commit (squash, merge or rebase: its merge commit is HEAD);
// - the pull request's head commit has the same tree as HEAD;
// - a CI run on that head commit (pull_request, or workflow_dispatch as the version pull request
//   is tested) succeeded, with every job of ci.yml present and successful in its latest attempt;
// - for a pull_request run, which tests the head merged into main as main was then: main before
//   this push is an ancestor of the head, so that merge was the head's own tree.
//
// Anything else, an API miss or an error included, prints `reuse=false`: the full CI runs.
//
// Uses only Node built-ins so it runs before `pnpm install` (Node strips the types).
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface Decision {
  reuse: boolean;
  reason: string;
}

export interface ReuseDeps {
  /** GET a GitHub REST path (`gh api <path>`), parsed. Throws on an HTTP error. */
  api: (path: string) => unknown;
  /** Runs git, returns trimmed stdout. Throws on failure. */
  git: (args: readonly string[]) => string;
}

export interface ReuseInput {
  repo: string;
  sha: string;
  /** The job ids of ci.yml other than `reuse` (workflowJobIds). */
  jobs: readonly string[];
}

interface Job {
  name: string;
  conclusion: string | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** `value[key]`, when value is an object. */
const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;
const items = (value: unknown): unknown[] =>
  Array.isArray(value) ? [...(value as unknown[])] : [];

const full = (reason: string): Decision => ({ reuse: false, reason });

/** The top-level job ids of a workflow file, except `reuse` itself. */
export function workflowJobIds(yaml: string): string[] {
  const body = yaml.split(/^jobs:\s*$/mu)[1] ?? "";
  return [...body.matchAll(/^ {2}([\w-]+):\s*$/gmu)]
    .map((match) => match[1] ?? "")
    .filter((id) => id !== "" && id !== "reuse");
}

/** A job named `id`, or `id (...)` for a matrix job. */
const jobOf = (id: string, name: string): boolean => name === id || name.startsWith(`${id} (`);

/** Why a run's jobs do not cover ci.yml, or undefined when every job is there and passed. */
function missingOrFailed(jobs: readonly Job[], expected: readonly string[]): string | undefined {
  const missing = expected.filter((id) => !jobs.some((job) => jobOf(id, job.name)));
  if (missing.length > 0) return `has no ${missing.join(", ")} job`;
  const failed = jobs.filter((job) => job.name !== "reuse" && job.conclusion !== "success");
  if (failed.length > 0) {
    return `has ${failed.map((job) => `${job.name} ${job.conclusion ?? "unfinished"}`).join(", ")}`;
  }
  return undefined;
}

/** Whether main before this push is an ancestor of the head (or is the head). */
function headContainsMain(deps: ReuseDeps, repo: string, sha: string, head: string): boolean {
  const base = text(
    field(items(field(deps.api(`repos/${repo}/commits/${sha}`), "parents"))[0], "sha"),
  );
  if (base === undefined) return false;
  const status = text(field(deps.api(`repos/${repo}/compare/${base}...${head}`), "status"));
  return status === "ahead" || status === "identical";
}

/** Why a CI run on the head cannot stand in for this push, or undefined when it can. */
function runProblem(
  deps: ReuseDeps,
  { repo, sha, jobs }: ReuseInput,
  head: string,
  run: unknown,
): string | undefined {
  const id = field(run, "id");
  const event = text(field(run, "event"));
  if (typeof id !== "number" || text(field(run, "conclusion")) !== "success") return "not passed";
  if (event !== "pull_request" && event !== "workflow_dispatch") return `${event ?? "no"} event`;
  const ran = items(
    field(deps.api(`repos/${repo}/actions/runs/${id}/jobs?filter=latest&per_page=100`), "jobs"),
  ).map((job) => ({
    name: text(field(job, "name")) ?? "",
    conclusion: text(field(job, "conclusion")),
  }));
  const problem = missingOrFailed(ran, jobs);
  if (problem !== undefined) return problem;
  if (event === "pull_request" && !headContainsMain(deps, repo, sha, head)) {
    return "tested the head merged into an older main";
  }
  return undefined;
}

function decideOrThrow(deps: ReuseDeps, input: ReuseInput): Decision {
  const { repo, sha, jobs } = input;
  if (jobs.length === 0) return full("found no jobs in ci.yml");
  const pull = items(deps.api(`repos/${repo}/commits/${sha}/pulls`)).find(
    (candidate) =>
      text(field(candidate, "merged_at")) !== undefined &&
      text(field(candidate, "merge_commit_sha")) === sha,
  );
  const head = text(field(field(pull, "head"), "sha"));
  if (head === undefined) return full(`no pull request was merged as ${sha}`);
  const number = `#${String(field(pull, "number"))}`;

  deps.git(["fetch", "--no-tags", "--depth=1", "origin", head]);
  const headTree = deps.git(["rev-parse", `${head}^{tree}`]);
  const tree = deps.git(["rev-parse", "HEAD^{tree}"]);
  if (headTree !== tree) return full(`${number}'s head ${head} has tree ${headTree}, not ${tree}`);

  const runs = items(
    field(
      deps.api(
        `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}&status=success&per_page=20`,
      ),
      "workflow_runs",
    ),
  );
  const reasons: string[] = [];
  for (const run of runs) {
    const problem = runProblem(deps, input, head, run);
    if (problem === undefined) {
      return {
        reuse: true,
        reason: `${number}'s head ${head} has this tree and CI run ${String(field(run, "id"))} (${String(field(run, "event"))}) passed`,
      };
    }
    reasons.push(`run ${String(field(run, "id"))} ${problem}`);
  }
  const why = reasons.length > 0 ? `: ${reasons.join("; ")}` : "";
  return full(`no successful CI run on ${number}'s head ${head}${why}`);
}

/** Never throws: an error is a reason to run the full CI. */
export function decide(deps: ReuseDeps, input: ReuseInput): Decision {
  try {
    return decideOrThrow(deps, input);
  } catch (error) {
    return full(`error: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const env = (name: string): string => process.env[name] ?? "";

function main(): void {
  const decision = decide(
    {
      api: (path): unknown => {
        const data: unknown = JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8" }));
        return data;
      },
      git: (args) => execFileSync("git", args, { encoding: "utf8" }).trim(),
    },
    {
      repo: env("GITHUB_REPOSITORY"),
      sha: env("GITHUB_SHA"),
      jobs: workflowJobIds(readFileSync(".github/workflows/ci.yml", "utf8")),
    },
  );
  const line = decision.reuse
    ? `Reusing the pull request's CI: ${decision.reason}.`
    : `Running the full CI: ${decision.reason}.`;
  console.log(line);
  if (env("GITHUB_OUTPUT") !== "")
    appendFileSync(env("GITHUB_OUTPUT"), `reuse=${decision.reuse}\n`);
  if (env("GITHUB_STEP_SUMMARY") !== "") appendFileSync(env("GITHUB_STEP_SUMMARY"), `${line}\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  try {
    main();
  } catch (error) {
    // Unreadable ci.yml or an unwritable output: no reuse=true, so the full CI runs.
    console.log(`Running the full CI: error: ${String(error)}.`);
  }
}
