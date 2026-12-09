import { apiErrors } from "@typedintl-examples/api-contract";
import { createProblems } from "@typedintl/core/errors";
import type { SignUpValues } from "./components/signup-form";

const problems = createProblems(apiErrors);

/**
 * A stand-in for `fetch("/api/signup")`: it answers like the real backend in
 * `examples/node-hono`, with RFC 9457 `application/problem+json` built from the same contract,
 * so a wrong code or param is a compile error. Replace it with your own `fetch`.
 */
export function signUp(values: SignUpValues): Promise<Response> {
  try {
    if (values.password === "server-error") throw new Error("the database is down");
    if (values.email === "taken@example.com") {
      throw problems.validation([
        problems.field("email", "auth.email_taken", { email: values.email }),
      ]);
    }
    return Promise.resolve(Response.json({ ok: true }, { status: 201 }));
  } catch (error) {
    return Promise.resolve(problems.toResponse(error)); // anything else becomes a 500
  }
}
