---
"@typedintl/core": minor
"@typedintl/cli": minor
---

An error message can select on an enum param: `{reason, select, expired {…} other {…}}` gets the wire value, and a value the client's registry does not know yet (a newer server) reaches `other` instead of dropping the message to the title or generic copy. A message that prints the param (`{reason}`) still gets its label from `enums.<name>.<value>`. The client tells the two apart by rendering the message with two probe values, so it needs no extra declaration. `errorMessages`, `defineI18n({ errors })` and `typedintl check` accept the select; `typedintl check` reports a case that is not a value of the enum, and all three report a message that both prints an enum param and selects on it (one value cannot be both the label and the wire value).

Enum labels are required only where a message prints the enum: `error-enum-label-missing` and the `errorMessages` types ask for `enums.<name>.<value>` of an enum that some message of that locale prints, or prints as a list item, not of one that messages only select on or never use.

Each list param `x` gives messages its length as `{xCount}`, for a plural: `{courses} {coursesCount, plural, one {uses} other {use}} this.` It is an integer, optional when the list is, and a declared param of that name comes first. `MessageArgsOf` includes it, and the new type `MessageParamDefsOf<R, C>` gives a code's params with the counts.

`createErrorClient` and `bindErrors` take a `formatters` option that replaces the built-in formatter of a param type (`datetime`, `date`, `duration_seconds`, `money`, `bytes`, `currency`, `list`), so an error writes values as the rest of the app does: a 24-hour clock, durations rounded to minutes, a fixed calendar. Each formatter gets the decoded value plus `{ locale, timeZone }`, and one that throws or returns no string falls back to the built-in. A replacement gets the `timeZone` option's zone as given; the built-in date formatter still writes a zone the runtime does not know in the viewer's zone. New type exports: `ErrorParamFormatters`, `ErrorParamFormatContext`.

Behaviour change: error `datetime` and `date` params, and the `datetime` and `plainDate` param formatters, are written in the locale's own calendar and digits, as `{d, date}` writes them in a message, instead of always Gregorian with Latin digits: a Thai date shows the Buddhist year (`18 ต.ค. 2569`). To keep Gregorian years, pass `formatters: { datetime, date }` that set `calendar: "gregory"`.

Behaviour change: an enum param in a `select` now gets its wire value, not its label (`typedintl check` refused such a select before, but the types allowed it and the select saw the label). The `errorMessages` types and `typedintl check` newly reject a message that both prints an enum param and selects on it, and `typedintl check` a `select` case that is not a value of the enum.

Behaviour change: a boolean code param printed as a plain `{flag}` is reported by `typedintl check` and by the `errorMessages` types alike, worded the same way: write `{flag, select, true {…} false {…} other {…}}`. This applies to the context params a code's title and action print too.
