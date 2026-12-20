---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Error generic copy has a title and can be chosen by status. Each entry is `{ message, title? }`, under a status class (`generic.client`, `generic.server`, `generic.network`, which every catalog has) or under a 4xx or 5xx status (`generic.404`), which is tried before its class. `present()` titles a problem by its code's `title`, else by the generic title of its status. A presentation's message no longer repeats its title: when a code's message cannot be shown, the generic copy stands in under the code's title (`message()`, one line without a title, still falls back to the title). Generic copy may use context params only, and `errorMessages`, `defineI18n({ errors })` and `typedintl check` check it.

`present()` shows `supportText` also when a code's own message cannot be shown (missing, or its params degraded or unshowable), since the person can then only report the problem. It also returns `contextUsed`, the context params that change the message, so copy that depends on the screen can be a context param: `{unsavedWork, select, true {Your edits are kept. Save them first.} other {Refresh the page.}}`, with `contextUsed: ["unsavedWork"]` telling the screen that the message gives such advice.

A message that prints a param without a value now falls back to the title or generic copy instead of showing it raw: an optional param that was not sent, the `{xCount}` of a list that was not, as already for a context param the context lacks.

A param formatter can return `null` to hide a value it cannot show: a message that prints it falls back as for an optional param that was not sent, and one that does not is shown as usual (`undefined` still means the built-in formatter). A `timeZone` the runtime does not know is treated like a throwing one: dates use the viewer's zone. The `timeZone` option also takes a function, read for every message (`timeZone: () => viewerTimeZone()`). New type export: `ErrorParamText`.

The `errorMessages` types now refuse a `select` case that is not a value of its enum, as `typedintl check` does, and find a param both printed and selected on however its braces are spaced (`{ reason }`).

To declare context params for a registry pulled from a server, extend it in a client registry (`defineErrors({ name, version, domains: [], extends: [apiErrors], codes: {}, context })`) and point `errors.registry` at that module: the CLI README shows how. A registry that extends exactly one other and has no `extensions` of its own keeps that one's, in its type too, so `contract diff` sees the server's contract and `codeFromLegacyNumber` and `codeListField` still infer codes on the wrapper. The `errorMessages` types also check unquoted status keys (`generic: { 404: … }`) and boolean `select` cases, and `typedintl check` tells a 0.5 string at `generic.client` to move under `.message`.

Behaviour change: generic copy is `generic.<class>.message` (and an optional `.title`), not a string at `generic.<class>`. Move each string under `message`: `generic: { client: { message: "Check and try again." }, … }`. `typedintl check` reports the old form as `error-message-orphan` and the missing message as `error-generic-missing`; `messageKey` and `toFormErrors` name `generic.<…>.message`.

Behaviour change: `present()` gives a known code without its own title the generic title of its status, never repeats the title as the message, and shows `supportText` when the code's own message cannot be shown.

Behaviour change: a message that prints an optional param or list count that was not sent, or selects on a boolean or enum context param the context lacks, falls back to the title or generic copy. `typedintl check` reports generic copy that uses a code param (`error-title-has-params`).

Behaviour change: a param formatter that returns `null` hides the value; it used to fall back to the built-in formatter. Formatters inherited through the prototype of the `formatters` object are ignored; only its own properties count.
