import { describe, expect, it, vi } from "vitest";
import {
  bindErrors,
  contractHeader,
  createContractCheck,
  createErrorClient,
  defineErrors,
  type ContractSkewIssue,
  type ErrorClientIssue,
} from "../../src/errors/index.js";

const apiErrors = defineErrors({
  name: "acme-api",
  version: "1.2.0",
  domains: ["cart"],
  codes: { "cart.limit": { status: 409 } },
} as const);
const intl = { getLocale: () => "en", has: () => false, t: (key: string) => key };
const SKEW = { kind: "contract-skew", server: "acme-api@2.0.0", client: "acme-api@1.2.0" };

const response = (contract?: string): Response =>
  Response.json(
    { code: "cart.limit", status: 409 },
    { status: 409, headers: contract === undefined ? {} : { "Typedintl-Contract": contract } },
  );

function issueList() {
  const issues: ErrorClientIssue[] = [];
  const onIssue = (issue: ErrorClientIssue): void => {
    issues.push(issue);
  };
  return { issues, onIssue };
}

describe("createContractCheck", () => {
  it("reports each differing contract once", () => {
    const { issues, onIssue } = issueList();
    const check = createContractCheck({ registry: apiErrors }, onIssue);
    for (const server of ["2.0.0", "2.0.0", "1.2.0", "3.0.0", "2.0.0"]) check(`acme-api@${server}`);
    expect(issues).toEqual([SKEW, { ...SKEW, server: "acme-api@3.0.0" }]);
  });

  it("is silent for the same contract, and a missing or empty header", () => {
    const { issues, onIssue } = issueList();
    const check = createContractCheck({ registry: apiErrors }, onIssue);
    // `Headers#get` answers null, an axios or Node header object undefined.
    for (const header of [contractHeader(apiErrors), null, undefined, ""]) check(header);
    expect(issues).toEqual([]);
  });

  it("never throws: a throwing onIssue is ignored and not called again, none is fine", () => {
    const onIssue = vi.fn<(issue: ContractSkewIssue) => void>(() => {
      throw new Error("logger down");
    });
    const check = createContractCheck({ registry: apiErrors }, onIssue);
    check("acme-api@2.0.0");
    check("acme-api@2.0.0");
    expect(onIssue).toHaveBeenCalledTimes(1);
    const silent = createContractCheck({ registry: apiErrors }, undefined);
    expect(() => {
      silent("acme-api@2.0.0");
    }).not.toThrow();
  });

  it("reads a client, and compares nothing until a loader's registry has loaded", async () => {
    const { issues, onIssue } = issueList();
    const errors = createErrorClient(() => Promise.resolve(apiErrors), { intl });
    const check = createContractCheck(errors, onIssue);
    check("acme-api@2.0.0");
    expect(issues).toEqual([]);
    // The check itself never starts the load.
    await Promise.resolve();
    expect(errors.ready).toBe(false);
    await errors.preload();
    check("acme-api@2.0.0");
    expect(issues).toEqual([SKEW]);
  });

  it("reads a binding", () => {
    const { issues, onIssue } = issueList();
    createContractCheck(bindErrors(apiErrors), onIssue)("acme-api@2.0.0");
    expect(issues).toEqual([SKEW]);
  });
});

describe("parse(response) runs the same check", () => {
  it("reports each differing contract once, and nothing without the header", async () => {
    const { issues, onIssue } = issueList();
    const errors = createErrorClient(apiErrors, { intl, onIssue });
    await errors.parse(response());
    await errors.parse(response("acme-api@1.2.0"));
    expect(issues).toEqual([]);
    await errors.parse(response("acme-api@2.0.0"));
    await errors.parse(response("acme-api@2.0.0"));
    await expect(errors.throwIfProblem(response("acme-api@2.0.0"))).rejects.toMatchObject({
      problem: { code: "cart.limit" },
    });
    expect(issues).toEqual([SKEW]);
  });

  it.each([
    ["value", apiErrors],
    ["loader", () => Promise.resolve(apiErrors)],
  ])("once for every client of a binding (registry given as a %s)", async (_kind, registry) => {
    const { issues, onIssue } = issueList();
    const binding = bindErrors(registry, { onIssue });
    await binding.create(intl).parse(response("acme-api@2.0.0"));
    await binding.create(intl).parse(response("acme-api@2.0.0"));
    expect(issues).toEqual([SKEW]);
  });

  it("separate clients report to their own onIssue", async () => {
    const [first, second] = [issueList(), issueList()];
    const parse = (onIssue: typeof first.onIssue) =>
      createErrorClient(apiErrors, { intl, onIssue }).parse(response("acme-api@2.0.0"));
    await Promise.all([parse(first.onIssue), parse(second.onIssue)]);
    expect([first.issues, second.issues]).toEqual([[SKEW], [SKEW]]);
  });
});
