import { apiErrors } from "@typedintl-examples/api-contract";
import type { Problem } from "@typedintl/core/errors";
import {
  applyRHFApiErrors,
  createZodV4ErrorMap,
  formatFieldError,
  typedResolver,
} from "@typedintl/core/forms";
import { useState } from "react";
import { useForm } from "react-hook-form";
import * as z from "zod";
import signup from "#locales/signup";
import { signUp } from "../api";
import { useErrorClient, useTranslations } from "../i18n";
import type { AppErrors } from "../i18n/app-errors";

// Zod issues become registry codes (`validation.min_length { min: 8 }`), encoded in the message
// and translated when rendered, so a locale switch re-translates errors already on screen.
z.config({ customError: createZodV4ErrorMap({ registry: apiErrors }) });

const schema = z.object({ email: z.email(), password: z.string().min(8) });
export type SignUpValues = z.infer<typeof schema>;

export function SignUpForm() {
  const t = useTranslations(signup);
  const errors = useErrorClient(); // follows the active locale
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState<Problem<AppErrors> | null>(null);
  const form = useForm({ resolver: typedResolver(schema) });
  const { errors: formErrors } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    const response = await signUp(values);
    setFailed(null);
    if (response.ok) {
      setDone(values.email);
      return;
    }
    // Decode the problem, then hand codes and params to the form: they stay untranslated.
    const problem = await errors.parse(response);
    setFailed(problem);
    applyRHFApiErrors(
      form.setError,
      errors.toFormErrors(problem, { fields: ["email", "password"] }),
    );
  });

  // Presented on each render, so it follows the locale like the field errors.
  const shown = failed === null ? undefined : errors.present(failed);

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1>{t("title")}</h1>
      <p>{t("hint")}</p>
      <label>
        {t("email")}
        <input type="email" {...form.register("email")} />
      </label>
      <p role="alert">{formatFieldError(formErrors.email, errors.t)}</p>
      <label>
        {t("password")}
        <input type="password" {...form.register("password")} />
      </label>
      <p role="alert">{formatFieldError(formErrors.password, errors.t)}</p>
      <p role="alert">{formatFieldError(formErrors.root?.["serverError"], errors.t)}</p>
      {/* `messageKey` says which message was shown: the generic server one invites a retry. */}
      {shown !== undefined && (shown.retryable || shown.messageKey === "generic.server.message") ? (
        <p role="status">{t("retry")}</p>
      ) : null}
      <button type="submit">{t("submit")}</button>
      {done === null ? null : <p>{t("success", { email: done })}</p>}
    </form>
  );
}
