---
"@typedintl/core": minor
---

New export `escapingSyntax(syntax)` from `@typedintl/core` (minor): wraps any syntax (`simpleSyntax`, `icuSyntax`, `i18nextSyntax`, your own) so that every string argument is escaped for HTML (`&`, `<`, `>`, `"`, `'`) before it formats. Use it as the `syntax` of an instance whose messages become HTML strings, such as emails and PDFs: `createIntl({ ..., syntax: escapingSyntax(icuSyntax) })`. The syntax keeps its id and param types, and `createIntl` carries none of this code unless the app imports it. Leave it out where the output is text or React nodes, which escape on their own.
