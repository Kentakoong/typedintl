import type { SignUpValues } from "./components/signup-form";

/**
 * A stand-in for `fetch("/api/signup")` that answers like a real backend: RFC 9457
 * `application/problem+json` bodies. Replace it with your own client.
 */
export async function signUp(
  values: SignUpValues,
): Promise<{ ok: true } | { ok: false; body: unknown }> {
  await Promise.resolve();
  if (values.password === "server-error") {
    return {
      ok: false,
      body: { type: "about:blank", status: 500, title: "Internal Server Error" },
    };
  }
  if (values.email === "taken@example.com") {
    return {
      ok: false,
      body: {
        type: "https://example.com/problems/validation",
        status: 422,
        code: "validation.failed",
        title: "Validation failed",
        "invalid-params": [{ name: "email", code: "email_taken" }],
      },
    };
  }
  return { ok: true };
}
