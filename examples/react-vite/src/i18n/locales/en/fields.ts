// Field labels live in a root-level `fields` object. The error resolver reads them to fill
// the `{field}` and `{label}` placeholders of validation messages.
export const fields = { email: "Email", password: "Password" } as const;
