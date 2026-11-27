// API errors, resolved by `createErrorResolver` (keys live under `errors.`):
//   validation.<code>  one field error      http.<status>  generic HTTP failure
//   unknown            nothing else matched
export const errors = {
  unknown: "Something went wrong.",
  http: { "500": "Our server had a problem. Please try again." },
  validation: {
    failed: "Please fix the highlighted fields.",
    email_taken: "{field} is already registered.",
  },
} as const;
