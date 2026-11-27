import { useState } from "react";
import { useForm } from "react-hook-form";
import { createErrorResolver, rfc9457Adapter, structuredCodeAdapter } from "typedintl/errors";
import {
  applyApiErrorsRHF,
  createZodV4ErrorMap,
  formatFieldError,
  typedResolver,
} from "typedintl/forms";
import * as z from "zod";
import { signUp } from "../api";
import { intl, useTranslations } from "../i18n";

// Zod messages become encoded `{ code, params }` strings. They are translated when rendered,
// so switching language re-translates the errors already on screen without re-validating.
z.config({ customError: createZodV4ErrorMap() });

const schema = z.object({ email: z.email(), password: z.string().min(8) });
export type SignUpValues = z.infer<typeof schema>;

// API errors: pick the adapters your backend speaks (most specific first).
const resolver = createErrorResolver({ intl, adapters: [rfc9457Adapter, structuredCodeAdapter] });

export function SignUpForm() {
  const t = useTranslations();
  const [done, setDone] = useState<string | null>(null);
  const form = useForm({ resolver: typedResolver(schema) });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    const result = await signUp(values);
    if (result.ok) {
      setDone(values.email);
      return;
    }
    // Translated in the active locale: a banner message plus one message per field.
    const resolved = resolver.resolve(result.body);
    applyApiErrorsRHF(
      form.setError,
      {
        form: { message: resolved.message, translated: true },
        fields: Object.fromEntries(
          resolved.fields.map((field) => [
            field.dotPath,
            { message: field.message, translated: true },
          ]),
        ),
      },
      { t },
    );
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1>{t("signup.title")}</h1>
      <p>{t("signup.hint")}</p>
      <label>
        {t("fields.email")}
        <input type="email" {...form.register("email")} />
      </label>
      <p role="alert">{formatFieldError(errors.email, t)}</p>
      <label>
        {t("fields.password")}
        <input type="password" {...form.register("password")} />
      </label>
      <p role="alert">{formatFieldError(errors.password, t)}</p>
      <p role="alert">{formatFieldError(errors.root?.["serverError"], t)}</p>
      <button type="submit">{t("signup.submit")}</button>
      {done === null ? null : <p>{t("signup.success", { email: done })}</p>}
    </form>
  );
}
