import { createContractCheck, type ContractSkewIssue } from "@typedintl/core/errors";
import { codeFromLegacyNumber, errorFacts, isKnownCode } from "@typedintl/core/errors/registry";
import { apiErrors } from "../../../i18n/api-errors";

/** What a route handler reads from the registry without an error client. */
export function GET(request: Request): Response {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  const skew: ContractSkewIssue[] = [];
  const checkContract = createContractCheck({ registry: apiErrors }, (issue) => skew.push(issue));
  checkContract(request.headers.get("Typedintl-Contract"));
  return Response.json({
    known: isKnownCode(apiErrors, code),
    facts: errorFacts(apiErrors, code) ?? null,
    legacy: codeFromLegacyNumber(apiErrors, 3101) ?? null,
    vendorLegacy:
      Object.keys(apiErrors.codes).find(
        (name) => errorFacts(apiErrors, name)?.extensions["x-acme"]?.legacyCode === 3002,
      ) ?? null,
    skew,
  });
}
