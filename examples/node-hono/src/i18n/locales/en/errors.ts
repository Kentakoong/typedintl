// Every API error the server can return. `createErrorResolver` looks messages up under
// `errors.`: `validation.<code>` for field errors, `http.<status>`, then `unknown`.
export const errors = {
  unknown: "Something went wrong.",
  http: {
    "404": "We could not find what you were looking for.",
    "500": "Our server had a problem.",
  },
  validation: {
    failed: "Some fields are invalid.",
    invalid_format: "{field} is not in a valid format.",
    too_small: "{field} must be at least {minimum} characters.",
    invalid_type: "{field} is required.",
  },
} as const;
