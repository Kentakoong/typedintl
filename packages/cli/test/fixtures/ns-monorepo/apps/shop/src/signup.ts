import { formErrors } from "@typedintl/core/forms";
import type * as en from "./locales/en";

export const signupError = formErrors<typeof en.home.form>();
export const required = signupError("required");
