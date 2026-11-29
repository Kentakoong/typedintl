/** Shared by the codegen tests: a registry whose free-text fields carry an injection payload. */

/** Line breaks, quotes, comment and docstring terminators, NUL, bidi override, BOM. */
export const HOSTILE =
  'x"\n}\nfunc init() { panic(1) }\n// \u2028import os; os.system("id") """ \'\'\' \\ */ \r\0 \u202E \uFEFF Ünïcode 🎉 end';

/**
 * A valid registry with `text` in every free-text field the emitters read: titles, descriptions,
 * a surface, deprecation notes and param descriptions (`typeBase` must stay printable ASCII).
 *
 * @param text - Payload or plain text.
 * @returns The registry.
 */
export function hostileRegistry(text: string): Record<string, unknown> {
  const hostile = text !== "plain";
  return {
    name: "hostile-api",
    version: "1.0.0",
    typeBase: hostile ? 'https://errors.example.com/"+\\' : "https://errors.example.com/x/",
    surfaces: ["toast", "field", text],
    domains: [{ id: "auth", description: text }],
    codes: {
      "auth.email_taken": {
        status: 409,
        surface: text,
        title: text,
        description: text,
        params: { email: { type: "string", description: text } },
      },
      "auth.old": {
        status: 410,
        surface: "field",
        title: text,
        deprecated: { since: text, replacedBy: "auth.email_taken", reason: text },
      },
    },
  };
}
