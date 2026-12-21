# @typedintl/core

## 0.8.0

### Minor Changes

- f947197: Add `localizeSiteHref(routes, href, locale, { basePath, ignoredPaths })` to `@typedintl/core/seo`: a stored link as the path the locale redirect (`resolveLocaleRoute`) would send it to, for the same base path, ignored paths and trailing-slash setting. The path is read as a URL reads it, so a space or non-ASCII character comes back percent-encoded, as the redirect's `Location` is; the `?query#hash` is kept as written. A page path with no locale gets the page's locale. A path that names a locale in its plain spelling is returned exactly as given; another case, an alias tag (`/iw` for `he`) or escapes get the redirect's plain spelling. Ignored paths, files, paths outside the base path and anything that is not a path of this site come back as given. `locale` is typed as a locale of the routes, and any other value at run time returns the href unchanged. It needs routes with `prefixMode: "always"` and does not sanitize: validate untrusted hrefs before rendering them.

  Add `failOnMisses(afterEach, options?)` to `@typedintl/core/testing`: one call in a test set-up file makes a test fail when it reads a message before its namespace loaded, with the runner's `afterEach` passed in. Calls with the same `afterEach` and `strict` share one recorder, so a runner that does not isolate test files keeps one; its `stop()` takes the set-up away.

## 0.7.0

### Minor Changes

- 9538dca: `matchLocale` and `canonicalizeLocale` take `{ strict: true }` to validate a stored or sent preference instead of negotiating a header. A strict tag matches nothing when its language is an alias (`tha` and `eng`, the ISO 639-2 forms of `th` and `en`), when it carries a private-use subtag (`en-x-foo`), or when its script is not the one its language is written in in its region (`zh-Hans-TW`). A tag written exactly as one of the supported locales always matches it first, so `sr-Latn-RS`, `uz-Cyrl-UZ` or `zh-Hant-MY` pass when they are in `locales`. Without the option negotiation is unchanged. `MatchLocaleOptions` is exported from `@typedintl/core/server`.

  `formatDateRange` of two instants on the same day that carry different zone labels (across a daylight-saving change) writes the date once: `1 Nov 2026, 01:00 GMT-4 – 02:00 GMT-5`, as Intl writes a same-day range, instead of repeating it on the second end. Behaviour change: the second end of such a range no longer repeats the date.

  `getLocaleName` names `id` "Bahasa Indonesia" and `ms` "Bahasa Melayu" in their own language, where Intl gives the bare "Indonesia" and "Melayu", and the legacy `in` reads as `id`. A region-qualified tag in its own language changes the same way: `id-ID` is "Bahasa Indonesia (Indonesia)" (was "Indonesia (Indonesia)"), `ms-MY` is "Bahasa Melayu (Malaysia)" (was "Melayu (Malaysia)"), and `getLocaleName("id", "id-ID")` is "Bahasa Indonesia". Behaviour change: these names differ from 0.6.0. Every other locale, and every name in another language, is unchanged.

- 9213738: `@typedintl/core/intl` has three more small helpers. `getDisplayName(locale, type, code)` names one region, language, currency or script code from the cached `Intl.DisplayNames`, with English behind the locale; it upper-cases a region code, and answers `undefined` (never the code) when the runtime has no name or the code is not valid. `compactWhenAbbreviated(locale, amount)` returns compact-notation options only where the language abbreviates that amount ("THB 3.1K" in English, "THB 312.45" for a smaller one), and none otherwise. `enDash` is a range `separator` that writes a hyphen mark as an en dash and keeps any other mark: `joinRange(locale, "3", "5", { separator: enDash })`.
- 416dae8: `matchLocale` and `canonicalizeLocale` are exported from `@typedintl/core` as well as `@typedintl/core/server`, so browser code can match a stored locale (`matchLocale([stored], locales, defaultLocale, { strict: true })`) without importing a server entry. A strict tag that is exactly one of `locales` always matches it. They are the same functions with the same results, and the entry pulls in no server code: an app that does not import them ships none of it (about 1.3 KB gzip when it does). `MatchLocaleOptions` is exported from `@typedintl/core` too.
- e720435: An app can keep its error registry out of the first load. `createErrorClient` and `bindErrors` take a loader in place of the registry, `createErrorClient(() => import("./api-errors"), { intl })`, and the types come from the module. The module is fetched on the first use of the client (`parse()`, `present()` and the other methods) or on `preload()`, and shared by every client of a binding. `parse()` and `throwIfProblem()` wait for it; the synchronous methods give the generic copy until it arrives and start the load. Every client has `ready`, `preload()` and `subscribe()` (a store subscription: it calls back once when the registry loads). The loader must resolve to a registry made by `defineErrors` (a clone, JSON round trip or spread copy fails the load). It gives the module's `default` export when it is a registry, else its one registry export; a module with several, or none, fails the load with `registry-load-failed`, naming its exports. Reading `client.registry` or a binding never starts the load. A failed load is reported to `onIssue` as `registry-load-failed` and tried again by the next `parse()`, `throwIfProblem()` or `preload()` (synchronous calls and renders do not retry).

  A catalog checked with `errorMessages(apiErrors)` imports the registry's value, which puts it back in the first load. `errorMessages<typeof apiErrors, "icu">()({ ... })` checks the same catalog from the registry's type, so `import type { apiErrors }` is enough.

  In React, `useErrorClient()` never suspends on a client render, including for the messages of an error namespace value (`bindErrors(registry, { namespace })`), which it starts loading at mount and renders again when they arrive; on the server and during hydration it waits for an unloaded error namespace, as `useTranslations` does (on React 18 that throws an error that says to preload the namespace). It does not load the registry at mount: it renders again when the registry arrives, and a component that only uses the client in an event handler causes no registry load. Behaviour change: `useErrorClient()` with a lazy error namespace used to wait for its messages and no longer does. `useErrorClient({ suspense: true })` waits for the registry and those messages (React 19, under `Suspense`; on React 18 it throws an error that names the option and React 19). Next.js's `getErrorClient()` waits for the load on the server.

  `typedintl gen errors --lang ts` writes a compact module with only what the runtime reads: no defaults (`params: {}`, `retryable: false`, `safeDetails: false`, the `server` origin, the `toast` surface), no `since`, `description`, `deprecated`, domain owners or retired reasons, none of the transport codes `defineErrors` adds itself, and one code per line. Each code's `title` stays, so a TypeScript server sends the same problem titles as before; `--no-titles` drops them (the message then comes from the catalog or the code) and `contract pull --gen ts:<file>,no-titles` does the same and is recorded in the lock, so `contract check` regenerates the file the same way. For a registry of about 1,100 codes the source is about 70% smaller than the JSON form (96 KB against 316 KB, or 65 KB with `--no-titles`). Types are inferred from the literal as before.

  Behaviour change: the generated TypeScript module no longer holds `since`, `description` or `deprecated`; run `typedintl gen errors` again after upgrading, since `gen errors --check` and `contract check` report the old file as stale. `--lang json`, `go` and `py` keep every field. A compact module used as `--registry` has lost those fields, so its JSON, Go and Python output does too.

  Behaviour change: the compact generated module leaves out default values: `retryable: false`, `params: {}`, `safeDetails: false`, the `toast` surface and the `server` origin. Code that read `retryable`, `params`, `surface`, `origin` or `safeDetails` from a code's literal (`apiErrors.codes["x"].retryable`) finds them missing for the codes that used the default; read them with `errorFacts(registry, code)`, which gives the defaults back.

  Behaviour change: `ErrorClient` has three more members, `ready`, `preload()` and `subscribe()`, so a hand-written mock typed as `ErrorClient<...>` must add them. `createErrorClientMock({ ... })` from `@typedintl/core/testing` fills them in as an already-loaded client, so a test passes only the members it uses.

  Behaviour change: `errorMessages({ part: true })({ ... })` without the registry type argument is a type error, since it would check nothing: write `errorMessages<typeof apiErrors, "icu", true>({ part: true })({ ... })`, or pass the registry value.

  A registry can be frozen or sealed (`Object.freeze(registry)`, an immutable-state library's deep freeze) before or after it is first read.

  In Next.js, `useErrorClient()` in a Client Component now loads the error namespace's messages itself, as it does in React: a component that only calls it no longer needs `useTranslations(errors)` beside it to show the real messages in the browser.

  A non-suspending `useErrorClient()` never causes a hydration mismatch: with a registry given as a loader, on the server and while the browser hydrates it renders the generic copy, loaded or not, and renders the real message right after hydration; a client a component kept from that render (in an event handler) gives real results afterwards. The correct message in the server-rendered HTML needs `useErrorClient({ suspense: true })`.

- 5ca4c15: A registry module no longer loads the error client. `@typedintl/core/errors/registry` exports `defineErrors`, `p`, `validationCodes`, the code-list readers and the registry types without the error client, problem factory, resolver or validator; `@typedintl/core/errors` re-exports the same functions. `typedintl gen errors --lang ts` imports `defineErrors` from the new subpath. For a registry of about 1,100 codes, a startup bundle that cannot drop unused modules shrinks by about 16 KB gzip (52 KB minified), and the code a dev server or Node loads for the registry module drops from 169 KB to 33 KB.

  `defineErrors` does no work when the module loads: it marks the object and builds `codes` (the transport codes and the `extends` merge), `enums`, `surfaces`, `domains` and `retired` the first time each is read. The registry looks the same to every reader (`registry.codes`, spread, JSON, `toRegistryJson`).

  New: `errorFacts(registry, code)` answers `{ code, status, retryable, surface, origin, params, extensions }` synchronously, typed per code from a registry defined `as const`, or `undefined` for a code the registry does not list; `isKnownCode(registry, code)` narrows a string to the registry's codes. Both are in `@typedintl/core/errors/registry` and `@typedintl/core/errors`, with `codeFromLegacyNumber`, `codeListField` and `registry.enums`, so an app no longer builds its own maps from the registry at load. `extensions` holds the code-list fields kept for the code.

  Behaviour change: the development-time validation of a registry (naming, domains, the no-prefix rule, retired reuse, param types, parents that define a code differently) no longer throws when `defineErrors` runs. It throws the first time an error client or problem factory is made from the registry (or a registry loaded for a client is checked, which `onIssue` reports as `registry-load-failed`), with the same message, and is dropped from production builds. `typedintl check`, `typedintl gen errors`, `validateRegistry` and `assertValidRegistry(registry)` report the same issues on demand, including parents that disagree. `validate: false` still skips the check.

  Behaviour change: a generated TypeScript module imports from `@typedintl/core/errors/registry`; run `typedintl gen errors` again after upgrading, since `gen errors --check` and `contract check` report the old import as stale. A module that imports `defineErrors` from `@typedintl/core/errors` keeps working.

## 0.6.0

### Minor Changes

- 013a918: `t()` never throws because of `onMissing` or a `missing` function. An `onMissing` that threw used to break the `t()` call that reported, and with it the render. Now each distinct error (by handler and message) is logged once with `console.error`, up to 10 in all, and `t()` returns what it would have. A `missing` function that throws answers the key.

  New export `createMissingReporter({ sink, dedupeMs, max })` from `@typedintl/core`, with the types `MissingReport`, `DroppedMissingReports` and `MissingReporterOptions`: an `onMissing` handler that sends each distinct miss once per window (one hour by default, at least one second), at most `max` per window (50 by default), as a flat report of names: reason, key, locale, and the fallback locale, namespace, argument name or error name when the event has one. When the cap drops misses, one `{ reason: "dropped", count }` report follows with the next window. Windows run on a monotonic clock. It never sends argument values or error messages, caps each string at 200 characters (keys are otherwise sent as `t()` got them), never throws, and remembers at most `max` reports. The sink defaults to `console.warn`. An app that wrote its own deduplicating reporter can pass its sink here and delete the rest.

- 1adcfe7: Developer tooling: new public exports.

  - `@typedintl/core/testing`: `createMissRecorder`, `expectNoMisses`, `expectMiss`, `preloadAll` and `MissError` replace regexes on warning text. `createTestIntl` takes `strict`, and the recorders have `verify()`.
  - `@typedintl/core/intl`: `formatNumberRange`, `formatDateRange` and `formatDuration`, as standalone exports so apps that never use them do not ship them.
  - `@typedintl/core/config`: `extendConfig` and the `requiredLocales` / `extends` config keys. `defineConfig({ extends })` typechecks when the bases provide `locales`, or any other field: a config with `extends` (a path, or a list of them) may leave them out (the new `ExtendingConfig` type). Its `defaultLocale` is checked against its own `locales` when it has some. Such a config is the CLI's: `defineI18n({ config })` still needs one with its own `locales`, and a config without `extends` still needs `locales`. `extendConfig` drops keys named `__proto__`, `constructor` and `prototype`.
  - The `dependency-locale-missing` rule id is added to the `CheckRuleId` type (the CLI reports it).

  Behaviour change: `defineConfig` refuses a field a config does not have, such as a misspelt `catalog` or `local`, as a type error. Before, the field was kept, and the CLI's config check reported it only when it ran.

- 125db07: Error generic copy has a title and can be chosen by status. Each entry is `{ message, title? }`, under a status class (`generic.client`, `generic.server`, `generic.network`, which every catalog has) or under a 4xx or 5xx status (`generic.404`), which is tried before its class. `present()` titles a problem by its code's `title`, else by the generic title of its status. A presentation's message no longer repeats its title: when a code's message cannot be shown, the generic copy stands in under the code's title (`message()`, one line without a title, still falls back to the title). Generic copy may use context params only, and `errorMessages`, `defineI18n({ errors })` and `typedintl check` check it.

  `present()` shows `supportText` also when a code's own message cannot be shown (missing, or its params degraded or unshowable), since the person can then only report the problem. It also returns `contextUsed`, the context params that change the message, so copy that depends on the screen can be a context param: `{unsavedWork, select, true {Your edits are kept. Save them first.} other {Refresh the page.}}`, with `contextUsed: ["unsavedWork"]` telling the screen that the message gives such advice.

  A message that prints a param without a value now falls back to the title or generic copy instead of showing it raw: an optional param that was not sent, the `{xCount}` of a list that was not, as already for a context param the context lacks.

  A param formatter can return `null` to hide a value it cannot show: a message that prints it falls back as for an optional param that was not sent, and one that does not is shown as usual (`undefined` still means the built-in formatter). A `timeZone` the runtime does not know is treated like a throwing one: dates use the viewer's zone. The `timeZone` option also takes a function, read for every message (`timeZone: () => viewerTimeZone()`). New type export: `ErrorParamText`.

  The `errorMessages` types now refuse a `select` case that is not a value of its enum, as `typedintl check` does, and find a param both printed and selected on however its braces are spaced (`{ reason }`).

  The `errorMessages` types also check unquoted status keys (`generic: { 404: … }`) and boolean `select` cases, and `typedintl check` tells a 0.5 string at `generic.client` to move under `.message`.

  Behaviour change: generic copy is `generic.<class>.message` (and an optional `.title`), not a string at `generic.<class>`. Move each string under `message`: `generic: { client: { message: "Check and try again." }, … }`. `typedintl check` reports the old form as `error-message-orphan` and the missing message as `error-generic-missing`; `messageKey` and `toFormErrors` name `generic.<…>.message`.

  Behaviour change: `present()` gives a known code without its own title the generic title of its status, never repeats the title as the message, and shows `supportText` when the code's own message cannot be shown.

  Behaviour change: a message that prints an optional param or list count that was not sent, or selects on a boolean or enum context param the context lacks, falls back to the title or generic copy. `typedintl check` reports generic copy that uses a code param (`error-title-has-params`).

  Behaviour change: a param formatter that returns `null` hides the value; it used to fall back to the built-in formatter. Formatters inherited through the prototype of the `formatters` object are ignored; only its own properties count.

- 727bd52: An error message can select on an enum param: `{reason, select, expired {…} other {…}}` gets the wire value, and a value the client's registry does not know yet (a newer server) reaches `other` instead of dropping the message to the title or generic copy. A message that prints the param (`{reason}`) still gets its label from `enums.<name>.<value>`. The client tells the two apart by rendering the message with two probe values, so it needs no extra declaration. `errorMessages`, `defineI18n({ errors })` and `typedintl check` accept the select; `typedintl check` reports a case that is not a value of the enum, and all three report a message that both prints an enum param and selects on it (one value cannot be both the label and the wire value).

  Enum labels are required only where a message prints the enum: `error-enum-label-missing` and the `errorMessages` types ask for `enums.<name>.<value>` of an enum that some message of that locale prints, or prints as a list item, not of one that messages only select on or never use.

  Each list param `x` gives messages its length as `{xCount}`, for a plural: `{courses} {coursesCount, plural, one {uses} other {use}} this.` It is an integer, optional when the list is, and a declared param of that name comes first. `MessageArgsOf` includes it, and the new type `MessageParamDefsOf<R, C>` gives a code's params with the counts.

  `createErrorClient` and `bindErrors` take a `formatters` option that replaces the built-in formatter of a param type (`datetime`, `date`, `duration_seconds`, `money`, `bytes`, `currency`, `list`), so an error writes values as the rest of the app does: a 24-hour clock, durations rounded to minutes, a fixed calendar. Each formatter gets the decoded value plus `{ locale, timeZone }`, and one that throws or returns no string falls back to the built-in. A replacement gets the `timeZone` option's zone as given; the built-in date formatter still writes a zone the runtime does not know in the viewer's zone. New type exports: `ErrorParamFormatters`, `ErrorParamFormatContext`.

  Behaviour change: error `datetime` and `date` params, and the `datetime` and `plainDate` param formatters, are written in the locale's own calendar and digits, as `{d, date}` writes them in a message, instead of always Gregorian with Latin digits: a Thai date shows the Buddhist year (`18 ต.ค. 2569`). To keep Gregorian years, pass `formatters: { datetime, date }` that set `calendar: "gregory"`.

  Behaviour change: an enum param in a `select` now gets its wire value, not its label (`typedintl check` refused such a select before, but the types allowed it and the select saw the label). The `errorMessages` types and `typedintl check` newly reject a message that both prints an enum param and selects on it, and `typedintl check` a `select` case that is not a value of the enum.

  Behaviour change: a boolean code param printed as a plain `{flag}` is reported by `typedintl check` and by the `errorMessages` types alike, worded the same way: write `{flag, select, true {…} false {…} other {…}}`. This applies to the context params a code's title and action print too.

- 1312128: Error messages can be spread over several namespaces: `bindErrors(registry, { namespace: [errors, errorWords] })` (and `createErrorClient`) reads each key (a code's message, title or action, an enum label, the generic copy, the support text) from the first namespace that has it. `defineI18n({ errors })` checks that the namespaces together hold every code, and `errorMessages(registry, syntax, { part: true })` checks one part where it is written: what it holds fits the registry, but it need not hold everything. `useErrorClient` waits for every namespace in the list.

  In the config, `errors.namespace` takes a list too, and `errors` takes a list of `{ registry, namespace }` for a project that renders the errors of several APIs. `typedintl check` checks every registry against its namespaces, reports a message missing from all of them under the first, warns about a key a later namespace repeats (it is never shown), and treats a namespace shared by two registries as orphaned only where neither knows a key. `--render-errors` renders every registry.

  New exports from `@typedintl/core/errors`: `ErrorNamespace`, `ErrorNamespaces`, `ErrorMessagesOptions` and `CheckErrorMessagePart` (types), and from `@typedintl/core` the config types `ErrorsConfig` and `ErrorsConfigEntry`.

- 1312128: `present()` now says which catalog key its message came from: `presentation.messageKey` (without the namespace: `<code>.message`, `<code>.title` or `generic.<class>`) and `presentation.namespace`, both absent for the registry title or the built-in fallback. A UI can give advice that depends on the screen from it, such as offering to save before a message that asks the user to reload. `present().message` is always what `message()` renders.
- 1312128: Error registries can declare context params: `defineErrors({ ..., context: { productName: p.string() } })`. The client fills them in, from `createErrorClient(registry, { context })` or `bindErrors(registry, { context })` (an object, or a function read on every message), and a server never sends them. Every message, title, action, generic message and support text may use them, typed by their declared types, and a server can't override them. `errorMessages` and `typedintl check` check how they are used, in every one of those slots and in generic copy: a `select` case a boolean or enum context param cannot take (`{unsavedWork, select, ture {…} other {…}}`) is an error (`error-param-type-mismatch` in `check`), and so is a number or date format (`plural`, `selectordinal`, `number`, `date`) on such a param; an enum given one in a code's message is told to print its label or select over its values. `errorMessages(registry, syntax, { part: true })` also checks the generic copy a part holds. To keep a vendored server registry as it is, wrap it: `defineErrors({ name, version, domains: [], extends: [serverErrors], codes: {}, context: { ... } })` and point `errors.registry` at that module (the CLI README shows how). A registry that extends exactly one other and has no `extensions` of its own keeps that one's, in its type too, so `contract diff` sees the server's contract and `codeFromLegacyNumber` and `codeListField` still infer codes on the wrapper. A context the option does not give (a param missing or of the wrong type, or a function that throws) is reported as an `invalid-context` issue through `onIssue`, and a message that uses it falls back to the title or generic copy instead of showing a raw `{placeholder}`. `typedintl check` checks them like code params, and the registry JSON (`typedintl/errors-registry@1`) gains an optional `context` field. They are not part of the contract hash, and `contract diff` lists their changes as `client` changes, outside the version bump check, so a client registry that wraps a server's keeps its name, version and hash.

  Behaviour change: `CreateErrorClientOptions<R>` is now a type alias (the base options plus `context`) instead of an interface, so an `interface` that extends it no longer compiles: for a generic registry it extends `ErrorClientBaseOptions<R>` instead.

  New exports from `@typedintl/core/errors`: the types `ContextRecord`, `ContextDefsOf`, `ContextNameOf`, `ContextInputOf`, `HasContext`, `MergedContext`, `ErrorContextOption`, `ErrorContextOptions` and `ErrorClientBaseOptions`.

- 013a918: New export `escapingSyntax(syntax)` from `@typedintl/core`: wraps any syntax (`simpleSyntax`, `icuSyntax`, `i18nextSyntax`, your own) so that every string argument is escaped for HTML (`&`, `<`, `>`, `"`, `'`) before it formats. Use it as the `syntax` of an instance whose messages become HTML strings, such as emails and PDFs: `createIntl({ ..., syntax: escapingSyntax(icuSyntax) })`. The syntax keeps its id and param types, and `createIntl` carries none of this code unless the app imports it. Leave it out where the output is text or React nodes, which escape on their own.
- 013a918: New export `formatMessage(message, values, locale, options)` from `@typedintl/core/syntax/icu` and `@typedintl/core/syntax/icu/precompiled`, with the types `FormatMessage` and `FormatMessageOptions`. It formats one catalog message in one locale outside any instance: text from `bundledWords()` or `defaultWords()` on an error page, in a Worker, a PDF or an email. Plurals, selects, numbers, dates and `'` quoting work as in `t()`. The values are typed from the message (required when it has arguments, `undefined` when it has none), the locale is required, and `options` takes a `timeZone` and `escape: true`, which escapes string values for HTML. Tag renderers must return strings. It never throws: a message it cannot format comes back as it is, with a warning in development. Under the build plugins, pass a catalog's text: they compile only catalog messages, and an inline ICU message comes back unformatted, with a "not a compiled catalog message" warning in development. An app that filled `{name}` placeholders by hand outside an instance can call it instead.
- 1312128: Behaviour change: form errors without a translation now follow one rule, the same one the default `missing` of `createIntl` uses to decide production. With no `untranslated` option they show in development and tests, and in production builds they render the translated `<prefix>.invalid` message (`validation.invalid` by default), or `""` when the catalog has none. A production build is one where `process.env.NODE_ENV` is `"production"`, read as written so bundlers replace it, or where there is no `process` and nothing replaced it, so a browser bundle and the server it hydrates from agree. `untranslated: "show"` or `"hide"` picks one everywhere, as before. Before, plain strings and library issues always showed, while an encoded key with no message always rendered `""`, so a missing translation went unseen in development and untranslated text reached users in production. An app that wants the old output passes `untranslated: "show"`.
- e27d8bb: Join sentences per locale, set the range mark and unit widths, and survive a malformed locale tag:

  - `joinSentences(locale, sentences)` and `sentenceSeparator(locale)` in `@typedintl/core/intl`: the sentences that are there (`null`, `undefined`, `false` and `""` are skipped), joined by one space, or none in Chinese and Japanese.
  - `formatNumberRange` and `formatDateRange` take `separator`, written in place of the locale's range mark and the spaces around it (`{ separator: "–" }` gives `3–5` where Spanish writes `3-5`, and `15%–20%` for `15% – 20%`). It may be a function of the locale's mark, to keep some (`(mark) => mark.replace("-", "–")` turns a hyphen into an en dash and keeps Japanese `～`). Unset, the locale's own mark stays.
  - `formatDuration` takes a width per unit, as `Intl.DurationFormat` does (`{ style: "narrow", hours: "short", minutes: "short" }` gives `1 h 17 min` in Spanish), on both the native and the fallback path. Every part zero, it writes zero of the smallest unit given (`0 min` for `{ minutes: 0 }`; still `0 sec` for seconds). A locale tag Intl cannot read is left out there too, as in the getters.
  - Behaviour change: the cached Intl getters (`getDisplayNames`, `getCollator`, `getNumberFormat` and the rest) and `selectPlural` threw a `RangeError` in 0.5.0 for a locale tag Intl cannot read (`en_US`). They now leave that tag out and keep the rest of a list (`["fr", "en_US"]` is French), with English standing in when no tag is left, so a page still renders. Outside production each such tag is warned about once. A bad option still throws.
  - `joinRange(locale, start, end, options?)` joins two ends formatted apart with the mark the locale writes between the ends of a number range in that format (`20～80` in Japanese), and takes `separator`.
  - With a `separator`, the range formatters write plain spaces for the thin and no-break spaces Intl writes, which differ between ICU versions.

- 58600d0: `language-file-form` checks that a language file holds its words and nothing that runs. It reports:

  - code: a function, a class or a method, also among the words, a `let`, a side-effect `import "./x.js"`, a re-export or another statement;
  - a value `check` cannot read without running the file (a call, a computed key, a template with values, a constant that refers to itself), whose words were silently left unchecked before, also in a constant the words do not use (`const id = run("id")`);
  - a destructuring `const` (`const { a } = value`, `const [b = run()] = []`): destructuring runs defaults, computed keys and getters, and words never need it;
  - a key named `__proto__`, `constructor` or `prototype`.

  The new option `["error", { wordsOnly: true }]` also holds a file to type imports, `defineMessages` from `@typedintl/core` and its words written inline in the default export, all of them strings: no named `const`, spread, `as const`, other value import, number, boolean or `null`. The option's type is `LanguageFileFormOptions` in `@typedintl/core/config`.

  Behaviour change: `language-file-form` now reports a destructuring `const`, and a language file with any of the things above now gets a `language-file-form` error.

- 47e611f: `@typedintl/core/errors` exports `codeFromLegacyNumber(registry, n)` and `codeListField(registry, code, field)`, which read what the conversion keeps in `extensions["x-code-list"]` (a legacy number to its code; `sessionEffect`, the original `origin` and any other kept field of a code), typed from a registry defined `as const` such as the `--gen ts` module, plus the types `LegacyNumberCode`, `CodeListFieldName`, `CodeListFieldValue` and `RegistryWithExtensions`. `defineErrors` keeps the literal type of `extensions`.
- bb5de67: The locale cookie and the other tabs:

  - `serializeLocaleCookie(locale, options)` from `@typedintl/core` (no `node:` import, so it works on a server and in the browser) builds the `Set-Cookie` value that writes the locale cookie, with its name, `domain`, `path`, `secure`, `sameSite` and `maxAge`, for a response the presets do not write (a server function that switches the locale). `serializeLocaleCookie(null, options)` deletes it (sign-out). In the browser, `document.cookie = serializeLocaleCookie(picked, options)` stores a language the user picks. `secure` is off unless set, in the browser too: pass `secure: true` on an https site.
  - `localeCookie(locale | null, options)` gives the same cookie as a name, a value and attributes, for APIs that set cookies by name: Next.js `cookies().set()`, Hono's or Start's `setCookie`, an app's own cookie collector. `null` deletes the cookie. Its `value` is the locale as given, not encoded (the cookie API encodes it).
  - `persist` (cookie storage) takes `domain`, `path`, `secure` and `sameSite`, so the browser writes the same cookie as the server. In development, `defineI18n` checks them as the server does: `sameSite: "None"` without `secure: true`, or a name, path or domain not valid in a cookie, throws a `TypeError`. A production client bundle skips that check; the server's cookie presets check in every build.
  - `persist: { initial: false }` stores only later locale changes, not the locale `ready()` starts in, so a visitor who never picks a language keeps following the browser's.
  - New subpath `@typedintl/core/tabs` with `syncTabs(i18n, options?)`: a locale the user picks in one tab applies to the site's other tabs, over a `BroadcastChannel`. It announces only the user's changes (none before the page's first click or key press, so the locale `ready()` picks or the page is hydrated in never switches another tab), never re-announces a locale it followed, and returns `{ announce, close }`. With `announce: "manual"` only `announce(locale)` tells the other tabs, for an app that announces a locale once it has saved it to an account. `follow(locale)` replaces the switch to an announced locale (load the account again, open the page's URL in that locale): it runs one at a time, and of the announcements that arrive meanwhile only the newest is followed. A second handle in the same tab does not follow the first (also one from another bundled copy of the library), a `follow` that switches the locale after it resolved is not announced back, and `announce()` after `close()` does nothing. `defineI18n` does not include it.

  Behaviour change: `ready()` no longer stores the still-active default locale while the first locale loads. It stores only the locale it ends up in. The last language the user picks while that first load runs (any configured locale, the one active before included) is stored once that load settles, also when it fails, if it is then the active locale (it was lost before). A locale outside `locales`, or a pick whose own load failed, is not stored.

- bb5de67: New `getLocaleName(locale, inLocale?)` from `@typedintl/core/seo`: a locale's name in its own language for a language switcher (`"ไทย"`, `"Deutsch"`, `"Français"`), or in another language (`getLocaleName("ja", "en")` is `"Japanese"`), from `Intl.DisplayNames`, its first letter upper-cased.
- bb5de67: Locale routing for apps whose page URLs start with the locale, so an app no longer writes its own. New options on `createLocaleMiddleware` (`@typedintl/core/server`), `i18nMiddleware` (`@typedintl/core/server/hono`) and `localeMiddleware` (`@typedintl/core/providers/tanstack-start`):

  - `basePath`: the path the app is served under (`/admin`). The locale is the first segment after it. `detectLocale` and `detectLocaleDetails` take it too, so an app no longer passes a made-up `pathname`.
  - `redirect`: a `GET` or `HEAD` page request whose path does not name its locale exactly is answered with a redirect to the URL that does (`/admin/courses` to `/admin/th/courses`, `/TH/courses` to `/th/courses`), keeping the query. `Location` is a path on the request's origin, so a proxy that ends TLS cannot turn it into an `http:` URL. A redirect that depends on the cookie, `Accept-Language` or the preferred locale is a `307` with `Cache-Control: no-store` and `Vary`; one that only fixes the case of the locale segment is a `308`. TanStack Start never redirects a server function call. Behaviour change: `localeMiddleware` takes a request as one only when Start says so (`handlerType: "serverFn"`, which Start sets from the request's path). 0.5.0 trusted the `x-tsr-serverFn` header, which any client can send, so a page request carrying it read its locale from the locale header and was never redirected. Start sets `handlerType` from `@tanstack/react-start` 1.168.0, which `@typedintl/core` lists as its optional peer dependency; before that, the middleware takes every request for a page, so a server function call loses its page's locale and a `GET` one is redirected. Start reports a server route as a page request, so list server routes in `ignoredPaths`.
  - `ignoredPaths`: prefixes, matched ignoring case against the path without the base path and the locale segment (`"/api"` covers `/api/users` and `/th/API/users`, not `/apis`), never redirected. Files are skipped without being listed: a path ending in a static file's extension (`/favicon.ico`, `/robots.txt`, `/assets/app.js`; images, fonts, audio and video (`.mov`, `.m4v`, `.aac`, `.ogv`, `.weba`), archives (`.7z`, `.rar`, `.bz2`), documents and feeds (`.pdf`, `.docx`, `.xlsx`, `.pptx`, `.md`, `.yaml`, `.yml`, `.rss`, `.ics`, `.vtt`, `.srt`, `.epub`), `.tiff`, `.heic`, `.glb`, `.gltf`, `.dmg`, `.exe`, `.apk`, `.jsonld`, `.cur`, `.svgz`, `.jxl`, `.html`, `.csv`, `.json`, `.xml`, `.map` and `.webmanifest`) or `/.well-known/...`. Any other dot belongs to a page (`/users/john.doe`, `/blog/node.js-tips`), which is redirected; a page path that ends in a listed extension (`/tags/vue.js`) counts as a file, so a function `ignoredPaths` decides it. A function instead decides alone.
  - `trailingSlash`: whether redirect URLs end with a slash, as the app's router wants them.
  - `preferred`: a function of the request (it may be async) that returns the user's own choice, such as an account's language. It wins over the path, the cookie and `Accept-Language`, and a page in another locale redirects to it. It is not called for a request routing leaves alone (outside `basePath`, a file, `ignoredPaths`). One that throws, rejects or answers something other than a string is logged and ignored, so detection decides instead of the request failing. Hono checks `?lang=` first; its `i18nMiddleware<Context<AppEnv>>(...)` types the context `preferred` receives.

  New export `resolveLocaleRoute(request, config)` from `@typedintl/core/server` does the same for any server: the locale, its source, the path the app's routes see, whether the path is ignored, and the redirect to send. New types: `LocaleRoutingOptions`, `LocaleRouteConfig`, `LocaleRoute`, `IgnoredPaths` and `PreferredLocale`.

  `setupNamespaceHydration` takes `locale`: `true` sends the locale `localeMiddleware` detected with the page (a function sends its own), and the browser's `i18n.intl` switches to it before hydrating, so code outside components uses it from the start.

  `createProxy` (`@typedintl/core/providers/next/proxy`) takes `preferred` (the proxy returns a promise only when it does, and ignores one that fails, as the middleware do; a redirect or rewrite it decided gets `Cache-Control: no-store` and `Vary: Cookie`, and the cookie is set to it) and `ignoredPaths`, passed through untouched without calling `preferred`.

  Every option is off by default: an app that sets none behaves as before, apart from the changes below.

  Behaviour change: the Next proxy's redirects that depend on detection also carry `Cache-Control: no-store`, so no cache hands one visitor's redirect to another.

  Behaviour change: the locale cookie is validated when `createLocaleMiddleware`, `i18nMiddleware` or `createProxy` is created, not on the first response that writes it. `sameSite: "None"` without `secure: true` throws a `TypeError` there (browsers reject that cookie). A `sameSite` that is not `Lax`, `Strict` or `None` (the check is case-sensitive) throws a `TypeError` at setup too, as an invalid name, path or domain does, so `"Lax; Domain=example.com"` is refused instead of adding an attribute to the `Set-Cookie` header. `serializeLocaleCookie` and `persist` check the same.

- b1a46fc: `localeStep(i18n, options)` from `@typedintl/core/providers/tanstack-start`: the decision `localeMiddleware` makes, as a step an app calls between its own request steps. It takes the same options. Each call takes Start's middleware options plus an optional `preferred` for that call: a locale, a function of the request, or `null` for none. Use the per-call `preferred` for an account's language that is only known once the session is read. The step returns the locale, its source, the path the app's routes see, whether routing ignores the request, and the redirect. The redirect is handed back, not thrown, so the app can add its cookies or send another target. `run(next)` then runs the rest of the request in the locale, as the middleware does: its catalog loaded, inside `runWithLocale`, with `Vary`.
- b1a46fc: Locale tags and names from outside read as people write them.

  Behaviour change: `canonicalizeLocale`, `matchLocale` and detection from a cookie, `preferred` or `Accept-Language` read `_` as `-`, as a Unicode locale identifier allows (UTS #35): `th_TH` is `th-TH`, and `FR_ca` matches `fr`. `isValidLocale` and a path's locale segment stay strict (`/en_US` is a page).

  Behaviour change: `getSeoMetadata` writes `og:locale` as Open Graph's `language_TERRITORY`. A locale without a region gets its likely territory: `en` → `en_US`, `th` → `th_TH`, `zh-Hant` → `zh_TW`. Arabic is `ar_AR`, as Open Graph's locale list names it. An undetermined `und` gets no territory.

  `getLocaleName` names a regional Chinese locale by its script when CLDR has a name for that form and the region is the script's own: `zh-CN` is `简体中文`, and `zh-TW` is `繁體中文`. `zh-HK` and `zh-SG` keep their region, and every other language keeps the name `Intl.DisplayNames` gives it (`az-IR`, `kk-CN`).

- 426dc43: `routes.localizeHref(href, locale, params?)` gives the href for a link: an outside link, one that starts with `http://`, `https://`, `mailto:` or `tel:`, is returned as it is, and any other href is localized as `withLocale.unsafe` does (`/courses` → `/th/courses`; `javascript:` and `//host` become paths). It is for link lists that mix the site's pages and other sites. Its output can be another site, so a redirect built from a visitor's input still goes through `withLocale` or `withLocale.unsafe`, which always return a path on this site.

  Behaviour change: `localizeHref` is a new required member of the `LocalizedRouteHelpers` interface, so a hand-written object typed as it no longer compiles. Route helpers from `defineLocalizedRoutes` (and `createNextIntl`'s `routes`) have it; add it to a hand-written one.

- b1a46fc: `pathLocale(pathname, { locales, basePath })` from `@typedintl/core/seo`: the locale a pathname's first segment after the base path names, read as the server's routing reads it (ignoring case, escapes of unreserved characters decoded, an alias tag as the tag it stands for: `/iw` is `he`), or `undefined`. It is browser-safe and small (under 0.5 KB gzip alone): no route table, no server code.
- fb8cbc5: `typedintl compile` is gone, with everything that only served it. It wrote a module of precompiled ICU messages, a generated file to keep in sync. The runtime parser formats just as fast, so the module saved nothing at runtime.

  Behaviour change: `typedintl compile` now exits 2 and says it was removed. The `compileOut` config key, `compileProject` (and its `CompileOptions`, `CompileResult`, `CompileError` and `CompiledFile` types) from `@typedintl/cli`, and `createICURuntimeSyntax` with `ICURuntimeSyntaxOptions` from `@typedintl/core/syntax/icu/runtime` are removed. A config that still sets `compileOut` fails to load with an error that says to delete it. To upgrade, delete the generated module (`src/i18n/icu.compiled.ts` by default), the `compile` and `compile --check` steps, and `compileOut`. Then pass `icuSyntax` from `@typedintl/core/syntax/icu` where you passed `createICURuntimeSyntax({ compiled })`. The Vite and Next.js plugins still precompile catalogs at build time and keep the parser out of the browser bundle. `@typedintl/core/syntax/icu/runtime` stays as the registry their catalog modules import (`registerCompiled`, `hasCompiled`), so it is now smaller.

- de6eb87: Route words, and tests that listen to the app's own instance:

  - A TanStack route whose path leaves out an optional locale param (`{-$locale}`, `{-$lang}`) loads its reads in the default locale. It used to load them in the active locale, which on a client navigation is still the locale of the page before it, so a link from `/th/billing` to `/billing` loaded Thai words for a page that renders in the default locale. A locale param that is there, the router context's `locale` and the request's locale still come first.
  - A root or pathless route's `loader` gets no matches from the router: it now loads in the locale of the page its `beforeLoad` ran for, so a root loader on a bare path no longer uses the active locale. Only the browser remembers that page; on a server such a loader reads the request's locale.
  - In the browser, a TanStack route's `beforeLoad` starts the words its components use in the route's locale (it used the active one, so a link to another locale's page loaded them twice), and the `loader`'s result waits for them; a route without a `loader` gets one. The loader itself starts at once, so its data loads beside the words, and a loader that redirects or throws does so without waiting. The page renders once the words are here, as the router waits for the component's code: a route with `ssr: false`, a client navigation and an app without a server no longer show a fallback while words load, and a loader that only preloaded the page's namespaces can go. The words are every namespace the route module's static imports reach outside its route code, also one a dialog shows later; a namespace behind a dynamic `import()` is not waited for. Nothing changes on a server.
  - New `relayMisses` from `@typedintl/core` and `watchMisses(listener)` from `@typedintl/core/testing`. An app builds its instance with `onMissing: relayMisses` outside production, and a test set-up hears its misses with `watchMisses(recorder.onMissing)`, also when the instance was built first. One watcher listens at a time, the newest still in place; the function `watchMisses` returns takes its watcher away, in whatever order the watchers leave.
  - New `createEchoI18n(i18n, { namespaces, onMissing })` from `@typedintl/core/testing`: the app's `i18n` again (same locales, fallback, syntax and time zone) with every message read as its key, the given namespaces loaded in every locale. Bind hooks to it with `createReactI18n`.

- 47e611f: The config types in `@typedintl/core/config` know the rules and options new in this release: the rule ids of `typedintl check`, the custom-rule types `CustomCheckRule`, `CheckMessage` and `CheckFinding`, and `LanguageFileFormOptions` for `["error", { wordsOnly: true }]`. `ParamFreeKeyOf<typeof ns, "section">` gives the param-free keys under one section, relative to it.
- b1f5722: Runtime safety nets for data TypeScript can't vouch for. New public API: the `strictParams` option, the `ParamKind` and `StrictParams` types, `SyntaxAdapter.paramKinds`, and the `invalid-param` reason.

  Outside production, `createIntl` checks each param against what its message needs, and flags only values that render wrong: a missing param, `null` or `undefined`; anything but a number, bigint or numeric string for `plural`, `selectordinal` and `number`; anything but a valid `Date`, a number or a date string for `date` and `time`; an object or function where text goes. A bad value still renders as before, is reported to `onMissing` with `reason: "invalid-param"` (with `param` and `expected`) or `"missing-params"`, and warns once per message. `strictParams` is `"warn"` by default, `"throw"` or `false`; `createTestIntl` defaults to `"throw"`. Production builds drop the check whole. The Vite plugin and `withTypedintl` (Next.js, through `compiler.define`) define `__TYPEDINTL_DEV__` on their dev servers, so the check also runs in the browser there.

  When an app sets no `missing`, a message no language has now renders `""` in production (`NODE_ENV=production`) instead of its key. The main language's text is still used when it has the message, `onMissing` still hears every miss, and development keeps the key. An app that sets `missing` keeps what it set; a `missing` function that throws answers what the default would (`""` in production, the key elsewhere). Production must say it is production: set `NODE_ENV=production` or have your bundler replace `process.env.NODE_ENV` (watch unbundled Cloudflare Workers with `nodejs_compat`, and Bun). Where there is no `process` and nothing replaced `process.env.NODE_ENV` (it is read as written, so bundlers do), or reading it throws (Deno without `--allow-env`), the default `missing` counts as production and renders `""`, the same rule form errors follow, so a browser bundle and the server it hydrates from agree. The server's `NODE_ENV` must match the client build's, or hydration fails on a miss.

  Behaviour change: `MissingTranslationEvent["reason"]` has a new member, `"invalid-param"`: an exhaustive `switch` over it no longer compiles until it handles the new case.

  Behaviour change: outside production, `onMissing` and `createTestIntl().missing` receive new events: `invalid-param`, and `missing-params` from the simple and i18next syntaxes too. Code that counts or asserts these events sees more.

  Behaviour change: outside production, a bad param logs a new `console.warn` (once per message), and in tests `createTestIntl` throws on one. Pass `strictParams: "warn"` or `false` to keep a test that passes bad params on purpose.

  Behaviour change: in production, a miss with no `missing` set renders `""`, not the key.

  Behaviour change: Deno without `--allow-env` now runs as production for typedintl's development warnings (they threw) and for the default `missing` (`""` for a miss).

  Behaviour change: the development warnings for two loaded versions (React provider) and for `formatMessage` share the param check's guard: they show in a Vite dev browser, and never in Deno.

- 8984a75: Server words with no code in the app.

  - `serverWords` takes `"auto"`, the new default. A build for Cloudflare Workers (an environment that resolves the `workerd` condition, as `@cloudflare/vite-plugin` sets it) holds no words when its Wrangler config names a static assets binding, or when there is no Wrangler config (then `ASSETS`). The Worker reads each words file from that binding once per isolate, when a request first needs it. It looks under the path of Vite's `base`, and at the root when the file isn't there (where the Cloudflare plugin stores the client build). Nothing to write in the Worker's entry.
  - The Worker imports `cloudflare:workers` only when it reads a file and the app set no reader, so a built Worker still loads in Node with a `readWordsWith(...)` of the app's own. That reader always wins.
  - The build fails when the config `@cloudflare/vite-plugin` resolved (`wrangler.json`) names another assets binding, or none. Every other server build (Node) keeps its words as code, as before. So does a Worker whose config names no binding, or whose `base` is a full URL, with a warning.
  - On Vite 7 and later, when a server environment reads the client's words files, the client is built just before it, once, even under a builder that builds the Worker first (`@cloudflare/vite-plugin`'s). Other plugins' `buildApp` steps, such as Nitro's, which empties its output folder, run first. Vite 6 has no `buildApp` hook: build the client first there.
  - A server build that read the client build fails when a file it reads or hints, in any locale, is missing from the client's output folder (or from below its base path there). The message names each file, its locale and namespaces, and the cause.
  - With a relative `base`, or an `experimental.renderBuiltUrl` that decides URLs at run time, the server keeps its preload hints: `namespacePreloadLinks(set, { code, locale })` hints each file under the URL of the page's own code chunks. A file that `renderBuiltUrl` names by URL is hinted at that URL. Before, these builds gave no hints and warned.

  Behaviour change: `serverWords` defaults to `"auto"`, where 0.5.0 defaulted to `"bundled"`. A build for Cloudflare Workers now holds no words in its code and reads them from its static assets binding; set `serverWords: "bundled"` to keep them as code. Node builds are unchanged.

  Behaviour change: `serverWords: "client"` with no client build to read now fails the build. Before, it kept its words as code with a warning.

### Patch Changes

- 65be5f4: Behaviour change: a degraded problem (a required param missing or of the wrong type) now shows its code's own message when the missing or invalid params don't change it, for example a message `{reason, select, quota {…} other {This room is fixed.}}` renders its `other` case. A message that prints the param, or picks different cases for it, still falls back to the title or the generic copy, and `invalid-params` is still reported. The message that shows reports a miss as any render does (one served from the fallback locale reports it once); the renders that only test it report nothing. This applies to `message()`, `present()`, field errors and `toFormErrors()`.
- 50ad5ce: Locale routing reads a percent-encoded path as the URL it is. Escapes of unreserved characters are decoded before the locale segment, the base path, `ignoredPaths` and the file rule are matched (RFC 3986: `/%74h/x` is `/th/x`, `/%61pi/x` is `/api/x`), in `resolveLocaleRoute`, `detectLocale`, `createLocaleMiddleware`, the Hono and TanStack Start middleware, the Next proxy and the route helpers' `match`, `withoutLocale` and `withLocale`. An encoded `%2F` is never decoded into a separator, and only unreserved escapes are decoded, so no other character can lower-case into a locale (`/u%E2%84%AA/x`, with the Kelvin sign, names no locale). An explicit `pathname` option with a dot segment (`..`, `%2e%2e`) is resolved as a request's path is, so decoding never makes a literal `..`; any other explicit `pathname` is read as written.

  Behaviour change: with `redirect`, a page whose locale segment (or base path) is spelled with escapes is redirected (`308`) to its plain spelling: `/%65n/%6fverview` → `/en/overview`, with `Cache-Control: private` so no shared cache keeps a redirect for a spelling it may key apart. The Next proxy decodes the rest of such a path too, as the server middleware does. In 0.5.0 it named no locale and was redirected to `/en/%65n/%6fverview`. An encoded path under `ignoredPaths` is now left alone, and a function `ignoredPaths` gets the decoded path.

- a39efbc: `t()` is faster, with the same output. A translator keeps the locale and message it found for each key until the locale or a catalog changes, so a repeated call skips the lookup, and a message with nothing to format is returned as written (5 to 7 times faster on plain, nested and fallback keys), also when switching between two locales. ICU messages are formatted from their parsed form without building a list of parts first, with plain arguments read directly (about 1.8 times faster for arguments, plural, select and rich text), and the default syntax finds a message's `{name}` placeholders once (about 2.5 times faster). `createIntl` does less when it starts, and the views of one locale (time zones) share what `t()` keeps per key, scoped translators included, which also fixes a memory leak with many views. The core grows by about 580 B gzipped and the ICU syntax by about 150 to 190 B.

  `t()` keeps what it found for up to 8,192 keys in one scope (4,096 before, after which it dropped them all at once and each call took about 110 ns instead of 40 ns), and still holds a bounded amount.

  Behaviour change: a catalog changed in place after it was handed to `createIntl` is no longer read live. `t()` keeps what it found for each key (found, changed or missing) until a load changes a catalog, so a key added, changed or deleted in place stays as `t()` first saw it, and `t.has()` can disagree with `t()` in either direction (a nested key whose lookup was cached before the change, for one). 0.5.0 read flat keys as they were at each call. Give a changed catalog to a load (`loadNamespace`, a `load` function) instead of changing the object.

- 64c1152: `@typedintl/core/internal` is the runtime the CLI and the build plugins import. It is not part of the public API and may change in any release: do not import it.

  The locale cookie's setup check in `defineI18n({ persist: { storage: "cookie" } })` runs in development only on the client, so production bundles are about 220 B (gzip) smaller. The server's cookie presets still check in every build.

- 1bad1a3: Under Vitest, `loadWithWords` no longer hangs in jsdom when no locale has been chosen. The words an `import()` reaches wait for the page's locale, so a test that rendered no provider and never called `setLocale` waited forever (a 0.5.0 regression, which came with the lazy-chunk preloads under Vitest). Under Vitest, a caller that waits for the words now gets them in the active locale (the default when nothing set one), and the page's locale still loads once it is known. Real browsers are unchanged: they still wait for the page's locale, so a visitor of another locale never downloads the default locale's words first.
- 7df0f81: A render in a new locale no longer waits when that locale's words have loaded already. `<IntlProvider locale>` starts the loads of a switch when it renders in another locale, and a render does not join those loads for namespaces that are complete, so the tree does not suspend and show the Suspense fallback (or, in a transition, keep the earlier locale's text) until the next tick (in a test, until an awaited `act`). A render and a route's reads wait only for a load that brings words still missing, so a failed reload of loaded words does not reach an error boundary either. A render that suspended on a load still replays with the same promise until its words can be read. A namespace now counts as complete only once its words are merged: a render that comes between the end of an import another path started (`i18n.preload`, `intl.loadNamespace`) and the merge waits for it, and no longer reads the earlier locale's words for one render.
- 013a918: A `t.map(key, cb)` item is never a thenable. Its formatter for a field named `then` made the item callable as a promise, so an `async` callback that returned the item (`Promise.all(t.map("steps", async (item) => item))`) never settled. Behaviour change: the field is now left out of the item and of its type, as `messagesOf` already leaves out `then`: read it with `t("steps.0.then")`. Loaded catalogs and namespaces with a `then` key were never affected, since a key holds a string or an object and a promise adopts only a callable `then`; tests now cover them.
- 013a918: Two copies of `@typedintl/core` in one app now share one React context, so `useTranslations()` from one copy finds the `<IntlProvider>` of the other instead of failing with no provider. The context lives under a global `Symbol.for` key, like the namespace symbols. Copies that use different copies of React keep their own context, since a context works only with the React that made it. In development, two different versions of `@typedintl/core` log a warning, since their provider and hooks may not agree: install one version. An app that put `@typedintl/core` in Vite's `resolve.dedupe` (or a bundler alias) only to share the context can remove that entry.
- 4bbcb9a: - `formatDateRange` writes the hours of a time range or date-time range with the padding the same options give a single time: Thai, Spanish and Japanese interval patterns dropped it (`0:00–1:00` for `00:00`). The padding digit is the numbering system's own (`۰` in Persian). A range under `hour: "numeric"` in English is unchanged; with `hour: "2-digit"` it now reads `12:00 – 01:00 AM`, as its single time does.
  - `formatDateRange` with `timeZoneName` (and a time in the format) labels each end with its own time zone name when the offset differs between the ends (a daylight-saving change: `1:00 AM EST – 4:00 AM EDT`); a time-only range over days keeps the dates Intl adds, where it had put one label on both.
  - `rangeSeparator(format, separator?)` in `@typedintl/core/intl` returns the mark a `Intl.NumberFormat` or `Intl.DateTimeFormat` writes between a range's ends (`–`, Japanese `～`, Korean `~`, without a word every end opens or closes with), for joining two ends formatted apart. It takes the `separator` option of `joinRange`.

  Behaviour change: a time range with `hour: "2-digit"` (Thai, Spanish, Japanese, and English `12:00 – 01:00 AM`) is padded as its single time is, and a range across a daylight-saving change with `timeZoneName` has two labels.

- b1a46fc: Behaviour change: the route helpers read hrefs as a page does.

  - `withoutLocale` keeps an absolute `http(s)` URL's origin (`https://x.test/th/c?a` → `https://x.test/c?a`). Before, the URL was read as a path. So its output can now be another site: send a redirect to `withLocale(...)`, which always returns a path on this site, never to `withoutLocale` of a URL a visitor gave. Only an input that starts with `http://` or `https://` itself is a URL (`ht\ttps://…` and ` https://…` stay paths), and any other scheme is still a path.
  - `withoutLocale` returns an empty href, or a `?query` or `#hash` alone, as it is. These stay relative to the page instead of becoming `/`.
  - A run of slashes inside a path collapses to one in `withLocale`, `withoutLocale` and `match` (`/a//b` → `/a/b`), as the server's locale redirect already did.

- b693089: A route's code outside components now finds its words loaded, with no preload to write. The Vite plugin follows the imports of a TanStack Router or Start route's `beforeLoad`, `loader`, `head`, `scripts` and `headers`, and of a React Router route module's loaders, actions and `meta` (not their components, which `useTranslations` already waits for), and loads the namespaces they reach before that code runs. On TanStack, `beforeLoad` starts them all and each option waits for its own, in the route's locale (its `$locale` or `$lang` param, else the router context's `locale`, else the request's), recorded on the request's namespace set so the page sends them. On React Router, each loader and action waits for them, and in the browser they also start as the module evaluates. Under Vitest, they load as each route module is imported, so a test can call `head()` or `meta()` directly. `TYPEDINTL_DEBUG_ROUTES=1` logs each route's reads. Before, those reads rendered their keys until something else loaded the words.

  A route's reads follow the exports it imports. `import { siteHead } from "./head"` in a route's `head`, `loader` or `beforeLoad` (or a React Router loader or `meta`) loads the namespaces `siteHead` reaches, through the functions and modules it calls, and not those of the module's other exports. The words a route's component uses, which start with the route, are worked out the same way. Code a module runs as it is imported, and the code each module it imports runs, counts for every export of it, as does an import another Vite plugin adds to the module (its served or built code is compared with its source). A module that cannot be read by name counts whole: a namespace import, a side-effect import, an `import()`, a file that is not JavaScript or TypeScript, a module using `import.meta.glob`, or an export the plugin cannot find. Code that reaches words in a way the plugin cannot follow by name (a function handed around through a registry) keeps loading them itself (`await intl.loadNamespace(...)`).

  Nothing changes for an app that already preloads: those calls keep working, and loading twice costs nothing. The runtime the plugin's code calls (`routeReads`, `withReads`, `readsLoaded` from `@typedintl/core/internal`) is internal, not for hand-written code.

- bb5de67: Locale negotiation no longer gives Simplified Chinese to a Traditional Chinese reader. Browsers send `zh-TW,zh;q=0.9`, and the bare `zh` they add matched a `zh-CN` locale. A bare language now reads in the script of an earlier tag of the same language, so `zh-TW, zh` (or `zh-HK, zh`, `zh-Hant, zh`) picks a Traditional Chinese locale (`zh-TW`, `zh-HK` or `zh-Hant`) when the app has one, and otherwise moves on to the next language or the default, never to `zh-CN`. The same goes for any language written in more than one script (`sr-Latn, sr` never picks Cyrillic `sr`). `matchLocale`, `detectLocale` (`Accept-Language`) and `ready()` (`navigator.languages`) agree on it, and the vectors they are tested against are plain JSON another service can run.

  Behaviour change: an app whose only Chinese locale is `zh` (or `zh-CN`) now serves its default locale, not `zh`, to a visitor whose browser sends `zh-TW,zh` or `zh-HK,zh`. Add a Traditional Chinese locale (`zh-TW` or `zh-Hant`) to serve those visitors Chinese. The same holds for every language written in more than one script: `sr-ME,sr`, `az-IR,az` and `zh-MO,zh` matched the bare language `sr`, `az` or `zh` in 0.5.0 and now fall to the default locale unless the app has a locale for the script of the first tag.

## 0.5.0

### Minor Changes

- c15ca44: `createUseLocaleMock` also takes a function that answers the locale: `createUseLocaleMock<Locale>(() => state.locale)`. A test can change the locale while it runs, with no getter around the mock, for the unbound `useLocale` and for a bound hook alike. The mock calls the function each time the hook is called, and `setLocale` stays the same function between renders. The form with a locale, and the getter form, work as before.
- 485d57b: `@typedintl/core` exports `ParamFreeKeyOf<typeof checkout>`: the keys of a namespace (or of a catalog's words) whose message needs no params, the ones `t(key)` takes with no second argument. Use it to type a prop that names a message, such as `labelKey`, instead of writing the type by hand. A message with a placeholder or a tag is left out. Params are read by the registered syntax; a second argument names another one.
- 936090b: An app's client build with the Vite plugin now writes the words of its namespaces as data, not code: one JSON file per locale for the namespaces a page uses (`assets/typedintl-<locale>-<group>.json`), which the browser fetches. A namespace's definition in the entry is its id and that one file name, with no `import()` per locale, so the entry shrinks: in an app of 20 namespaces in 12 locales it is about 2.4 KB gzip smaller, and the definitions cost about 290 B instead of 3.2 KB. A words file stores each message's text once. Words that are more than plain data (a language file that imports from the app, or holds a value JSON cannot) stay code, as before. Library builds, development, Vitest, Next.js and the Node register hook are unchanged.

  New option `typedintl({ serverWords: "client" })`: the server build holds no words either. It reads the client build's words files when a request first needs them, through a reader the app sets once at startup with `readWordsWith(...)` from `@typedintl/core/namespace`: `wordsFromAssets(env.ASSETS)` on Cloudflare Workers (or any function from a URL to a `Response`), `wordsFromDirectory("dist/client")` in Node. Each file is read once per process or isolate, requests that wait for the same file share one read, and a failed read is tried again. Use it for a server with a size or module limit: a Worker's script then carries code only, and a deploy holds each language's words once. The default, `"bundled"`, keeps the words in the server's code, since the server must be able to reach the client's files at run time. A namespace that no client code imports stays in the server's code.

  Breaking changes:

  - `namespacePreloadLinks` returns `{ rel: "preload", as: "fetch", crossOrigin: "anonymous", href }` for a words file (`{ rel: "modulepreload", href }` only for words that stayed code). Spread each link onto the element: `<link key={link.href} {...link} />`. A `<link>` written with `rel` and `href` alone would preload the file without the browser reusing it.
  - The client build no longer writes `.vite/typedintl-namespace-chunks.json` into its output folder, so the map of the build is not served. The server build gets it in memory (one build of both environments) or from Vite's cache folder (`node_modules/.vite/typedintl/`), which a server built by a separate command reads with `clientOutDir` as before. Build the client before the server on the same machine.
  - Words chunks named `typedintl-<locale>-<hash>.js` are gone for plain-data words; anything that matched those file names (cache rules, bundle checks) should match `typedintl-*.json`. The files are named like any hashed asset (`typedintl-<locale>-<hash>.json`), so a cache rule for `<name>-<hash>.<ext>` covers them: serve them with the same long cache lifetime as the chunks.
  - A page's Content Security Policy must allow `fetch` of its own assets (`connect-src 'self'`, or the CDN the assets are on), which the words now use in place of a script import.

### Patch Changes

- 80a9ee3: `typedintl check` now reports a language file whose main-language file is gone, as the new `orphan-language-file` error. Before, a file such as `locales/promo/th.ts` (`satisfies TranslationOf<typeof promo>`) passed the check after `locales/promo/en.ts` was deleted or renamed, though nothing loads or checks its words: only `tsc` caught it. The rule can be set in `rules` like any other (the config's rule names include it).
- 76c2841: The README now shows how Node tooling (a build script, a test helper) reads one namespace's words in one locale without writing its own parser: `defaultWords(namespace)` for the main language, and `import()` of any other language's file, whose default export is a plain object. A test checks it in plain Node with a `.ts` and a JSON file.

## 0.4.2

### Patch Changes

- aa65ece: In tests that render through `act` with fake timers, a component that reads translations and uses a transition or a deferred value (`useDeferredValue`) could stop updating after a few renders. `useTranslations` passed a settled promise to React's `use()` on every render, and under `act` React then held back the rest of a render cut short by time slicing. A loaded namespace now passes nothing to `use()`; `use()` only waits for a namespace that is loading. Browsers were not affected.

## 0.4.1

### Patch Changes

- d10b322: `bundledWords(ns)` from `@typedintl/core/namespace` reads a namespace's words in every language, synchronously and with no i18n instance: for an error page outside the provider, a chunk that failed to load, or a `missing` callback. The namespace's main-language file opts in with `defineMessages({ ... }, { bundled: true })`; the Vite plugin, `withTypedintl` and the Node register hook then build every language's words into the code that imports it, in one copy, with no words chunk, preload or payload of its own, and it counts as loaded in every locale. Every importer ships every language, so keep such namespaces small. The words are frozen, and a language file with no words in its default export throws, naming the namespace and the language, rather than show the main language. In an import cycle (a language file that imports a module that reads the namespace) the error says so.

  `typedintl check` counts `bundledWords(ns)` as a use of the whole namespace, and reports `defineMessages` options that are not a literal `{ bundled: true }`. `typedintl migrate --to namespaces` turns a record of language files imported by path (`{ en, th }`) into it, without the type written on the record, and lists a file that reads them another way, left as it was.

- d10b322: The "started loading during render" warning is for the browser only. A server render has nothing to start a namespace ahead, so waiting for its words there is the normal way, and the warning fired for correct code. A custom `onRenderLoad` still hears both.
- d10b322: `createUseLocaleMock` fits the hook it stands in for, `useLocale<TLocale>()` of `@typedintl/core/providers/react` and `/next` included, so it goes into a typed `vi.mock(import("@typedintl/core/providers/react"), …)` factory with no cast. Before, only a bound hook took it. A bound hook's locales are still read from the place the mock goes, `onChange` included, and a mock of other locales is refused there. Elsewhere its locale is checked against the registered locales; an app that augments no `Register` names its own, `createUseLocaleMock<Locale>("en")`.

  A test that changes the mocked locale while it runs reads it in a getter, `get useLocale() { return createUseLocaleMock<Locale>(state.locale); }`, which the README now shows. A wrapper function, `useLocale: () => createUseLocaleMock<Locale>(state.locale)()`, fits a bound hook, as in 0.4.0; it does not fit the unbound one, as it did not in 0.4.0 either.

- d10b322: The translation mocks read keys relative to what a call names, as the README says: `useTranslations(checkout, "payment.card")("expired")` and `t.scope(checkout, "payment.card")("expired")` echo `expired`, where they echoed `payment.card.expired`. Fixture `messages` and `has` follow the same path, so a fixture for that call is keyed `expired`. A test that mocked `useTranslations("pages.checkout.payment")` passes unedited once `typedintl migrate --to namespaces` has turned it into `useTranslations(checkout, "payment")`. String scopes (`t.scope("form")`) keep their prefix.

## 0.4.0

### Minor Changes

- 9684408: A namespace is its catalog module, imported by a name that holds no language. A package maps its namespaces once in `package.json`: `"imports": { "#locales/*": "./src/locales/*/en.ts" }` (the config's `catalogs` pattern with the default locale), and code imports and passes the value: `import checkout from "#locales/checkout"`, then `useTranslations(checkout)`, `useTranslations(checkout, "payment")`, `t.scope(checkout)`, `t.scope(checkout, "payment")`, `await intl.loadNamespace(checkout)`, `formErrors(checkout)` or `formErrors(checkout, "payment")`, `bindErrors(registry, { namespace: errors })`, `getTranslations(checkout)` (Next.js). A workspace package that shares its namespaces also exports `"./locales/*"` with the same target, so an app writes `import button from "@acme/ui/locales/button"`. Types come from the import alone: no catalog index, no catalog type, no generated file. The main language's file (the config's default locale) default-exports `defineMessages({ ... })` (no `as const`) and is checked by nothing; each other language's file default-exports its words as a plain object, checked against it in the same statement: `export default { ... } satisfies TranslationOf<typeof checkout>`, with `import type checkout from "#locales/checkout"`. `TranslationOf` asks for the same keys and, in each message, each top-level placeholder of the main language's message by its whole name (`{name}` or `{name, ...`, with or without a space inside the braces: `{ name }`) and each tag with its end (`<link>...</link>`, `<br/>`); ICU branch text is free. It is the first gate, as you type: what only parsing the translation finds (a placeholder the main language lacks, an escaped `'{name}'`, one written only inside a branch) is left to `typedintl check` (`icu-parity`), the full one. Leaving `defineMessages` out of the other languages keeps type-checking close to a whole-catalog app's: for 564 namespaces in 12 languages, TypeScript 7 checks about 18% slower than with 0.3's catalogs (TypeScript 5.9 about 30%), against about 50% (80%) slower when every file called it. An app opts in with `defineI18n({ config, load: namespaces() })` from `@typedintl/core/namespace`, so an app with a whole catalog does not bundle the runtime.

  - The `typedintl()` Vite plugin resolves each import of a default-locale catalog module to a handle that loads the namespace per locale, in a build, under `vite dev` and under Vitest alike (it resolves only imports whose last segment can name a namespace, so every other import is resolved once), hoists a lazy route's namespaces beside its `import()`, groups each route's words into one chunk per locale (a Rolldown `codeSplitting` group on Vite 8, whose chunks carry their own copy of the Rolldown helper that hands over their namespaces, so a words import preloads nothing else and the entry keeps no table of preload URLs; `manualChunks` on Vite 6 and 7; library builds are not grouped), updates a namespace in place when its file changes in development, and writes a chunk map into the build output (`.vite/typedintl-namespace-chunks.json`). `namespacePreloadLinks(set, { code: routeChunks(router), locale })` from `@typedintl/core/namespace/chunks` renders hints for a route's chunks on a cold server's first request too. Workspace packages with their own config are resolved and named by their own config.
  - `withTypedintl` does the same resolution under webpack and Turbopack (Next 16), and `node --import @typedintl/cli/register` under plain Node. Without any of them, a handle carries the default locale's words.
  - `typedintl check` follows the imports (through `package.json` `imports` and `exports`), with new rules: `indirect-namespace` (a namespace argument that is not a default import of a catalog module), `unused-namespace`, `namespace-member-read` (`checkout.title` off a handle), `locale-imports-entry` (the `#locales/*` entry is missing, points at another locale, or does not follow the catalogs pattern; a shared package lacks its `./locales/*` export), `language-file-import` (code imports a language file by its path) and `language-file-form` (a language file departs from its form; after a change of the default locale it names the files to swap). It never rewrites a file.
  - `typedintl migrate --to namespaces` moves an app or a workspace over with no hand edits, and a second run changes nothing: it writes the `#locales/*` entry (and a shared package's `./locales/*` export), imports each namespace by name from call sites that named it as a string or imported a language file by its path, gives every language file its form (JSON catalogs become `.ts`, and the forms swap after a change of the default locale), sets `defineI18n` to `load: namespaces()`, rewrites `ignoreUnused` patterns to package-qualified ids, and removes config keys and bundler word grouping that no longer apply. What it cannot convert (a namespace chosen at run time, `msg("ns.key")`, `<T id="ns.key">`, a whole-catalog type) it reports with its file and line. Apps with a whole catalog are left as they are.

  Breaking: `@typedintl/core/split` (`splitNamespaces`, `splitCatalog`, `splitCatalogByNamespace`) and `@typedintl/core/split/chunks` are replaced by `@typedintl/core/namespace` and `@typedintl/core/namespace/chunks`; string namespaces only remain for whole-catalog apps. The config's `catalogTypes`, a `catalogs` entry's `mount` and `namespaces`, the Vite plugin's `freezeCatalogs` and `@typedintl/cli/vite/client` are removed. The TanStack Start provider's `onUnpreloaded` no longer warns by default.

### Patch Changes

- fa5964b: Namespaces: runtime and build fixes.

  - `t.scope(namespace)` on a translator that is already scoped (`useTranslations(page).scope(common)`, `t.scope(page, "card").scope(common)`) reads that namespace's words, as its type says; a string name stays relative to the scope.
  - Words chunks hold words only. A compiled words module imports nothing, so no runtime code is pulled into the first words chunk and the entry does not load every locale's words chunk to reach it. On Vite 6 and 7 (`manualChunks`), a words module whose code still imports something (one the plugin did not compile to plain words) has those imports put in a `typedintl-runtime` chunk instead of the first words chunk.
  - On Vite 8, a words chunk that groups several namespaces carries its own copy of the Rolldown helper that hands them over, instead of importing it from a chunk of its own. A words import then preloads nothing but its chunk, and the entry drops its table of preload URLs (`__vite__mapDeps`, ~760 B gzip): an app's entry is back at or under 0.3.1's size on Vite 6, 7 and 8. Each such chunk is ~200 B (gzip) larger, loaded lazily with the words. Group chunk names carry a 6-digit hash.
  - Hoisting is the same on every build: a lazy route whose module graph reaches another module with its own `import()` (two pages that import each other lazily) now preloads that route's namespaces too. Each module's imports are read once per build, and a namespace's pages once per output, whatever its number of locales.
  - Loading many namespaces costs time linear in their number: each load copied the locale's whole top level, so hydrating 4000 namespaces took ~1.1 s; it now takes ~16 ms. A catalog an app hands over is still never changed.
  - A namespace's `t` (`await intl.loadNamespace(checkout)`, `useTranslations(checkout)`, `t.scope("settings")`) finds a message with one lookup, as a whole catalog's `t` does: each call joined the key with the namespace's id, then looked the joined key up through the catalog's memo of dotted paths, which made `t("title")` about twice as slow as on a whole catalog. A joined key now keeps the value it found in the active locale and one fallback until a load changes the catalogs (about 0.13 kB gzip in every bundle with `createIntl`).
  - A `namespaces()` instance nothing holds is garbage-collected (a test's, a server module evaluated again in development) and stops receiving loads.
  - In the browser, a locale switch to a locale that lacks some words of a mounted namespace loads the fallback's words before switching, so the first render shows no key.
  - In development, a namespace that has only its default locale's words (its import was not compiled by the bundler plugin or `--import @typedintl/cli/register`) warns once when another locale asks for it, instead of rendering the default locale silently.
  - `withTypedintl`'s importer loader reads a catalog module again only when it changed (not once per importing file), and on Windows no longer lists every catalog again for each importer.
  - `Namespace<T>` can only be made by `defineMessages` (or the plugins), not by an object of its shape.
  - In development the Vite plugin restarts the dev server only when the config's text changed, not on every change event for its file.
  - `useTranslations` calls React's `use()` on every render, so a suspending first render no longer logs React's hook-order errors.
  - A lazy route preloaded in a sparse regional locale (`de-CH` with no file for the route's namespace) loads its parent (`de`) alone, as a render does, not the default locale too.
  - A locale switch through the URL (a controlled locale) starts the new locale's words before the render.
  - New: `formErrors(namespace, subtree)`; `defaultWords(namespace)`, a synchronous read of the default locale's words (when the handle carries them, or once loaded); `loadWithWords(() => import(...))`, which resolves once the module and the namespaces hoisted beside it have loaded; `namespacePreloadLinks(set, { routes, locale })`, usable in a TanStack Start route's `head()`; `echoNamespaces()` and handle-aware `createTranslationMock` / `createUseTranslationsMock` in `@typedintl/core/testing`.
  - In development, loaded words are frozen, and the runtime warns when a word is read before its namespace loaded, when `preload(locale)` names no namespaces, and once when a missing key downloads a fallback locale's whole namespace.
  - Production bundles keep none of the code behind development warnings and checks (a namespace loading during render, a `bindErrors` namespace that differs from `config.errors.namespace`, `load` locales missing from `config.locales`): `namespaces()` with `defineI18n` is ~175 B smaller (gzip).

- 7118963: Next.js: the words of Client Components come with the route, in `next dev` as in a build.

  - `withTypedintl` wraps each App Router route segment (`page`, `layout`, `template`, `default`) whose Client Components import namespaces, with webpack and Turbopack alike. The segment's RSC payload then carries those namespaces' words in the request's locale (the request scope's, else the route's `[locale]` param; no other param is read) and their precompiled ICU messages, less the namespaces a layout or template around it, at or below the `[locale]` segment, sends already (those render with it whenever its locale changes, and before it). The browser renders with them before hydration and after a client navigation, with no request for words after the route's code. Before, nothing told the browser what a page needed, so each namespace started loading only when a Client Component rendered: during hydration on a first load, and once the route's code had run on a navigation. `next dev` warned "started loading during render" for each one. A build did the same without the warning (the warning is for development only), and its navigations hid the order because the route's code was prefetched.
  - A render that suspended on a namespace, and whose words arrived within the same tick, no longer logs React's "uncached promise" error when React replays it.
  - With `precompile: "client"` (the server keeps the ICU parser, the browser has none), the server parses the ICU messages of the words a route sends and sends them compiled, so those namespaces come with the route too instead of loading in the browser.
  - `withTypedintl` warns when an app with namespace modules runs Turbopack on Next.js 15, which has no rule conditions: every locale renders the default locale's words there, and a build said nothing. Webpack on Next.js 15 is unaffected.

## 0.3.1

### Patch Changes

- 8772dd1: The CLI now checks every package matched by quoted pnpm workspace globs, including brace patterns in inline lists.

  Split catalogs now retry failed base loads and keep fallback translations for literal keys such as `step_one` during hydration. Large catalogs index nested namespaces to speed up the first request. A throwing TanStack Start `onUnpreloaded` callback is reported on the server (`reportError`, else `console.error`) instead of becoming an unhandled rejection, and the browser still receives the rendered namespaces.

  Formatter caches respect eviction even with reused options. The cached Intl getters no longer share a formatter between options that differ only in inherited, non-enumerable or object-valued fields, and reading a cached `undefined` refreshes its recency.

## 0.3.0

### Minor Changes

- b05e16d: `NamespaceSet.isLoaded(locale, namespaces)` (`createNamespaceSet` from `@typedintl/core/split`) answers whether a locale's namespaces have loaded already, whoever loaded them: a `preload`, `hydrateNamespaces` or a locale switch. It loads nothing and records nothing. Use it in code that keeps its own loading state, such as a lazy module's `ready()`, so it renders at once what typedintl already holds instead of a fallback until its own load resolves.

  ```ts
  const ready = () => namespaces.isLoaded(i18n.intl.getLocale(), ["checkout"]);
  ```

  `true` means the locale's own modules for those namespaces have merged. It is `false` while a load is in flight and after one failed, and it says nothing about a fallback locale that loads on demand. A name no module holds counts as loaded (a preload of it would load nothing), and an unsupported locale never is. Without `splitNamespaces` it is `true` only once a `preload` of the locale through the same set resolved.

- b05e16d: Preload hints for a page's namespace chunks. With `splitNamespaces`, a browser used to request each namespace chunk only after the entry script ran and asked for it. The server can now name them in the page's `<head>`, so they download with the page. In a simulation with a large app at 10 Mbit/s, giving the browser the chunk URLs up front moved the arrival of the last namespace chunk from 1,879 ms to 732 ms.

  ```ts
  // vite.config.ts
  import { typedintl } from "@typedintl/cli/vite";
  export default defineConfig({ plugins: [typedintl(), tanstackStart(), react()] });

  // TanStack Start: src/routes/__root.tsx
  import { namespacePreloadLinks } from "@typedintl/core/split/chunks";

  export const Route = createRootRouteWithContext<RouterContext>()({
    // `head` runs after the route loaders, so the set holds what they preloaded.
    head: ({ match }) => ({ links: namespacePreloadLinks(match.context.namespaces) }),
  });
  ```

  - `namespacePreloadLinks(namespaces)` from the new `@typedintl/core/split/chunks` returns one `{ rel: "modulepreload", href }` per chunk of the namespaces a request preloaded (a `createNamespaceSet` set, or its `dehydrate()` output), with every chunk those import. It covers exactly the locales and namespaces the page hydrates with, fallback namespaces included.
  - The `typedintl()` Vite plugin (`@typedintl/cli/vite`) records, in the client build, which chunks hold each catalog module, and writes the record to `.vite/typedintl-namespace-chunks.json` in the client output. A server build resolves `@typedintl/core/split/chunks` to it. An app build of both environments (TanStack Start) needs no option; a server built by a separate command passes `typedintl({ clientOutDir: "dist/client" })`.
  - In the browser bundle, in development and without the plugin, `@typedintl/core/split/chunks` is a stub that returns no links: an isomorphic `head` ships neither the chunk map nor the helper.
  - `namespacePreloadLinks(chunks, namespaces)` from `@typedintl/core/split` is the same helper with a chunk map you pass, for example to change its `base` for a CDN.

  Namespaces are named as the `catalogs` of `typedintl.config` name them, so keep it in step with the pattern `splitNamespaces` reads; outside production the helper warns once when none of a locale's names match. Chunks the entry loads anyway are left out. A namespace that only loads during render is not hinted: preload it with its route. A relative `base` or `experimental.renderBuiltUrl` gives no hints, with a build warning, because the chunk URLs are not known at build time.

  Adding the plugin to an app that did not use it also turns on ICU precompilation (`precompile: false` keeps the parser).

## 0.2.1

### Patch Changes

- 33ae34c: Both packages ship their `CHANGELOG.md`, so the release notes of an installed version are in `node_modules`.
- 33ae34c: The config takes `overrides`, rule severities for the findings in some files: `overrides: [{ files: ["src/admin/**"], rules: { "hardcoded-text": "off" } }]`. `files` are globs relative to the root, matched against the source or catalog file a finding is in; the last entry that matches and names a rule wins over `rules` and `strict`. An unknown key or rule ID in an entry is an error, as in `rules`. `defineConfig` (`@typedintl/core/config`) types it.
- 33ae34c: `formatError`, `createFormErrorFormatter` and `formatConformErrors` take a list of translators, tried in order: the first that has an error's code translates it, and an error none has goes to `onUntranslated` / `untranslated`. Each error is mapped once. A form whose schema raises codes of its page's namespace and of a shared one writes `createFormErrorFormatter([t, tShared], options)` instead of asking each translator whether it holds the code (`t.has(code) ? page(issue) : shared(issue)`). New type: `FormTranslators`.
- 33ae34c: `IssueMapOptions` takes `onUntranslated({ error, code, text })`, which `formatError`, `createFormErrorFormatter` and the form helpers built on them call for an error they cannot translate: a code or encoded key the translator lacks, a plain string, or a library issue with no translation. A string it returns is shown; `undefined` leaves the error to `untranslated`. It is where to report untranslated errors, or to show a generic message. New type: `UntranslatedFormError`.
- 33ae34c: An ICU message rendered without an argument it uses (`undefined` or `null`, which only a call that bypasses the param types can pass) is reported through `onMissing` as `reason: "missing-params"` with the argument's name in the event's new `param` field. It still renders `{name}` in its place. Syntax adapters get the reporter as `FormatContext.reportMissingParam`, which `createIntl` sets when it has `onMissing`.
- 33ae34c: `setLocale`, `preloadLocale` and `loadNamespace` of an intl instance, and `preload` and `isLocale` of the namespace helpers' `NamespacePreloader` (and the instance methods the TanStack Start middleware read), are declared with `this: void`, as `forLocale` and `preload` of `defineI18n` already were: destructuring them (`const { loadNamespace } = intl`) passes `@typescript-eslint/unbound-method`. Their implementations never read `this`.
- 33ae34c: `setupNamespaceHydration` takes `onLoadError(error, { locale, namespaces })`: a namespace that fails to load in the browser is reported and the page hydrates with what loaded, instead of one failed load stopping TanStack Start's hydration. A namespace that failed loads again when a component renders it. By default the error goes to the browser's `reportError` (which monitoring tools catch), else `console.error`, wrapped in an error that names the locale and namespaces. `hydrateNamespaces(i18n, state, { onLoadError })` takes the same option.

  Breaking: a failed namespace load no longer rejects the router's `hydrate`. Migration: to stop hydrating as before, pass `onLoadError: (error) => { throw error; }`.

- 33ae34c: `splitNamespaces` options:

  - `onRenderLoad(locale, namespace)` is called once per namespace that `useTranslations(namespace)` has to load during render, because no route preloaded it, on the server and in the browser. It replaces the development warning. Throw from it to fail that render, so development and tests catch a route that does not preload what it renders.
  - `localeSwitch` decides what `setLocale` loads in the new locale before it switches. The default `"mounted"` loads the namespaces that mounted `useTranslations` calls read. While an unscoped `useTranslations()` is mounted, or when no React binding reports what is mounted, it loads every loaded namespace. `"loaded"` loads every namespace loaded in the current locale. 0.2.0 always did that, which in a large app is hundreds of chunks after a long session.

  **Breaking:** by default a locale switch no longer loads namespaces that are loaded but not read by a mounted `useTranslations`. A page the switch navigates to preloads its own with its route, and a component that reads one through `intl.t` reports `not-loaded` and loads it.

  **Migration:** apps that read namespaces through `intl.t` without mounting a `useTranslations` of them pass `splitNamespaces(modules, { localeSwitch: "loaded" })`.

- 33ae34c: `createUseTranslationsMock({ intl })` needs no type arguments to stand in for a React app's hook: it returns an `IntlTranslationsHookMock<Catalog, Syntax>`, typed by the instance's catalog and syntax and generic in the rich-text result, so it fits a hook whose `t` renders to `ReactNode` even when it is stored before it goes there (`const hooks = { en: createUseTranslationsMock({ intl }) }`). Called directly, its translators are plain ones. Naming all three type arguments still gives a `TranslationsHookMock<Catalog, Syntax, Rich>`.

## 0.2.0

### Minor Changes

- fa5bda5: `typedintl check` keeps a hook's namespace through destructuring and `.t`: `const { t } = useTranslations("auth")` and `useTranslations("auth").t("title")` read `auth.title`, as `const t = useTranslations("auth")` already did. They used to read the key from the root, so every key looked unused and every call undefined.

  The new config option `translationHooks` names an app's own hooks that take the namespace first, such as `getServerTranslations("pages.home", controller)`. They are read like `useTranslations`.

- bacdfbe: `typedintl check` correctness fixes.

  - **Breaking: missing catalogs fail the check.** A default locale without a catalog, and a `catalogs` pattern that matches no file, are `invalid-catalog` errors, so a path typo or a missing config no longer passes with `0 locale(s)`. Migration: fix the `catalogs` pattern or add the default locale's catalog. Without a default-locale catalog, the other locales are still compared with each other (`missing-key`).
  - **Breaking: `icu-parity` compares argument types**: `{d, date, short}` in one locale and `{d, number}` in another is a mismatch. A plain `{d}` matches any type. Migration: give the argument the same type in every locale.
  - **Renamed translator imports are followed**: `import { t as translate }` makes `translate("key")` a checked call.
  - **`--workspace`**: an unindented `packages:` list (`- apps/*`) is read; a package nested in another is scanned only by itself; a catalog several packages load has its findings reported once, and its keys reported unused only when no package that loads it uses them.
  - `.vue` and `.svelte` files matched by `include` get one clear error per extension instead of a parse error per file.
  - The JSON report starts with `"schemaVersion": 1`.
  - The SARIF location of a finding without a file names the config file the check actually read.
  - Breaking: `duplicateSeverity` and `hardcodedSeverity` are removed (from the CLI config and the `@typedintl/core/config` types). Migration: use `rules: { "duplicate-value": "…", "hardcoded-text": "…", "hardcoded-zod-message": "…" }`.

- 1fe6ead: Stricter ICU parsing, registry limits, `getLocaleInfo` and schema issue mapping.

  - `@typedintl/core/syntax/icu`: a self-closing tag written with whitespace (`<br />`) is parsed as a tag: its handler is called and `parseICU(...).tags` lists it. It used to render as the literal text `<br/>`.
  - `@typedintl/core/syntax/icu`: a select or plural case named `__proto__`, `constructor` or `prototype` is an `ICUSyntaxError`. It used to be dropped, so the message fell through to `other`.

    Breaking: such a message now throws when parsed. Migration: rename the case.

  - `@typedintl/core/syntax/icu`: tag nesting counts toward the nesting cap of 32 together with `{…}`, and is rejected before the template reaches the recursive parser.
  - `validateRegistry`: code segments, domain ids, enum names, enum values, param names and field names are at most 64 characters, and `extensions` cannot hold a `__proto__`, `constructor` or `prototype` key at any depth. The JSON Schema has the same length cap.
  - `getLocaleInfo`: `_` separators are read as `-` (`ar_EG` gives `lang: "ar-EG"`), a variant such as `1994` is no longer taken for a script (`ar_1994` is `rtl`), and a string that is not a language tag gives `lang: ""` instead of being returned as written.

    Breaking: code that read `lang` back as the input string gets `""` for a non-tag. Migration: validate the tag before calling, or fall back when `lang` is `""`.

  - `mapIssueToCode`: Valibot `min_length` / `max_length` / `length` issues on arrays send `unit: "items"`, and a date bound outside the years 0000 to 9999 maps to `validation.format` with `format: "range"` rather than a `min_date` / `max_date` the registry rejects.

  Breaking: a self-closing ICU tag written with whitespace (`<br />`) calls its tag handler instead of rendering as literal text. Migration: add a `br` handler, or escape the text with ICU quotes (`'<br />'`).

  Breaking: `validateRegistry` fails on a name longer than 64 characters or an `extensions` key named `__proto__`, `constructor` or `prototype`, so such a registry no longer loads. Migration: shorten the name or rename the key, then regenerate.

- bacdfbe: Hardening from the pre-release security review:

  - Next.js (server): the instance's `setRequestLocale()` throws a `RangeError` for a locale the config does not list, so request input never reaches the request scope. The standalone `Link` adds no locale prefix when the request locale is not a plain path segment (only ASCII letters, digits, `-` and `_`), so a locale such as `/evil.example` can no longer produce a protocol-relative `//evil.example/about`.
  - `withLocale` (and `build`) percent-encode the `?query#hash` suffix as they do the path: control characters are stripped, and quotes, `<`, `>`, `` ` ``, `{`, `}`, spaces and non-ASCII are encoded (`&`, `=` and existing `%XX` stay). A `?`/`#`-only input gets the same treatment.
  - Error contract: a server problem whose code (or a field's code) has `visibility: "internal"` is sent as `internal.unexpected` and reported to `onInternal`, so neither the code nor its developer title reaches the wire. In-process decoding of such a `ProblemError` gives `internal.unexpected` too.
  - The registry JSON Schema's `$id` (and `REGISTRY_SCHEMA_URL`) is `https://unpkg.com/@typedintl/core/schema/errors-registry-1.json`, served from the published package.
  - New README "Security" section, and `setLocale` docs: params are inserted verbatim, a shared instance must not switch locales per request, and namespaces passed to a custom `load` must not come from request input.

  Breaking: `setRequestLocale()` on the server now throws for an unsupported locale, and internal-visibility codes are no longer sent as themselves. Migration: check `params.locale` before calling `setRequestLocale()` (call `notFound()` for others), and give codes a client should see `visibility: "public"`.

- 90a7cd2: Folder-path namespaces and mounted catalogs.

  - A catalogs pattern with `{namespace}` before `{locale}` (`locales/{namespace}/{locale}.ts`) reads the folder path as a dotted namespace: `locales/pages/auth/en.ts` holds `pages.auth`. `glob()`, `typedintl check` and the build plugins all read it; locale-first patterns behave as before.
  - `catalogs` also takes a list of `{ pattern, mount }`, which puts a pattern's namespaces under a dotted prefix, such as a shared package's catalogs under `components.ui`.
  - New `catalogFromGlob(modules, { pattern, locale })` merges one locale of an eager glob, so each locale can be one chunk.
  - `Register["maxDepth"]` raises the 8-level limit of key and selector types (opt-in: a deeper limit costs type-checking time in projects with `skipLibCheck: false`). Erased catalogs (`Record<string, unknown>`) no longer hit "excessively deep" errors at any limit.
  - `typedintl migrate` converts the namespace-first layout (`--layout`, detected per file by default) and, with `--to ts`, writes the default locale's barrel.
  - Scoped translators are reused per namespace and memoize their joined keys: a scoped `t()` on a deep namespace is about 35% faster.
  - `defineI18n` without `glob()` no longer bundles the glob path matching (about 700 B gzip less); `glob()` itself grows by about 430 B gzip.

- 0825e2e: One name per export, and each helper where its family lives:

  - `i18nextSyntax` is a ready adapter, passed as it is (`syntax: i18nextSyntax`), like `icuSyntax`. `createI18nextSyntax(options)` creates one with its own formatter cache; `cacheSize` (default 256) bounds it.
  - `createTestIntl` and `TestIntlOptions` are exported from `@typedintl/core/testing`, with the other test helpers.
  - `createProxy` (and `CreateProxyOptions`, `ProxyRequest`) is exported from `@typedintl/core/providers/next/proxy`, next to the Next.js provider.
  - The forms helpers keep one name each: `tiError`, `applyRHFApiErrors` and `applyTanStackApiErrors`.
  - New `IntlOf<C, L, S>` type: an instance over catalog `C`, with the registered locale union and syntax by default. Shared code that takes any app's instance over the catalog it mounts types its parameter with it.

  Breaking: `i18nextSyntax` is no longer a function. Migration: replace `i18nextSyntax()` with `i18nextSyntax`, or with `createI18nextSyntax()` for an adapter of its own.

  Breaking: `createTestIntl` is no longer exported from `@typedintl/core`. Migration: import it from `@typedintl/core/testing`.

  Breaking: the `@typedintl/core/next` subpath is removed. Migration: import `createProxy` from `@typedintl/core/providers/next/proxy`.

  Breaking: the aliases `typedIntlError`, `applyApiErrorsRHF` and `applyApiErrors` are removed. Migration: use `tiError`, `applyRHFApiErrors` and `applyTanStackApiErrors`, which take the same arguments.

- 0ea2118: Forms: `formErrors<Catalog>()` returns an encoder of form errors typed by one catalog, or one namespace of it (`formErrors<typeof en.signup>()`). Its codes and their params are checked, and it returns a branded `EncodedError` string that a schema takes as its message. `formatError` renders it with that catalog's `t`. `encodeError` now returns `EncodedError`. The new `untranslated: "hide"` option of `formatError`/`createFormErrorFormatter` returns `""` for plain strings and library issues with no translation, so a UI never shows untranslated library text. `createFormErrorFormatter` now returns the exported `FormErrorFormatter` type. Fix: a scoped `t` echoes a missing message's full key (`ns.key`), and `formatError` now treats that echo as missing rather than as a translation.
- ac189ae: Forms: a `formErrors()` encoder gets `raw(code, params)`. The code is still checked against the catalog, but the params are values the display turns into the message's params, for example seconds that a page writes as a duration in the reader's words. `formatError` and `createFormErrorFormatter` take a `render` option: renderers by code, tried before the translator, that build such a message from the error's params. `FormErrorEncoder` and `FormErrorRenderer` types are exported.
- e924223: `formErrors().rendered(code, shape)` declares a code that the display renders from values rather than translating with them, such as minutes a page writes as a duration in the reader's words. The shape (for example `{ maximum: "number" }`) types the values where the schema encodes the error (`tooLong({ maximum })`) and where the formatter renders it (`render: { ...tooLong.render(({ maximum }) => …) }`). It is also checked at runtime, so the renderer runs only on values of that shape. Prefer it to `raw`, whose values are untyped.
- 58d0fa9: `lazyMessages<typeof en>()` as the `messages` of `defineI18n` types `t()` with the default locale's catalog without bundling it: the default locale then loads through `load` (a glob or a locale map) like every other locale, so it stays out of the entry chunk. `await i18n.preload(defaultLocale)` before a server render, as for any lazy locale.
- a27a2d3: Faster type-checking on large catalogs, smaller error bundles, and enum checks in `createProblems`.

  - Key unions (`t()` keys, scopes, lists, maps, `t.has`, `t.match`, `messagesOf`, `tiError`, the errors catalog check) are built from the leaves up, levels that hold only strings add no list, map or scope paths, and alias bodies over the catalog are no longer re-instantiated on every call. One call on a 2,000-key catalog costs ~28k instantiations instead of ~43k (a descriptor call ~15k instead of ~31k); one scope with 30 calls, `t.has` and `t.match` on 25,000 keys ~222k instead of ~1.1M; the 900-code error registry program 1.31M instead of 1.93M.
  - `createErrorClient` + `bindErrors` is ~150 B gzip smaller: the client no longer bundles the transport code table, shorter request ids and date helpers.

  Breaking:

  - `LeafPaths`, `ListPaths`, `ArrayMapPaths`, `MapPaths` and `ScopePaths` take only the catalog type: the `Prefix` and `Depth` type parameters are gone. `LeafPaths<typeof en>` is unchanged; drop any extra type arguments.
  - A catalog key whose value type is `never` is now part of the key union (it used to be left out). Migration: remove such keys from the catalog type if `t()` should not accept them.
  - `createProblems` refuses enum param values the registry does not declare, as the generated Go and Python runtimes do: with `validateParams` (the default) the problem renders as `internal.unexpected`, and with it off the value is dropped from `params`. It used to be sent, and the client fell back to the `_other` label or generic copy. Migration: declare every enum value the server sends in the registry.

- 6a16895: `Register` takes `syntax` on its own (`interface Register { syntax: "icu" }`), for a monorepo of several apps that share one message syntax but register no single intl instance. Helpers that read params from messages and default to the registered syntax (`formErrors<Catalog>()`, `useTranslations<Catalog>`) then type ICU params without a syntax argument. A registered `intl` instance still supplies the syntax when `syntax` is absent.
- a412ac9: Build-verified catalogs and lookups.

  Build-verified catalogs:

  - A module is marked only when every top-level `const` evaluates at build time, used or not: an unused `const` whose initializer runs code (an IIFE, `Object.assign`, a call) keeps the runtime scan.
  - In development (`NODE_ENV` is not `"production"`), loading a trusted catalog still scans it and throws if it was changed to hold an unsafe key or nest deeper than 64 levels. Production bundles skip the scan. The mark is permanent: never mutate a trusted catalog.
  - A catalog value nested deeper than 64 levels is not marked. A loaded catalog nested deeper, or containing itself, is copied without what lies past that depth or the cycle, instead of overflowing the stack.

  Lookups:

  - `t.match` caches its joined keys per translator, bounded: at most 4096 entries in total (then cleared), 64 values per key and values up to 256 characters; values past those bounds build their key per call, so a translator's memory stays bounded however many values it sees.
  - A missing key with neither `onMissing` nor a `missing` function and `t.scope(namespace)` called per render do not allocate per call, and `has()` with a syntax that resolves keys (i18next) allocates no closure per lookup. Memoized keys longer than 256 characters are not stored.
  - The ICU entry's `defineI18n` (and the precompiled one) accepts only `config.syntax: "icu"`; any other value is a type error, and the development error for a `"simple"` config names the fix.
  - The ICU IR's shared parts are frozen, and the parser builds plural literal text from slices.

- 98a6e1c: Localized routes and the server presets: encoded pathnames, indexed resolution and one cookie policy.

  - Non-ASCII localized pathnames work end to end. `match`, `withoutLocale` and the Next.js proxy compare pathnames decoded (a malformed escape is kept as written), so `/th/%E0%B9%80…` and `/de/%C3%BCber-uns` resolve like their raw forms instead of rewriting to a route that does not exist. `withLocale` now returns percent-encoded paths (`/th/%E0%B9%80…`), the form browsers send and the one a `Location` header, a sitemap or `hreflang` needs.

    Breaking: `withLocale` output for non-ASCII paths changes from raw to percent-encoded. Migration: compare or store localized paths in their encoded form, or `decodeURI` them for display.

  - Route resolution is indexed when the routes are defined: a path costs a few map lookups at any table size. At 300 routes in 12 locales a proxied dynamic path takes about 4 µs instead of 138 µs, an unknown one 4 µs instead of up to 580 µs, and `getSeoMetadata` 14 µs instead of 2.1 ms.
  - A request path that looks like a template (`/:x`, `/en/[x]`, `/foo/:id/bar`) no longer throws "Missing route param" from the proxy, `getSeoMetadata` or `getPathname` (a 500 instead of a 404). A path that matches no route is used as written; it is a template only when `params` are passed, and only then does a missing param throw.
  - `match().pathname` and `withoutLocale()` are never protocol-relative (`/en//evil.com` gives `/evil.com`), and a `[param]` no longer matches an empty segment.
  - The client `useRouter()` returns the same object between renders while the router, locale and provider stay the same.
  - Server `getMessages()` computes each result once per catalog, locale and namespace set (in any order) and shares it between requests.
  - The server instance's `IntlProvider` throws like the module-level one instead of silently dropping `messages` and `locale`.

  Breaking: the server instance's `IntlProvider` throws when rendered in a Server Component. Migration: render `IntlProvider` from a `"use client"` module.

  - One cookie and `Vary` policy for the presets: the cookie is written only when its value changes, and a locale named by the path adds neither `Vary` nor (in `createLocaleMiddleware` and the Hono middleware) a cookie. `createLocaleMiddleware` validates `headerName` and its cookie options when it is created, and returns `101` and error responses untouched instead of throwing while rebuilding them. The Hono `queryParam` docs explain when to set it to `false`.

    Breaking: a locale taken from the path no longer writes the cookie or adds `Vary`, and an unchanged cookie is not written again. Migration: if you relied on the path setting the cookie, set it yourself with the `Set-Cookie` helpers.

- 6424798: Faster lookups, leaner ICU memory, and an opt-in way for ICU apps to drop the simple syntax from the bundle.

  - `t()` walks the fallback chain with an indexed loop and builds the fallback event only when `onMissing` is set; `has` runs without closures; `t.match` reuses its joined keys. `t()` is about 20% faster, `t.match` about 35%, and a fallback, `t.match` or `has` call allocates nothing.
  - Precompiled ICU messages decode into exact-size part arrays and share their `#`, `{name}` and meta objects: 10k messages retain about 60% less after formatting.
  - The runtime ICU parser stores flat text and exact-size arrays instead of character-by-character string trees: parsed templates retain about 70% less.
  - The ICU formatter cache is a plain map that starts over when full (`cacheSize` still bounds it). The ICU entries no longer bundle the LRU cache: about 200 B gzip less.
  - `useTranslations` consumers of one namespace share one `t` until the snapshot changes, so each consumer allocates less.
  - New: `createIntl` and `defineI18n` from `@typedintl/core/syntax/icu` (and the precompiled build the plugins alias it to) default `syntax` to that entry's `icuSyntax`, so the built-in simple syntax is not bundled (about 0.6 KB gzip less). `syntax` there accepts an adapter, not `"simple"`.
  - New: `createReactI18n(i18n)` in `@typedintl/core/providers/react` adds the bound hooks (and `useErrorClient` with an `errors` binding) to any `defineI18n` result, the same as `defineI18n` from that entry: `createReactI18n(defineI18n({ ... }))` with `defineI18n` from the ICU entry.

- 38f395f: Runtime and React fixes: validated lazy-load locales, fewer re-renders and faster lookups.

  - `preloadLocale`, `loadNamespace` and `defineI18n`'s `preload` reject a locale outside `locales` before calling the loader, so a request value such as `../../etc/x` never reaches it. Unknown locales no longer leave catalog or request entries behind, and a settled request no longer stays in the in-flight map.
  - A lazy load notifies subscribers once per fallback chain instead of once per locale: `fr-CA -> fr -> en` re-rendered a React tree three times.
  - React: `t.scope(namespace)` keeps its identity across renders until `t` changes, and `useNow()` returns one `Date` for a numeric provider `now`.
  - `createTranslationMock` formats fixtures as `t` does: values replace a `msg()` descriptor's params, `{ name }` placeholders fill, nested tags render their children first, `t("")` is `""` and `has("")` is `false`, a key that repeats the namespace is read under it, and `scope(ns)` returns the same mock each time. The new `syntax` and `locale` options format ICU fixtures (`syntax: icuSyntax`). Tag scanning is linear.
  - `<T msg params>` and `t(descriptor, params)` replace the descriptor's params as a whole; the docs now say so.
  - Faster lookups: a nested key is walked once per catalog (a 4-segment key went from ~90 ns to ~30 ns), scoped `t.has` reuses the joined key, and `t.match` gets 1.3-2x faster with less code. `createIntlFormatters` memoizes merged options per options object and each currency's fraction digits (`number(v, options)` ~790 ns to ~270 ns, `money(v, "USD")` ~3.1 µs to ~280 ns). Glob loads index their entries.
  - `messagesOf`: `toString` and `valueOf` read `undefined`, so `${m.title}` throws instead of printing `"title.toString"`.
  - `defineI18n`'s `ready()` negotiates `navigator.languages` without bundling `@typedintl/core/server`, by the same rules, saving ~0.5 KB gzip; `icuSyntax` is marked pure, so importing only `parseICU` drops the evaluator.

  Breaking: `preloadLocale`, `loadNamespace` and `defineI18n`'s `preload` reject a locale outside `locales`. Migration: pass only configured locales (validate request input first, for example with `resolveLocale`).

  Breaking: `${m.title}` on a `messagesOf` entry throws. Migration: call the entry (`m.title()`) to get its text.

- 129b163: Hardening of field paths, locale detection, errors and forms against hostile input:

  - Field paths: a run of unclosed brackets (`"[".repeat(100_000)`) no longer takes seconds to parse. Paths longer than 1,024 characters or with more than 64 segments are rejected (`[]`), like unsafe ones. Quotes around a bracket segment are removed (`a["b"]` is `["a", "b"]`), and a segment that is `__proto__`, `constructor` or `prototype` once unquoted, or that still contains `.`, `[`, `]` or a quote, rejects the whole path (`a["__proto__"]` and `["__proto__.polluted"]` used to get through).

    Breaking: such paths now map to no field (`[]`). Migration: keep field names under 1,024 characters and 64 segments, and rename any field named `__proto__`, `constructor` or `prototype`.

  - `canonicalizeLocale` (and the server's locale detection) rejects tags longer than 64 characters before canonicalizing or caching them.
  - Error contract: `money` params carry only `amountMinor` and `currency`, both when the server encodes them and when the client decodes them. With `validateParams: false`, a declared param whose value does not match its type after conversion is dropped instead of sent. Request and support ids from the wire must be 1 to 128 letters, digits, `_`, `.`, `:`, `/` or `-`, and `retryAfter` is rounded up and capped at `Number.MAX_SAFE_INTEGER`. An enum value the registry does not know renders through `_other`; without an `_other` label the message falls back to the code's title or the generic copy instead of showing the raw value. The client generates a support id only when the wire carries none.

    Breaking: extra `money` fields, ids outside that alphabet and mismatched params are dropped, and an unknown enum value no longer shows as written. Migration: send `money` as `{ amountMinor, currency }`, keep ids to that alphabet, and add an `_other` label to enums that may receive new values.

  - RFC 9457 and tRPC adapters skip an own `__proto__` key of parsed JSON; Zod and Valibot issue codes are looked up by own keys only.
  - `createErrorResolver` no longer drops a translation when a param value contains braces (`{ name: "{x}" }`), and probes each candidate key once. Its docs now say the wire picks the catalog key, and point untrusted APIs to `createErrorClient`.
  - Forms: a Standard Schema failure with an empty `issues` list is a form-level `<prefix>.invalid` error in `typedResolver` (it used to pass with empty values). Valibot's `received` (the user's input) is no longer copied into error params. A resolved field error whose `key` is empty (the server's own text) counts as untranslated, so `untranslated: "hide"` hides it. Params nested more than 64 levels deep encode as `null` instead of overflowing the stack.

    Breaking: an empty `issues` list now fails validation. Migration: add a `<prefix>.invalid` message to the catalog, and return `{ value }` rather than an empty `issues` list for a valid result.

  - `tiError(code, params)` against the registered catalog infers the key, so a call no longer types the params of every key (about 538k instantiations on an 8.2k-key catalog, now a fraction of that).

- 26182c7: Split namespaces: `@typedintl/core/split` loads only the namespaces a page renders instead of whole locales.

  - `splitNamespaces(import.meta.glob(...))`, or a locale map of modules that export `splitCatalog(import.meta.glob(...), { locale })` (one small index chunk per locale), is a `load` source for `defineI18n` where every namespace module is its own chunk. Routes preload theirs with `i18n.preload(locale, { namespaces })`, typed with the namespaces `useTranslations` takes (names are 1 to 512 characters, at most 4096 per call).
  - `useTranslations(namespace)` suspends until its namespace has loaded (React 19), so a server render never sends keys for a namespace no route preloaded. On React 18 it throws an error that says to preload the namespace. `t()` of a namespace that has not loaded reports `reason: "not-loaded"` (with `namespace`) through `onMissing`, once per change, and loads it. A failed render-time load is retried after a second.
  - `intl.setLocale()` loads the namespaces in use in the new locale before switching, so mounted components do not suspend; when calls overlap, the newest one wins.
  - Fallbacks load on demand in the browser. The server loads a namespace with its locale's fallbacks (`fallbackLocale`, `defaultLocale`) and renders their text; the browser loads only the page's locale, plus the fallback namespaces the server says the page used, plus any a `t()` falls through to (it reports `not-loaded`, loads it and renders again). A `th` page whose catalog is complete (`satisfies LocaleShape<typeof en>`) never downloads English: half the namespace bytes of a non-default-locale page. BCP 47 parents (`fr` for `fr-CA`) always load with their locale. `splitNamespaces(modules, { preloadFallbacks: true })` loads fallbacks with every namespace in the browser too, for catalogs that are not complete.
  - Server rendering: `createNamespaceSet(i18n)` is one request's set. Its `preload(locale, namespaces)` loads and records the route's namespaces, and returns `undefined` when they had all loaded already (the usual warm request; a route loader can return it as it is, and TanStack Router skips its abort race for a non-promise), else a promise. Pass the set to `<IntlProvider namespaceSet={set}>`: each `useTranslations(namespace)` records its namespace on it (`set.record(locale, namespace)`), so the page sends what it rendered with and nothing another request did. `t()` outside `useTranslations` records nothing: preload its namespace with the route. With each namespace, the set records the fallback's namespace when the locale's modules lack some of its messages (a plural form the language does not have, such as `_one` in Thai, counts as present). Names no module holds are dropped. `set.dehydrate()` returns `{ [locale]: namespaces }`; `set.dehydrateUntil(finished)` returns that as `preloaded` and a promise of what the set records until `finished` settles as `rendered`, for frameworks that serialize the page state before rendering. `hydrateNamespaces(i18n, state)` validates either form from the page and loads the namespaces before the browser hydrates (the preloaded ones at once, the rendered ones as they arrive).
  - TanStack Start: `setupNamespaceHydration(router, { i18n, namespaces })` from `@typedintl/core/providers/tanstack-start` wraps the router's `dehydrate` and `hydrate` (keeping yours). Start serializes the router state before it renders, so it sends the preloaded namespaces with the first chunk and streams the ones recorded during the render once it ends; the browser hydrates when both loaded. `onUnpreloaded` (a development warning by default) reports namespaces the render used that no route preloaded.
  - A namespace set copies nothing from the catalog: each module's namespace is checked with one mark per module of the locale. On a 500-namespace catalog, a warm request (two route preloads, eight `t()` calls, `dehydrate()`) allocates 3.3 KB more than an eager app with 50 namespaces and 5.1 KB with 140.

  Glob sources keep build-verified catalogs (`trustedCatalog`) trusted. `glob()`, `catalogFromGlob` and locale-map modules now take a module's named or default export by reference instead of copying it (only a module object without either is copied), so the mark survives: do not mutate a module's catalog after loading it. `catalogFromGlob` and `glob()` mount every module under its namespace without copying it and mark the assembled catalog trusted when every module was (and there was at least one), so loading it skips the key scan. One unverified module keeps the scan for the whole result, and a copy or a `JSON.parse` result is never trusted. Split namespaces keep the mark per loaded namespace too.

  Loading a namespace that no module holds keeps nothing: a `CatalogLoader` may return `undefined`, the `glob()` loader does so for unknown namespaces, and the instance no longer records a namespace load that gave no catalog.

- df6c119: Strict preset and two new `typedintl check` rules.

  - `strict: true` in the config, or `typedintl check --strict`, reports `dynamic-key`, `hardcoded-text`, `hardcoded-zod-message` and `translator-escape` as errors. `rules` entries still win.
  - `hardcoded-zod-message` reports literal messages in zod's message slots (`.min(1, "Required")`, `{ message }` / `{ error }`, `ctx.addIssue({ message })`, `z.string({ error })`); catalog keys, lowercase codes and `msg()` are left alone. Its severity is set with `rules["hardcoded-zod-message"]`.
  - `translator-escape` (info by default) reports a translator from `useTranslations` / `getTranslations` passed on as a value, whose calls elsewhere are then not checked. Calls, members, aliases and React dependency arrays are fine.
  - Both rules run in the scanner's existing single pass over each file.

- 6a16895: `t.has(key)` narrows: a `true` answer types `key` as one of the translator's keys, so a key that arrives at runtime (an error code, a server value) reaches `t(key)` without a cast: `t.has(key) ? t(key) : fallback`. Lookups read own properties only, so a runtime key cannot reach the prototype. An untyped catalog narrows to `string`.
- af7761b: `t.has(key)`: whether a string message exists at `key`, relative to the translator's namespace (`intl.t.scope("auth").has("title")` is `intl.has("auth.title")`), in the active locale or its fallback chain. It works on every translator, root, scoped or React (`useTranslations(ns).has`), and on the testing mock (fixture keys, or every key without fixtures). `formatError` already probes `t.has`, so formatters for several namespaces can be combined (`a(issue) || b(issue)`) even when missing messages render as fallback copy.
- 6cef830: `createUseTranslationsMock({ intl })` answers each namespace with a real instance's messages through `t.scope(namespace)`, for example `intl.forLocale("en")`. A test can assert the copy a reader sees while still mocking the hook. The instance must be of the same catalog, which is checked at compile time.
- b2fc28e: `@typedintl/core/testing` adds two typed hook stand-ins.

  - `createUseTranslationsMock<typeof useTranslations>(options)` (or `createUseTranslationsMock<TCatalog, TSyntaxId, TRich>(options)`) implements every overload of an app's bound `useTranslations`: no argument, a namespace, a promise, or both. A `vi.mock(import(...))` factory that returns it is therefore checked against the real hook. Each namespace keeps one mock, so `t` keeps its identity between renders.
  - `createUseLocaleMock<TLocale>(locale, onChange?)` returns a `useLocale` stand-in: a hook that returns the `[locale, setLocale]` tuple, typed by the app's locales.

- 7da2681: `@typedintl/core/testing`: `createTranslationMock` for component tests.

  - Stand in for the translator `useTranslations` / `getTranslations` returns: each call returns the key relative to `namespace` (or a fixture from `messages`), with `{name}` placeholders filled in, so tests assert on keys rather than copy.
  - Accepts keys, `msg()` descriptors (their params included) and selectors, renders tags with the given renderers as `t` does, and `.scope` works as on `t`.
  - `resolveTranslationMockPath(input, namespace)` exposes the key resolution for hand-written mocks.
  - A separate subpath, kept out of app bundles by the size check.

- 1765b19: `@typedintl/core/testing` adds `translateByKey(t, key, values)`: formats a runtime key with its values through a typed translator, for a test that sweeps every message of a catalog, where no literal key type exists.
- 97b02ba: `@typedintl/core/testing` adds `createTypedTranslationMock<TCatalog, TSyntaxId, TRich>(options)`: the echo mock, typed as the catalog's `TranslationFn`. It stands where a component's real translator goes (a `vi.mock(import(...))` factory, a prop), and a test that calls it with a key, a param or a tag the catalog lacks does not compile. Every mock answers `list`, `map` and `match` too. A new `values: "echo"` option writes a call's values after its key, `key(name=value, …)`, so a test can read which values a component passed.
- 7588610: An instance or translator over a wider catalog is assignable to one over a narrower catalog, also when the wider catalog is a type parameter. Shared code can now take any app's instance and use only the shared part, without a cast:

  ```ts
  const sharedIntl = <C extends SharedCatalog>(
    intl: Pick<IntlInstance<C, Locale, "icu">, "getLocale" | "has" | "t">,
  ): Pick<IntlInstance<SharedCatalog, Locale, "icu">, "getLocale" | "has" | "t"> => intl;
  ```

  `TranslationFn` is declared covariant (`out`) in its catalog. Assigning one translator to another now compares the two catalogs instead of every overload. On a 10,000-key, 12-locale catalog, assigning an app's instance to the shared catalog's costs 82,000 fewer instantiations (174k down to 92k). The reverse assignment (narrower to wider) and a catalog with other params at a shared key are still refused.

  Breaking: translators over catalogs that are not subtypes of each other are no longer assignable to each other, even when their overloads happened to line up. Migration: type the target with the catalog it reads (or a catalog the source's catalog extends).

- 0825e2e: A translator's syntax and rich-result type are part of its type. An ICU translator is no longer assignable to a simple one (`TranslationFn<C, "simple">`) or to one of a syntax no adapter has, and a React translator (rich results are `ReactNode`) is no longer assignable to a plain one, nor the reverse. Any translator is still assignable to one of the syntax `string`, and the catalog stays covariant.

  A string key called without the params its message needs now names them:

  ```text
  Argument of type '"greeting"' is not assignable to parameter of type '"greeting" & { readonly "typedintl: this message needs params": { readonly name: string | number; }; }'.
  ```

  Type-checking cost is unchanged (the same instantiations per call on a 2,000-key and a 25,000-key catalog).

  Breaking: code that assigned a translator to one typed with another syntax or rich-result type no longer compiles. Migration: type the target with the translator's own syntax (`TranslationFn<C, "icu">`) and, for a React translator, `ReactTranslationFn<C, S>`.

- 63703e7: Faster cold catalog loads: an 8.2k-key locale the build verified loads into a new instance without the runtime scan of every key for `__proto__`, `constructor` and `prototype`.

  - `@typedintl/core`: new `trustedCatalog(catalog)` marks a catalog whose keys a build tool verified; loading it stores it as it is. The mark is kept by identity, so JSON data, a copy of a trusted catalog or a look-alike property never carries it. Every other loaded catalog keeps the scan, which is about twice as fast now.
  - `@typedintl/cli`: the Vite plugin and the Next.js loader fail the build on a catalog key named `__proto__`, `constructor` or `prototype`, at any depth and in any form (identifier, string, computed literal, method or accessor; JSON included), naming the key and its `file:line:column`. They then mark JSON catalogs, and catalog modules whose top-level `const`s all evaluate at build time (the default export and every exported `const` object), with `trustedCatalog(...)` imported from the new `@typedintl/core/trust` subpath (about 120 B gzip), so those modules now import `@typedintl/core/trust`. This holds for every `config.syntax` and with `precompile: false` or `register: false`; the Next.js JSON loader is always installed, and Vite's `optimizeDeps.include` lists `@typedintl/core/trust`.

  Breaking: a catalog with one of those keys, which the runtime used to drop silently on load, now fails the build. Migration: rename the key.

- 9bd4b3a: Faster type-checking for apps and their tests.

  - `createUseTranslationsMock` takes the hook's type from where the mock goes: a `vi.mock` factory's `useTranslations`, or an annotated variable, so TypeScript does not infer a catalog through the real hook's overloads at every factory. With no type arguments and no hook to read from, the type is `TranslationsHookMock<unknown>`. Explicit type arguments and the `intl` option keep the catalog-typed form. A place that is not a translations hook, such as `useLocale`, is an error. `TranslationsHookShape` is the constraint.
  - `t("key")` calls try the string-key overload first, so they do not fail the selector overload before they match.
  - ICU messages whose only arguments are plain `{name}` arguments get their params without the full message scan. That is about half of the messages with params in a large app. The types are the same.
  - Key-union params no longer compare two tuple types on every call.

  On a production app with 20,000 files, instantiations drop by 9 to 31% per app: −17% on the largest test-heavy app and −31% on a dashboard. On typedintl's 25,000-key type-cost test, a root call costs about 243 instantiations instead of 291. A selector call costs a little more after a string call (about 430 more instantiations, then about 60 more for each later one), and a translator used only through selectors builds its key union once.

- abfca59: Union keys and `t.has`.

  - A key typed as a union, or narrowed by `t.has`, takes the params of every message it may name: `t(key)` is an error when one of them takes params, and `t(key, { name })` compiles. It used to be the other way round, so the message rendered a literal `{name}`. A plain `string` narrowed over a whole translator is not checked (that would parse every message): narrow by a prefix (`` `reasons.${code}` as const ``) or scope the translator to check it.

    Breaking: `t(key)` with a union key whose messages take params no longer compiles. Migration: pass the params of every message the key may name.

  - A mistyped key no longer types every message of the catalog: on 25,000 keys the error took 5.9M instantiations and ended in "excessively deep"; it now costs what a correct call costs, and names the key.
  - `t.has` knows a syntax's plural base keys (i18next `item`), and a `false` answer narrows nothing: a key of the catalog can still be missing from the active locale.
  - `t.match` on an untyped translator (`useTranslations()` without `Register`) takes any map and value.
  - `AssertLocales` and `LocaleParity` report keys as deep as `t()` types them (`Register["maxDepth"]`, and 8-segment keys at the default depth).

### Patch Changes

- 63a7ea5: `typedintl check` checks only the locales a config declares: a mounted catalog that ships more
  locales (a shared package with twelve, in an app that serves two) adds no locales and no
  missing-key errors. In a namespace-first layout (`locales/{namespace}/{locale}.ts`) an `index`
  folder, such as a route's index page, is a namespace like any other, in `check` and in `glob()`;
  in a locale-first layout an `index` module is a barrel.
- d5e2437: `formatError` formats nothing for an object that is no issue (no `message`, `code` or Valibot `type`), such as a form library's own marker in a field's errors, instead of mapping it to `<prefix>.invalid`. A code-less issue still maps to the generic code.
- 0825e2e: - `has()` and `t.has()` never call `onMissing`, also when the syntax's `resolveKey` throws for a locale (an `Intl.PluralRules` that rejects the locale key). `t()` still reports that as a `format-error`.
  - `cache.clear()` on a cache passed to the `get*Format` getters also drops the formatters they recognize by options identity, so the next call builds a fresh one.
  - In development (`NODE_ENV` is not `"production"`), a formatter options object changed after it was passed to a `get*Format` getter is detected: it gets a formatter built from its new contents, with a one-time `console.warn`. Production builds skip the check; pass a new object instead of mutating one.
- af36465: `t.has` is generic in the key it is given (`has<TKey extends string>(key: TKey): key is TKey & Keys`), so a translator over a wider catalog stays assignable to one over a narrower catalog: an app's instance can be passed where a shared package's catalog type is expected.
- bf9ca64: Loading a locale or namespace into an empty slot no longer deep-copies the catalog when all its keys are safe; it is stored as it is, like the catalogs passed to `createIntl`. First load of an 8.2k-key locale drops from about 1 ms to well under that. Catalogs with `__proto__`, `constructor` or `prototype` keys are still copied without them.
- 0314931: `createTranslationMock`: a call with a string key and no tag renderer (values of strings, numbers, booleans, bigints, dates or null) is typed `string`, which is what it returns. A test can pass it where a string is required without converting it. Calls with a renderer or a descriptor keep `string | readonly unknown[]`. Adds `TranslationMockPlainValues`.

## 0.1.0

### Minor Changes

- First release of `@typedintl/core` and `@typedintl/cli`. The full guide is in the [wiki](https://github.com/Kentakoong/typedintl/wiki).

  typedintl:

  - **Typed catalogs, no codegen.** Keys, `{param}` names, ICU argument types and rich-text tags are inferred from `as const` catalogs, so a misspelled key, a missing or extra param, or a wrong argument type fails `tsc`. Locale parity is checked at the type level (`AssertLocales`, `LocaleParity`); in an i18next plural group only `_other` is required, since the other forms depend on the language.
  - **Setup.** `defineI18n({ config, messages, load })` returns a typed instance with `locales`, `isLocale`, `ready()` (persistence to `localStorage` or a cookie), `forLocale()` and `preload()`. `typedintl.config.ts` (`defineConfig`) is shared by the app and the CLI. `glob(import.meta.glob(...))` loads catalogs by locale and namespace, with lazy namespaces. The lower-level `createIntl` is available too.
  - **Lookups.** `t()` with scoped keys, `t.list`, `t.map` and `t.match`, `messagesOf(t)` for property access (`m.home.title()`, `m.status(404)`; each message is typed once instead of per call, so it type-checks faster on large catalogs), a fallback chain (the locale, its BCP 47 parents, `fallbackLocale`, then `defaultLocale`) whose lazy catalogs `setLocale`, `preloadLocale` and `loadNamespace` load together, missing keys that return the key and call `onMissing`, and `createTestIntl` for tests.
  - **Message syntaxes.** A built-in simple syntax (`{name}` placeholders and `<b>tags</b>`), ICU MessageFormat 1.0 (`@typedintl/core/syntax/icu`, output matching formatjs, exact `bigint` formatting) and i18next-style messages (`@typedintl/core/syntax/i18next`: cardinal and ordinal plural keys, and the `number`, `currency` and `datetime` formats). Precompiled ICU (`@typedintl/core/syntax/icu/precompiled`, filled by the build plugins) ships no parser and formats as fast as the runtime parser. Custom syntaxes implement `SyntaxAdapter`.
  - **Formatting.** `@typedintl/core/intl` caches `Intl` formatters and adds number, date, relative-time and list helpers, plus `selectPlural` (the plural category of a count, for choosing a simple-syntax variant with `t.match`). Plural categories and `#` numbers are memoized per locale (up to 4,096 numbers besides the counts 0-1023; `memoSize` on the ICU adapter raises, lifts or disables it), so ICU plurals format about as fast as plain interpolation. Caches are bounded (4,096 entries by default). A `timeZone` option on `createIntl`, `defineI18n`, the ICU adapters, `<IntlProvider>` and `createNextIntl` pins the zone of dates in messages, so server and browser render the same text.
  - **React and Next.js.** Bound `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useOnLocaleChange` and `useNow` from `@typedintl/core/providers/react` (`useTranslations(promise)` suspends on React 19). A Next.js App Router integration (`createNextIntl`) with server and client entries, localized `Link` and navigation, `getMessages()` plus `<IntlProvider messages>` to send only the active locale's catalog to the client, and a `proxy.ts` builder (`createProxy`) that detects the locale in every prefix mode (`always`, `as-needed`, `never`), base paths included. A TanStack Start integration (`@typedintl/core/providers/tanstack-start`) with request middleware and `localeFunctionMiddleware` for server functions.
  - **Servers and SEO.** Locale detection from the path, cookie and `Accept-Language` that never crosses scripts, `Vary` (only when the locale was negotiated) and `Set-Cookie` helpers and request-scoped locales (`@typedintl/core/server`). Typed localized routes with inferred params, `trailingSlash` and base paths, `hreflang` metadata and sitemap entries in the `MetadataRoute.Sitemap` shape that `app/sitemap.ts` returns as they are (`@typedintl/core/seo`).
  - **Typed error contract.** `defineErrors` registries with 13 param types and a `validationCodes` preset, `createProblems` for RFC 9457 responses (with a request id on every 5xx), `createErrorClient` for decoding and translating them (empty or unreadable bodies, `Retry-After`, retryable statuses) and mapping them onto form fields, and adapters for GraphQL, gRPC-Web, tRPC/Zod and plain `{ code }` errors (`@typedintl/core/errors`). Registries have a canonical, hashable form that TypeScript, Go and Python share.
  - **Forms.** TanStack Form, React Hook Form and Conform helpers, Zod and Valibot error maps, and Standard Schema issue mapping (`@typedintl/core/forms`).
  - **Security.** Prototype-pollution guards on catalogs, params, field paths and error payloads; open-redirect-safe localized URLs; validated cookie attributes; linear-time parsing of rich text, `Accept-Language` and problem `type` URIs; bounded caches.
  - ESM only, Node.js 22.12 or newer, TypeScript 5.4 or newer. `react`, `next` and `zod` are optional peers.

  @typedintl/cli:

  - **`typedintl check`** finds missing, unused, duplicate and inconsistent keys, hardcoded text, locale parity problems and ICU syntax errors, with `pretty`, `json`, `github` and SARIF output (paths relative to the repository root in monorepos, `--path-prefix`). It follows `useTranslations` / `getTranslations` namespaces, `messagesOf` views and keys built from conditionals or constants, and reports what it cannot resolve as `dynamic-key`. Large projects are scanned in worker threads, with deterministic output. JSON configs are validated strictly.
  - **ICU build plugins.** `typedintl()` for Vite (`@typedintl/cli/vite`) and `withTypedintl()` for Next.js (`@typedintl/cli/next`) precompile ICU catalogs per module, so the client ships no ICU parser. Nothing is generated on disk.
  - **Catalog tools.** `compile` (ICU to IR), `migrate` from i18next and next-intl to valid ICU (plurals, ordinals, context keys), and `export` / `import` for PO, XLIFF and JSON that keep untranslated and fuzzy entries visible as gaps.
  - **Error contract tools.** `gen errors` generates TypeScript, Go (standard library only) and Python 3.11+ (stdlib only, `mypy --strict` clean) from a registry, with `--check` for CI. `contract pull`, `contract check` and `contract diff` vendor a registry (typedintl, or a schema v3 code list), keep it in sync with its lock file in CI, and classify changes as patch, minor, major or forbidden.
  - A [GitHub Action](https://github.com/Kentakoong/typedintl-action) turns `check` findings into pull request annotations.
