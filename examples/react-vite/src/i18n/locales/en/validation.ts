// Client-side validation messages. The key is the Zod issue code: `validation.<code>`.
export const validation = {
  invalid_type: "This field is required.",
  invalid_email: "Enter a valid email address.",
  too_small: "Must be at least {minimum} characters.",
} as const;
