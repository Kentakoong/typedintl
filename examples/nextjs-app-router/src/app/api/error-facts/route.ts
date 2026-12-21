import { codeFromLegacyNumber, errorFacts, isKnownCode } from "@typedintl/core/errors/registry";
import { apiErrors } from "../../../i18n/api-errors";

/** What a route handler reads from the registry without an error client. */
export function GET(request: Request): Response {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  return Response.json({
    known: isKnownCode(apiErrors, code),
    facts: errorFacts(apiErrors, code) ?? null,
    legacy: codeFromLegacyNumber(apiErrors, 3101) ?? null,
  });
}
