import type { LookupPath, WordsOf } from "@typedintl/core";
import { formErrors } from "@typedintl/core/forms";
import payment from "./locales/payment/en";

// What the codemod wrote before the value form had a subtree.
export const billingError = formErrors<LookupPath<WordsOf<typeof payment>, "billing">>();
export const paymentError = formErrors<typeof payment>();

export const required = billingError("required", { field: "card" });
export const title = paymentError("title");
