# @typedintl/cli

## 0.11.0

### Patch Changes

- 2dc1459: The Vite plugin no longer leaves an unhandled rejection when a module's import fails to resolve, for example because the dev server restarts or closes in the middle of a request. Node ends a process on one, so it could stop a dev server.

  A dev server also keeps running when a catalog file added while it serves cannot be listed (`faq#1.ts`, say). It logs why, and lists the catalogs again once the file is removed or renamed.

- Updated dependencies [5417191]
- Updated dependencies [5417191]
  - @typedintl/core@0.11.0

## 0.10.0

### Minor Changes

- e240ce7: Generated Go and Python list each enum's values by registry name, the name `ParamSpec.Enum` / `ParamSpec.enum` holds: `var Enums = map[string][]string{"plan_tier": {"enterprise", "free", "pro"}}` in Go, `ENUMS: Final[Mapping[str, tuple[str, ...]]]` in Python, in the contract's order, with or without the runtime. A generated Go enum type's `MarshalJSON` now returns a known value's JSON as a constant instead of encoding it each time: 1 allocation of 16 B for a short value, where it was 5 allocations of 256 B in all. A value that is not one of the enum's is still refused. Without a runtime, the Go file declares only the param wire types some param uses.
- e240ce7: `gen errors --lang go --runtime none` takes two choices for a service with params types of its own:

  - `--params none` leaves out the params structs and the param types (`DateTime`, `Money`, ...), so the package can declare its own params types and `New<Code>` constructors. The constants, enums, `Registry` (with each code's `ParamSpec`s) and the contract constants stay.
  - `--go-type datetime=time.Time,duration_seconds=time.Duration,money=example.com/acme/types.MoneyMinor` types the params struct fields of a registry param type with a Go type of the service. A type from an import path is imported under a name that does not depend on the order of the mapping, and a mapped param type's own type is not generated. An unknown param type or a value that is not a Go type is an error.

  Both need `--runtime none`, because the generated problem writer sends typedintl's own param types. `contract pull` takes them as `--gen go:<file>,runtime=none,params=none` and `go-type=<type>=<Go type>` (`;` between mappings, or the option repeated), and records them in the lock.

- e240ce7: Generated Go and Python describe each code's params and vendor fields in the registry: `Meta.Params` (`[]ParamSpec`) / `Meta.params` (`tuple[ParamSpec, ...]`) with each param's name, type, enum, optional flag and nested `of` / `fields`, and `Meta.Extensions` (`map[string]json.RawMessage`) / `Meta.extensions` with the code's `x-*` fields as JSON. The generated files change for every registry:

  - Go: the contract header value is the exported `ContractHeader` constant (it was the unexported `contractHeader`), and the param wire types (`Money`, `DateTime`, `Date`, `Bytes`, ...) are declared before the problem runtime in `problem.go`.
  - Python: the header value is the public `CONTRACT_HEADER` (it was `_CONTRACT_HEADER`), and `ParamSpec` and `MoneyWire` come before the runtime.
  - Go identifiers keep more initialisms upper case: those of Go's lint lists that were missing (AMQP, DB, GID, LHS, RHS, RTP, SIP, TS, XMPP) and common API words (AI, CSV, CVC, FX, MFA, OS, OTP, PDF, QR, SMS, TOTP, VAT). The plural of an initialism is the initialism and a lower-case `s` (`user_ids` gives `UserIDs`, `urls` gives `URLs`). This renames generated identifiers that contain them, for example `CodeAuthOtpExpired` becomes `CodeAuthOTPExpired`, a param `smsCode` becomes the field `SMSCode` and a param `userIds` becomes `UserIDs`; update the call sites when you regenerate. Two names that now spell the same (`auth.t_s` and `auth.ts`) get a numeric suffix on the second (`CodeAuthTS2`).

  Every consumer's `contract check` reports the generated Go and Python files stale after upgrading: run `typedintl contract pull` once. The wire output is unchanged.

- e240ce7: `typedintl gen errors --lang go|py --runtime none` writes only the contract data: code constants, enums, params types, `Registry` / `REGISTRY` and the contract name, version, type base and header value. There is no problem runtime and no `New<Code>` / `Field<Code>` constructors, so a service with its own `Problem`, `FieldError`, `WriteProblem` and constructors can use it in the same package. The Go file declares, besides the `Code<Name>` constants, the enum types and values and the `<Code>Params` / `<Code><Param>Item` structs: `Code` (unless `--code-type`), `Registry`, `Meta`, `ParamSpec`, `Deprecation`, `ContractName`, `ContractVersion`, `TypeBase`, `ContractHeader`, `Enums`, the param types `DateTime`, `Date` and `DateOf`, `DurationSeconds`, `Money`, `Bytes` and `Currency` that some param uses and `--go-type` does not map, and the unexported `typedintlEnumError` (with enums) and `typedintlIsCurrency` (with `Money` or `Currency`). The Python module has `MoneyWire` only with a money param. `--code-type <Name>` (Go) types the code constants and the `Registry` keys with a type the package already declares; a name the file declares itself is refused. `contract pull` takes the same choices as `--gen go:<file>,runtime=none,code-type=Code` and `--gen py:<file>,runtime=none`, records them in the lock and lists only the one generated file.

  `contract pull` now deletes what the previous lock's targets generated and it no longer does (the Go runtime files after a switch to `runtime=none`, a target that was dropped or moved), when the file is unchanged and still carries the generated header. It never deletes a file the pull writes, a path outside the project root (even with `--allow-outside-root`) or under `.git`, or anything through a symlink; such a file is left with a warning. `contract check` reports a Go runtime file next to a target that no longer generates it (`contract-generated-stray`), since the package does not compile with it.

  `import-registry --type-base <uri>` sets the registry's `typeBase`.

- e240ce7: A code in a `typedintl/errors-registry@1` registry may hold `x-*` vendor fields (`"x-acme": { "legacyCode": 4020 }`), passed through like the top-level `extensions`. They are left out of the contract hash and of the `--public` projection, `contract diff` reports a change to one as a patch, and generated Go and Python carry them in `Meta`. `import-registry --from code-list-v3` and `contract pull` now keep the code-list fields typedintl has no field for on each code's own `x-code-list`, instead of `extensions["x-code-list"].fields`; the contract hash is the same either way. A project vendored from a code list with such fields gets a `contract-drift` finding from `contract check` after upgrading, until the vendored copy moves them: run `typedintl contract pull` once. That pull keeps the version it derives for a code list (`1.0.0` stays `1.0.0`): a change to vendor fields alone never raises it, so `ContractVersion` and the `Typedintl-Contract` header stay the same. `codeListField` and `errorFacts` read a code's own `x-code-list` first and still read the older location, with the same literal types.
- e240ce7: Problem responses can follow a service's established RFC 9457 profile. `createProblems`, the generated Go `WriteOptions` and the generated Python `problem_response` take the same options:

  - `instancePrefix` / `InstancePrefix` / `instance_prefix`: the start of `instance`, followed by the request id (default `urn:typedintl:<contract>:request:`). An empty string is the default here and for `contentType`, in all three languages.
  - `emptyMembers` / `EmptyMembers` / `empty_members`: always send `params` (`{}`), `errors` (`[]`) and `retryAfter` (`null`), and `params` on every field error.
  - `contentType` / `ContentType` / `content_type`: the `Content-Type` header (default `application/problem+json`).
  - `members` and `fieldMembers` / `Members` and `FieldMembers` / `members` and `field_members`: extension members of a problem and of each field error, sent after the standard members in name order. A name that is a standard member or not 3 or more ASCII letters, digits and underscores starting with a letter is never sent. Values must be JSON: `null`, booleans, strings, finite numbers, arrays and plain objects (nested keys sent in name order, as Go sends map keys). A hook that fails, or returns `NaN`, a `Date`, a function or another value that is not JSON, gives `internal.unexpected` without extensions, and `onInternal` is called once, with the request id the response carries. The hooks see the whole problem on a 5xx, `detail` and `cause` included, which the body withholds.

  Without these options every response is the same as before, and the Go writer allocates no more than before. `ProblemDocument.retryAfter` is now `number | null | undefined` (`null` with `emptyMembers`). `contractHeader(registry)` returns the `Typedintl-Contract` header value for a server that writes problem responses itself.

### Patch Changes

- Updated dependencies [e240ce7]
- Updated dependencies [e240ce7]
  - @typedintl/core@0.10.0

## 0.9.1

### Patch Changes

- ccaa9c6: Fix a Vite 8 build that failed with "a static import cycle" when an app has a bundled namespace and 24 or more namespaces its entry reaches, with module preload on (Vite's default).

  A bundled namespace loads its other languages with an `import()`, which calls Vite's preload helper. The helper stayed with the entry, or with an app's own `codeSplitting` group of the entry's modules (`tags: ["$initial"]`), so the chunk of the namespace descriptors imported the entry that imports it. The helper is now in typedintl's runtime chunk whenever a descriptor calls it, where no group of the app can move it. An app needs no group of its own for `vite/preload-helper`, and one it has changes nothing. Builds without a bundled namespace are byte for byte the same. Vite 6 and 7 were not affected.

- 2ff5cc1: `typedintl check` reads plural categories the same way for alias language tags (`vie`, `spa`, `bul`, `ara`, `iw`, `in`, `sh`, `mo`) as for their usual codes, on every Node version. A language with no plural data on Node 22 (`cv`, `kok`, `tg`) requires only `other`, so its result no longer depends on the Node version either.
- 281bdae: `typedintl check` no longer gives different plural results on different Node versions. Newer ICU data (Node 26) adds plural categories (for example Galician `many`, Vietnamese `one`, Spanish ordinal `one`) and older data lacks some. The check now compares the runtime's categories with a fixed list of what Node 22 reports: a catalog must write the categories both have, and may write any that either has. A catalog written for one Node version passes on the others, and nothing needs updating when a new Node adds categories.
- af08d63: Fix import cycles between a chunk of words and the chunk that imports it, in Vite builds with words that stay code.

  - Vite 8, any build: a module that only one namespace's words import (a helper of that catalog, or a bundled namespace's catalog another catalog spreads) was left in a chunk that imported the words back, so the words ran before the module they import was defined. Behaviour change: such a module is now in the words' chunk (`typedintl-<locale>-…`), not in a small chunk of its own. A fixture with one such helper per language went from 17 scripts to 15 on Vite 8.4 (188 B less) and to 16 on Vite 8.3 (136 B more). A build with no such module is the same as before.
  - Vite 6, 7 and 8, with the app's own chunking: an app that puts the modules its entry reaches in one chunk (a `manualChunks` function, or its own `codeSplitting` groups) could fail at startup when the entry imports words that stay code: the words' chunk imported the runtime from the entry's chunk, which imports the words. Behaviour change: beside an app's own chunking, the words that another module imports statically are no longer given a chunk by typedintl and go where the app's chunking puts them. Words loaded on demand are grouped as before. On Vite 6 and 7, an object `manualChunks` still turns the grouping of words off, as before (Vite 8 does not take an object).
  - Vite 8: an app's groups under the older `output.advancedChunks` were dropped without a message, because the plugin sets `codeSplitting`, which Rolldown reads in its place. They are now carried into `codeSplitting`, after typedintl's own groups and with their priorities, and count as the app's own chunking.
  - With such chunking, the bundler says of each of those words that it is "dynamically imported by" its namespace "but also statically imported by" the entry. That import is typedintl's own and nothing in the app can change it, so the plugin drops that one warning: for words of a namespace's main language, and for words only typedintl's own modules import. The app's own code importing another language's words statically still gets the warning: those words load with that code in every language.
  - Vite 8: the modules only one words chunk imports are found by reading forward from the words, without recursion and once per build, so an app whose modules import each other through thousands of levels builds, and a build with no words that stay code reads nothing.

  The README's notes on `plural-completeness` and `plural-invalid-category` describe the fixed Node 22.13 list the check compares with.

- Updated dependencies [24c890e]
  - @typedintl/core@0.9.1

## 0.9.0

### Minor Changes

- 5b641cc: A large app downloads less before its first page.

  In a client build of an app that can import at least 100 namespaces, the code that loads a page's words ahead of the page (a hoisted `import()`, a `loaderFunctions` call, a route's component) names a group of words files to fetch, and the namespaces themselves stay in the page's own chunk. The startup code no longer holds the definition of every namespace its lazy pages read. The file names are in a chunk of their own, which the browser fetches when it is idle, or with the first page that needs it. The words still leave with the chunk request, and an `import()` in a `loaderFunctions` call still resolves once they loaded. The count is of the namespaces the app's own config lists and those of the workspace packages its `package.json` depends on, directly or through one another. A smaller app builds as before.

  A namespace marked `{ bundled: true }` no longer puts every language in the browser's startup code. A browser build of the Vite plugin holds its main language, and each other language is a file of its own. A server-rendered page carries the words of its own language in its HTML: `NamespaceSet.dehydrate()` adds them to the page's state (for the page's locale, its parent languages, `de` for `de-CH`, and the app's `fallbackLocale`, compiled ICU messages included), and `hydrateNamespaces` hands them to the app, so the page hydrates with no request for them and no wait. A server build, a Worker, a dev server, Vitest, Node and a Next.js build hold every language as before.

  A server build no longer hands a route the namespaces of its components, which only a browser waits for.

  Behaviour change: in a browser build of the Vite plugin, a bundled namespace is read in three ways, depending on what the page has.

  - The page locale's words come with the HTML. A page rendered by a server that sends `NamespaceSet.dehydrate()` (or `setupNamespaceHydration`) has them when it hydrates, for `useTranslations`, `t.scope` and `bundledWords` alike. A locale's list in `DehydratedNamespaces` now names those namespaces too, and may end with an object that holds their words, so code that reads the lists must skip what is not a string. `CarriedWords` is the type of that object.
  - Where the page carried no words for the locale, reading waits like any other namespace. A client-only app that starts in another language, a link to another language's page, and a bundled namespace no page carried: `useTranslations(namespace)` suspends until the language's file has loaded, and `setLocale` waits before it switches for the ones on screen, as it does for any namespace a component reads. The main language never renders first. With a `fallbackLocale` that is not the main language, the browser loads that locale's file with the page locale's, so a key the page's language lacks reads as a server reads it. A bundled namespace that nothing shows (an error page's, a `missing` callback's) starts loading in each language the app loads a namespace in: as a page hydrates, and as a switch loads what is on screen. The switch does not wait for it, so an error a moment after the switch renders in the new language.
  - The main language is the last fallback. It shows only after the file of the locale's words could not be fetched (and then under the words of the locale's other fallbacks, where they loaded), and at once: no render waits for that file again, and `hydrateNamespaces` resolves. `onLoadError` (of `hydrateNamespaces` or `setupNamespaceHydration`) is told of the file once, whether it failed as the page hydrated or later; a throw from it stops hydrating as for any namespace. The file is asked for again when the browser is back online, and each time the app loads a namespace in that language, and its words show once it loads. The render's wait itself has no time limit: it lasts as long as the request does. The default report of `setupNamespaceHydration` now reads `Namespaces of "th" failed to load (...)`, without "before hydrating".

  `bundledWords(namespace)[locale]` is plain data and cannot wait. A locale whose words have not loaded reads as the main language's, so read the entry when you render, not once at the top of a module, and where the words must be there at once, load them first (`await intl.loadNamespace(namespace)`): a switch starts their load and does not wait for it. A translator read without a component (`t.scope(namespace)`) is the same: it reads what has loaded.

  With `precompile: "client"` a server has no compiled messages to send, so the browser requests the file of the page's language as it starts. `namespacePreloadLinks` renders a `modulepreload` link for it then (and for a regional locale's parent, `de` for `de-CH`), in the page's `locale`, else the one `setupNamespaceHydration`'s `locale` function or `runWithLocale` gives.

  Behaviour change: in an app that can import at least 100 namespaces, the hoisted code of a client build is `preloadNamespaces([group("...")])` in place of a list of namespace handles, for the namespaces whose words are in files in every locale of the app. A namespace with a locale that stays code is preloaded by its handle as before, and so is every namespace in a smaller app, in development, under Vitest and in a server build. A namespace that two lazy pages share and the entry does not read is in a chunk the two share, where the startup chunk of descriptors held it before.

### Patch Changes

- Updated dependencies [5b641cc]
- Updated dependencies [c50aef9]
  - @typedintl/core@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [f947197]
  - @typedintl/core@0.8.0

## 0.7.0

### Minor Changes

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

### Patch Changes

- e252aea: A Vite 8 build no longer crashes at startup when a bundled namespace's words import other modules, such as a German file that spreads the English one: with many namespaces, the words and the chunk of descriptors imported each other. A chunk import cycle between the entry and the descriptors now fails the build with an error, instead of a warning and an app that does not start.
- 6cc95f4: Vite 8 builds of apps with many namespaces load fewer, larger startup files. The small files that each namespace used to add to the first load are now one file, and the library code it uses is a separate file that an edit to your words does not rename.
- 3ac2909: The Vite plugin no longer loads modules the browser's code never imports. When it finds the namespaces a route's code reads, it follows an import only if the importing module's transformed code still has it. A TanStack Start route that calls a server function now builds for the browser even when that function's module imports a server-only module (`@tanstack/react-start/server-only`): the framework strips the function's body and those imports, and the plugin used to load them anyway, which tripped the framework's import protection. Routes without such imports hoist the same namespaces as before.
- 3929747: The catalogs the check cannot vouch for at a glance (names outside ASCII, regular expressions, a `#` outside a string) are tried together in one separate process, not one process each, so a project with hundreds of them checks in about the time of one with plain catalogs. Each catalog keeps its own time limit. A catalog that crashes the parser is refused by name, and the catalogs around it are read as usual.
- 294db84: Reading a catalog nested deeply enough to crash the parser no longer leaves a core file behind where the system writes them. The separate process that tries such a catalog first now runs with core dumps off, so a refused catalog costs a moment, not gigabytes of disk and seconds of waiting.
- d14e335: A build on Vite 6 or 7 no longer fails at startup with `Cannot access 'w' before initialization` when a bundled namespace's words import another namespace's words and a third namespace's words import the bundled one. The shared runtime chunk now holds only modules that import no words, and a runtime chunk that a chunk it imports imports back fails the build with a clear error. The chunk cycle error now names the option that turns typedintl's chunk groups off: `output.codeSplitting: false` on Vite 8, or an object `output.manualChunks` on Vite 6 and 7.
- 25a2361: The Vite plugin no longer makes a chunk per page for words that stay code. In an app with lazy pages each page used its own chunk per language, a few hundred bytes each; with 40 pages that was 80 tiny chunks, each named by the entry's loaders and gzipping poorly. The words of small pages now share chunks, in every language alike: namespaces that only lazy pages use, and whose files total under 6 KiB of source, are packed in order into chunks of at most 12 KiB, and the words only the entry reads are packed apart from them. A chunk's name comes from the groups it holds, so most chunks keep their names when an unrelated page changes. A namespace the entry loads and the pages use keeps a chunk of its own, so the entry never downloads a page's words. Words the entry imports statically (a source language's words that route loaders in the entry read, which its namespaces also import lazily) are packed together, apart from the lazy ones, so they stay in the entry's own download and bring no lazy page's words with them, and a group of 6 KiB or more keeps its own chunk too. In a 40-page app with lazy pages this took the build from 126 to 48 chunks and 192 KB to 160 KB gzip. Words written to words files are unchanged.
- Updated dependencies [9538dca]
- Updated dependencies [9213738]
- Updated dependencies [416dae8]
- Updated dependencies [e720435]
- Updated dependencies [5ca4c15]
  - @typedintl/core@0.7.0

## 0.6.0

### Minor Changes

- ddc34e6: `@typedintl/cli` exports `loadCatalogs` and `readIcu`. `loadCatalogs({ cwd, workspace })` reads a project's catalogs, or every package's in a workspace (from `sources` too), as one message per key and locale, the default locale's first, with its file and position. `readIcu(message)` returns an ICU message's arguments (with their formatting), params, tags and visible text.

  `customRules` names a module of your own message rules, relative to the config (`customRules: "./typedintl.rules.ts"`, an ES or CommonJS module). Only `typedintl check` imports it, so the rules stay out of the app's bundle. A rule is `{ id, severity?, locales?, check }`: `check` is synchronous and gets each message (locale, key, namespace, text, arguments, the default locale's message). Set a rule's `scope/name` in `rules` and `overrides` like a built-in rule; an ID the module does not declare is a config error. A rule that throws or returns a promise is reported once and stops running.

  A rule with options takes `[severity, options]` in `rules`; `overrides` set a severity only. New rules, none of them a warning or an error by default (other rules new in this release can fail a check: see `undefined-typed-key`, `empty-message`, `plural-invalid-category`, `plural-parity` and `zod-check-params`):

  - `untranslated` (info): a translation equal to the default locale's text, from two words up, reading each locale's script (kana is Japanese only; Han shared by Chinese and Japanese is skipped); options `allow`, `ignore`, `minWords`.
  - `hand-formatted-value` (info): in the default locale, a range of two dates joined by a dash, a currency sign or common code beside an argument, a unit after a number, a literal date, time or grouped number.
  - `space-joined-translations` (info): two translations joined with a typed space (`t(a) + " " + t(b)`, a template, `join(" ")`, JSX), or a translation joined by a space to prose (`[t("a"), note].join(" ")`, `t("a") + " " + description`, a template that appends a translation after a space), and points to `joinSentences`. It reports only in a project with Chinese or Japanese, the locales `sentenceSeparator` writes without a space, and not in test files. A value, a class name or a spread is no sentence.
  - `suppression-without-reason` and `stale-suppression` (info): write `// typedintl-ignore-next-line -- reason`; a comment that silences nothing, such as one above a key the types now resolve, is reported.
  - `stale-config-entry` (info): an `ignoreUnused`, `dynamicPrefixes` or `untranslated` `ignore` entry that matches nothing.
  - `cjk-latin-spacing`, `key-case` and `namespace-size` (off): spacing between CJK and Latin text per locale (`words` by default), key casing (i18next suffixes are no part of the key), and oversized namespaces.

- 7202322: `typedintl check` has four new rules. `empty-message` (warning) reports a translation that is empty or whitespace only, in any locale: it renders as blank text. `plural-invalid-category` (warning) reports a plural branch the locale never picks, such as `few` or `zero` in English or `one` in Japanese (exact `=N` branches are always fine; categories come from `Intl.PluralRules`, so they follow the runtime's ICU data). `plural-parity` (warning) reports a translation that prints a plain `{count}` next to a word where the default locale's message uses `plural` or `selectordinal` on it, unless the locale has only the `other` category (ja, zh, th, ko) or its nouns stay singular after a number (tr, az, kk, ky, uz, tk, hu, ka), where that is correct; an ordinal indicator (`{n}º`) is no word. `count-without-plural` (off by default) reports a count such as `count`, `max`, `total` or `itemCount` printed as a plain number right before a word (`Up to {max} characters`) in a locale with plural forms. All four can be set per rule or per file with `rules` and `overrides`.

  Behaviour change: `empty-message`, `plural-invalid-category` and `plural-parity` are warnings, so they newly fail `typedintl check` only with `failOnWarnings`. Raise one to an error in `rules` once your catalogs pass it.

- 4b91c7a: `typedintl check` now follows a key built from variables by reading the TypeScript type of the variables. `t(feature.titleKey)`, ``t(`${messageKey}.title`)`` and ``t(`status.${status}`)`` mark every key their types give as used and check each against the catalog, so those keys no longer need a `dynamicPrefixes` entry. Unions, template literal types, `keyof typeof` a const object, indexed access, constrained generics and function return types are followed, through `useTranslations(ns)` and `getTranslations(ns)` translators too, with the project's own `typescript` (5, 6 or 7, now an optional peer dependency) and tsconfig. TypeScript 7 starts with the run and opens the projects in its own process while the files are scanned. TypeScript 5 and 6 load in the check's process only once a key built from variables needs them.

  Nothing in a config has to change, and `dynamicPrefixes` works as before. What can newly fail: a key the type of a variable allows and the catalog lacks is the new rule `undefined-typed-key`, an error, where the call was not checked before; set it in `rules` to scope it apart from `undefined-key`, or write `// typedintl-ignore-next-line -- reason` above one call (or above its key, in a call written over several lines), for a key the app adds another way. Two more rules are new, both info: `unused-dynamic-key` for a key under a template (`status.archived` under `` `status.${status}` ``) that the types never give, and `redundant-dynamic-prefix` for a `dynamicPrefixes` entry the check no longer needs. A translator handed in has the caller's namespace, so its keys are not read by type, as before: a parameter or prop (`{ t }`, `props.t(kind)`, `const { t } = props`), a class's `this.t`, or the `t` of what a function other than a translation hook or a typedintl factory returns, held in a local variable or not. Read by type are the `t` of a translation hook, of anything at the top of a module (`export const { t } = createIntl(…)`), of an imported or module-level object (`intl.t`), and of what a typedintl factory makes, in a function too (`const intl = createIntl(…); intl.t(key)`, `defineI18n(…).intl.t`), when it is imported, renamed or not or read off `import * as`, from typedintl or from a file of the app that re-exports it. A local copy of an imported or module-level object (`const { intl } = i18n`) holds the root translator too. A plain `string`, or a variable that can be any key, is still `dynamic-key`. `keyTypes: false` or `--no-key-types` turns the types off, and `tsconfig` names the tsconfig to read. When the types cannot be read (a named tsconfig that does not exist, `typescript` not installed, a compiler that fails or exits), the keys are resolved by their syntax alone and the new rule `key-types-unread` says so in each file that has such a key, a warning that `strict` makes an error.

  A key whose type is a union the code lists is read even when that union holds every key of its translator, its namespace or its prefix: the items of a const array (`(typeof SCRIPT_KEYS)[number]`), a union of literals, or a key built from unions that `t.has(key)` narrows to the keys that exist. A key typed by the words still reads no key in particular, however the code reaches it: a type a generic derives (`LeafPaths<Catalog>`, a helper's `key: MessageKey`, also as a prop), `keyof typeof` a catalog's words, the return type of a function or method, the items of an array or record of such keys (also through `.map`), an untyped destructured binding, or such a key narrowed by a truthiness check. So does a runtime string `t.has` narrows.

  A type assertion on a key built from a variable (``t(`status.${kind}` as Key)``, `<Key>`, `satisfies Key`) is accepted without checking the key, as in 0.5.0; a template key with no assertion is checked against the catalog. When key types cannot be read for a file because no project of the tsconfig includes it, `check` says so and names the files, instead of resolving them silently from their syntax. A `tsconfig` that names a directory reads the `tsconfig.json` inside it, as `tsc -p` does.

  `check --workspace` scans the packages ahead of their checks and goes on with each package's check as soon as its types are in, so a package waiting for its project leaves the main thread to the others; a failing package fails the run without waiting for the packages after it, and their notices are not printed. `--catalogs-only` never starts the compiler. In a workspace, `redundant-dynamic-prefix` also reports a shared package's `dynamicPrefixes` entry when the packages that import its keys read, from source, every key under it that the package itself does not. A package that only leaves a key unreported (through `ignoreUnused`, its own `dynamicPrefixes`, or `unused-key` turned off) does not count as reading it, and a run that checks only some of the packages counts only the package's own reads.

  Behaviour change: `undefined-typed-key` (an error) can newly fail `typedintl check`, on a key built from variables whose types allow a key the default catalog lacks. Set it to `warning` in `rules`, silence one call with `typedintl-ignore-next-line`, or turn the types off with `keyTypes: false`.

  Behaviour change: `key-types-unread` can newly fail `typedintl check` under `failOnWarnings` or `--strict`, in a project with a key built from variables whose types cannot be read. Fix the cause, set the rule in `rules`, or turn the types off with `keyTypes: false`.

- c6005af: More options and cases for the check rules, so an app's own copy tests can move onto them:

  - A custom rule takes an `allow` list: each entry gives keys (exact, a prefix or a glob), optionally the finding `match`es it lets through, and a required reason. A finding gives its `match` as `{ message, match }`. A key glob that lets no finding through any more is reported by `stale-config-entry`, so the list never outlives the copy.
  - `hand-formatted-value` also reports a unit word after a number (`{minutes} Minutes left`), a relative time built by hand (`{count} days ago`), a year after a copyright sign (`© 2026`), and a currency sign or common code beside a literal amount (`$5 a month`, `Costs 5$.`). New options: `locales` reads more locales than the default one (Thai units, the `น.` clock suffix and the `พ.ศ.` era are read there), `pluralUnits` reports a unit word or relative time a plural branch spells out (`# minutes`), and `ignore` skips keys.
  - `cjk-latin-spacing` takes `latinArgs`, the placeholders whose value is always a Latin word: under `words` they are spaced like one (`{appName} の`). A digit inside a Latin word (`3D`, `UTF-8`, `360p`) is no number, and `C++` is a word. New option `ignore` skips keys.
  - `count-without-plural` skips English participles (`{count} selected`, `{count} missing`), more qualifiers (`in stock`, `new`, `percent`), and a translation whose default-locale message is not reported.
  - A key glob of an `ignore` list that matches no key is reported by `stale-config-entry`.

- 08eb73a: `typedintl contract` pins where a registry came from and every byte of what it vendors.

  - **Git sources at a commit.** `--from git+https://host/repo.git#<sha>:<path>` fetches that commit (a full 40- or 64-digit SHA). The lock records the commit a git source resolved to (`commit`), for branches and tags too, and `contract pull --frozen` refuses a source that resolves to another commit.
  - **A local checkout as a source.** `--from ../api#<ref>:<path>` reads the file as committed at the ref (default `HEAD`) with git, never the working tree. A checkout outside the workspace root needs `--allow-outside-root`, as a registry module does. The lock records the commit and, when the checkout's `origin` is reachable over https (an ssh `origin` counts, on the same host and path), that remote at the resolved commit instead of the path: `git+https://host/org/api.git#<commit>:<path>`, so a local branch, or a local branch ahead of the remote's, is never locked under a name the remote does not have. A path with a `#` is read as a file unless the part before the `#` is a git checkout. git runs without the repository variables of the environment (`GIT_DIR`, `GIT_WORK_TREE` and the like).
  - **Hashes of the source and of the vendored file.** The lock records `sourceSha256` (the source file as fetched, line endings normalized: for an LF file, the same digest as its own `sha256sum`) and `fileSha256` (the vendored file, line endings normalized) next to `sha256`, the contract hash that generated headers and `--expect-sha256` use. `contract pull --frozen` refuses a source whose `sourceSha256` changed, even when it converts to the same registry. `contract check` fails when the vendored file differs from `fileSha256` by any byte: hand edits to titles and `extensions` no longer pass. `--keep-source <file>` also vendors the source file byte for byte; the lock records it as `sourceFile` and `contract check` holds it to `sourceSha256`.
  - **Code-list versions.** `contract pull --contract-version <semver>` sets the version of a converted code list, and the lock records it (`contractVersion`), so a later pull without the flag, `--frozen` included, and `contract check` read the source at that version again, over a `contractVersion` of the source's own, as the flag did. To return to the source's own or a derived version, pull with `--contract-version derived` (or remove `contractVersion` from the lock). Without it, and without `contractVersion` in the source, the version is derived: the vendored copy's version raised by the class of the changes since (`1.0.0` on the first pull), so `contract diff --require-bump` on vendored copies means something. Without a vendored copy, the version comes from the lock: kept when the lock's hashes match (so `contract pull --frozen` restores a deleted file as it was), its patch number goes up when only the file changed, and its major number goes up, with a warning, when the contract changed and nothing is left to classify it against. A derived version is marked in the vendored file (`extensions["x-code-list"].versionDerived`, which names that version) and hashed as `1.0.0`, so the same source gives the same contract hash on every machine, and the lock's `sha256`, the headers of generated files and `--expect-sha256` are one value. A mark that names another version is ignored, and a source with a version of its own has its mark dropped when vendored (with a warning), so a version-only change always moves `sha256`. On two code lists without `contractVersion`, `--require-bump` now fails on any change and says which bump the changes need, instead of comparing `1.0.0` with `1.0.0`.
  - **`contract diff` shows extensions field by field**, such as `extensions.x-code-list.legacyNumericCodes.team.denied: changed from [3000] to [3002]`, instead of one "extensions changed" line; an added or removed map gets one line per code.
  - **One warning for unknown code fields.** A code-list field typedintl has no equivalent for (`sessionEffect`) is still kept in `extensions["x-code-list"].fields`, with one warning that counts the codes, not one warning per code.
  - **A legacy number mapped to two codes** is an issue: the conversion, `contract pull`, `contract check` and `contract diff` reject it.
  - **The pull message counts the codes written** to the vendored file, without the transport codes typedintl merges on read.
  - **A JSON file that is not a registry** now says what a typedintl registry and a code-list v3 registry look like, and that a registry kept only in code must be exported as JSON first.

  Behaviour change: a converted code list (`contract pull`, `import-registry`) lists only the codes the source defines, without the transport codes typedintl merges into every registry it reads, and keeps the source's order of enum values. The contract hash does not change. `import-registry --from typedintl` no longer writes the transport codes either.

  Behaviour change: `contract check` fails on a lock without `fileSha256` (one written by 0.5 or earlier): run `typedintl contract pull --frozen` once to record it.

  Behaviour change: `contract check --against` (and the default comparison with a local source) reports drift whenever a pull would vendor a different file: documentation and extension changes, and order or formatting, as well as contract changes. Documentation differences are no longer informational.

  Behaviour change: `contract pull --frozen` also refuses a source whose file differs from `fileSha256` with the same contract hash (titles, descriptions, extensions or formatting changed), and a source whose bytes differ from `sourceSha256`.

  Behaviour change: `contract pull --frozen` refuses a git source whose branch or tag moved to another commit since the lock was written, even when the file is the same. Pin the commit (`#<sha>:<path>`), or pull without `--frozen` to update the lock.

  Behaviour change: `contract pull` reports the number of codes it wrote (`Pulled shop-api@1.0.0 (1 code) …`), not the count with the five transport codes.

  Behaviour change: `contract pull` of a code list without `contractVersion` no longer warns that it uses `1.0.0`; the version is derived as above.

- 1adcfe7: Checker tooling: new flags, a command and config keys.

  - `check --files`, `--catalogs-only`, `--report-file` and `--print-inputs[=turbo]` (inputs for task-runner caches). `--print-inputs` lists the files the check reads, including what an error registry imports (its `extends` parents), the `customRules` module and what it imports, and the tsconfig files and `.d.ts` files that key types read, with the ones they `extends` and `references`. When the tsconfig extends an installed package (`@tsconfig/strictest`, a framework preset), the list keeps `!**/node_modules/**` and does not name that package's tsconfig.
  - `explain` prints every key's params and tags as JSON.
  - Configs take `extends` and `requiredLocales`, in the CLI and in the Vite, Next and Node plugins. The Vite dev server restarts, and Next reloads, when a base changes. An error a TypeScript or JavaScript config throws, such as `locales omits "th", which requiredLocales lists`, prints `[typedintl]` once.
  - New rule `dependency-locale-missing` reports an imported package namespace that misses an app locale. It is `info` by default, so existing checks show a new informational diagnostic and no exit code changes.

  `extends` and `extendConfig` drop keys named `__proto__`, `constructor` and `prototype`. A base from a package (an `extends` that is no `./` or `../` path, a path into `node_modules`, also through a symlink, and any file such a base extends) cannot name a module for typedintl to import: `customRules`, which `typedintl check` runs, an `errors` registry, which `check` and `gen` import when it is a script, and an `extends` of a `.ts`, `.mjs` or other script config, which is imported to be read. The CLI refuses such a base and says to name the module in your own config. Extending a package's JSON config runs none of its code; a package's `.ts` or `.mjs` base runs only when your own config names it in `extends`. Bases named by a relative path are unchanged.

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

- 1312128: Error registries can declare context params: `defineErrors({ ..., context: { productName: p.string() } })`. The client fills them in, from `createErrorClient(registry, { context })` or `bindErrors(registry, { context })` (an object, or a function read on every message), and a server never sends them. Every message, title, action, generic message and support text may use them, typed by their declared types, and a server can't override them. `errorMessages` and `typedintl check` check how they are used, in every one of those slots and in generic copy: a `select` case a boolean or enum context param cannot take (`{unsavedWork, select, ture {…} other {…}}`) is an error (`error-param-type-mismatch` in `check`), and so is a number or date format (`plural`, `selectordinal`, `number`, `date`) on such a param; an enum given one in a code's message is told to print its label or select over its values. `errorMessages(registry, syntax, { part: true })` also checks the generic copy a part holds. To keep a vendored server registry as it is, wrap it: `defineErrors({ name, version, domains: [], extends: [serverErrors], codes: {}, context: { ... } })` and point `errors.registry` at that module (the CLI README shows how). A registry that extends exactly one other and has no `extensions` of its own keeps that one's, in its type too, so `contract diff` sees the server's contract and `codeFromLegacyNumber` and `codeListField` still infer codes on the wrapper. A context the option does not give (a param missing or of the wrong type, or a function that throws) is reported as an `invalid-context` issue through `onIssue`, and a message that uses it falls back to the title or generic copy instead of showing a raw `{placeholder}`. `typedintl check` checks them like code params, and the registry JSON (`typedintl/errors-registry@1`) gains an optional `context` field. They are not part of the contract hash, and `contract diff` lists their changes as `client` changes, outside the version bump check, so a client registry that wraps a server's keeps its name, version and hash.

  Behaviour change: `CreateErrorClientOptions<R>` is now a type alias (the base options plus `context`) instead of an interface, so an `interface` that extends it no longer compiles: for a generic registry it extends `ErrorClientBaseOptions<R>` instead.

  New exports from `@typedintl/core/errors`: the types `ContextRecord`, `ContextDefsOf`, `ContextNameOf`, `ContextInputOf`, `HasContext`, `MergedContext`, `ErrorContextOption`, `ErrorContextOptions` and `ErrorClientBaseOptions`.

- c6f5425: `typedintl()` from `@typedintl/cli/vite` takes `loaderFunctions`: the functions your code hands a module loader to, by the name it calls them by (`["createModuleLoader", "React.lazy"]`). An `import()` with a literal specifier written anywhere in the arguments of such a call resolves only once the words of the namespaces its module reaches have loaded, as if it were wrapped in `loadWithWords`, so code that renders or reads the module right after the load finds its words. Every other `import()` still only starts those words beside the chunk. It applies in the browser and under Vitest; on a server it stays the plain `import()`. A listed call with no `import("...")` in its arguments (`createModuleLoader(load)`) cannot wait, so the plugin warns of it, with its file and line in the source. An `import()` of a variable cannot be followed, since its module is known only at run time. `loaderFunctions` must be a list of names as calls write them (`name` or `a.b`); anything else (a single string, say) throws a `TypeError` when the plugin is set up. The new importer shape is `__typedintl_loadWithWords(() => (__typedintl_preload([...]), import("./x")))`.
- 12a8270: `typedintl import --base <ref>` ports a branch's translation file into the language files in one command. It compares three versions: the file now, its copy at that git revision (`--base <ref>:<path>` names the copy for a file outside the repository), and the language files. Only the keys the branch changed are imported, so text the target changed since stays. A key both sides changed (or the target deleted) stops the import, unless `--on-conflict ours` or `theirs` says which side wins. A list is one value. `--prune` (with `--base` only) also removes the keys the branch removed, never one the file still lists untranslated or fuzzy. It keeps keys the target added below a removed object, names a removed namespace for you to delete, and reports keys other locales still hold. `migrate` notes i18next context keys other than `_male` and `_female` (`greeting_formal` and `greeting_casual` beside `greeting`), which it keeps as plain keys.
- 58600d0: `language-file-form` checks that a language file holds its words and nothing that runs. It reports:

  - code: a function, a class or a method, also among the words, a `let`, a side-effect `import "./x.js"`, a re-export or another statement;
  - a value `check` cannot read without running the file (a call, a computed key, a template with values, a constant that refers to itself), whose words were silently left unchecked before, also in a constant the words do not use (`const id = run("id")`);
  - a destructuring `const` (`const { a } = value`, `const [b = run()] = []`): destructuring runs defaults, computed keys and getters, and words never need it;
  - a key named `__proto__`, `constructor` or `prototype`.

  The new option `["error", { wordsOnly: true }]` also holds a file to type imports, `defineMessages` from `@typedintl/core` and its words written inline in the default export, all of them strings: no named `const`, spread, `as const`, other value import, number, boolean or `null`. The option's type is `LanguageFileFormOptions` in `@typedintl/core/config`.

  Behaviour change: `language-file-form` now reports a destructuring `const`, and a language file with any of the things above now gets a `language-file-form` error.

- 9293177: Catalogs are TypeScript or JavaScript modules only: typedintl no longer loads JSON catalogs, and `export`, `import` and `migrate` work on namespace modules.

  - `typedintl export` without `--in` reads a locale's namespace modules, each key below its namespace (`checkout.title`), and takes the default locale as the source: `typedintl export --format po --locale fr --out fr.po`. A declared locale with no files yet exports the source keys, untranslated. Values it cannot read without running the module, such as a spread of an import, are left out with a warning. `--in` and `--source` also take one language file (`.ts`, `.js`) as well as JSON.
  - `typedintl import --locale fr` merges each namespace's words into its language file of that locale, key by key. It replaces the string literals of the keys that changed and adds the missing ones. Keys the import lacks (a fuzzy PO entry, say), comments, spreads, constants, quotes and formatting stay. Lists merge item by item, and a key a spread gives is written over the spread's value. When a changed key is not a literal, a later spread would override it, or a file does not parse, it stops before writing anything. A new file goes where the `catalogs` pattern puts it, as `{ ... } satisfies TranslationOf<typeof ns>`. `--out <file.ts>` writes one language file. Importing nothing is an error. Exporting a locale and importing the file back leaves the language files byte for byte, in PO, XLIFF and JSON.
  - `typedintl migrate --from i18next`, `--from next-intl` and `--from json` now write namespace modules in one run, even in a fresh project: `defineMessages({ ... })` for the default locale and `satisfies TranslationOf<typeof ns>` for the others. That means one module per `{lng}/{ns}.json` file or namespace-first folder, and one per top-level object of a whole-locale `{lng}.json`. It prints the `catalogs` pattern and the `"#locales/*"` import to set. A language file that exists is left as it is, with a warning, unless `--force`. Namespaces that differ only in case, or that cannot name a file on Windows, are an error, and so is a file whose name or folder names no locale. `--to ts` is the default for every source; `--to icu` still writes ICU JSON.

  Behaviour change: JSON files are no longer catalogs. The default `catalogs` glob is `locales/**/*.{ts,mts,js,mjs}`, and the Vite and Next.js plugins no longer precompile, check or mark JSON files as trusted.

  A JSON catalog is a JSON file where the `catalogs` globs look, named for a locale (one the config declares, else a language tag), that no catalog module of the same locale and namespace has replaced. Other JSON, such as `tsconfig.json`, `package.json` or fixtures, is not one. `typedintl check` reports each JSON catalog as an `invalid-catalog` error that names the command to convert it, and checks the catalog modules as usual. When the project has no catalog modules, it checks nothing else and sets `stats.stoppedAtJsonCatalogs`. The build plugins fail on a JSON catalog, in every syntax, so an app that has not migrated does not build and then fail at runtime.

  Behaviour change: `typedintl migrate --to ts` no longer writes the old forms: plain `as const` objects checked with `satisfies LocaleShape<...>`, and the `index.ts` barrel.

  Migration:

  1. A project with a `{namespace}` catalogs pattern of JSON files runs `typedintl migrate --to namespaces`. It writes the language files, points `catalogs` at them and converts the code.
  2. Any other project of JSON catalogs runs `typedintl migrate --from json --in <dir> --in-place` (or `--from i18next` / `--from next-intl`). Then it sets the `catalogs` pattern and the `"#locales/*"` import that `migrate` prints.
  3. An app that loads whole catalogs (`defineI18n({ messages: en, load: { fr: () => import("./locales/fr.json") } })`) moves its code to namespaces too. It replaces `messages` and `load` with `load: namespaces()` from `@typedintl/core/namespace`. Each `useTranslations("HomePage")` becomes `useTranslations(homePage)` with `import homePage from "#locales/HomePage"`. `typedintl check` lists the keys left to fix.
  4. Once `typedintl check` passes, delete the JSON files: `--in-place` writes the language files next to them and leaves them in place.

- 58600d0: New `readCatalogFile(file, source?)` reads one catalog file synchronously without running it, the way `typedintl check` reads it. It returns the file's `words` (plain objects, lists and strings) and its `messages`, every string by dotted key. A `.json` file is read as JSON. It reads any file, inside a typedintl project or not, which suits tests and scripts. It returns only words, and throws a `SyntaxError` that names the file and the position when it cannot: the file does not parse, exports no object, holds a value only running it gives, holds something that is not words (a function, a class, a method, a number, a boolean, `null`, a constant that refers to itself), has a key named `__proto__`, `constructor` or `prototype`, or nests deeper than the runtime reads.
- fb8cbc5: `typedintl compile` is gone, with everything that only served it. It wrote a module of precompiled ICU messages, a generated file to keep in sync. The runtime parser formats just as fast, so the module saved nothing at runtime.

  Behaviour change: `typedintl compile` now exits 2 and says it was removed. The `compileOut` config key, `compileProject` (and its `CompileOptions`, `CompileResult`, `CompileError` and `CompiledFile` types) from `@typedintl/cli`, and `createICURuntimeSyntax` with `ICURuntimeSyntaxOptions` from `@typedintl/core/syntax/icu/runtime` are removed. A config that still sets `compileOut` fails to load with an error that says to delete it. To upgrade, delete the generated module (`src/i18n/icu.compiled.ts` by default), the `compile` and `compile --check` steps, and `compileOut`. Then pass `icuSyntax` from `@typedintl/core/syntax/icu` where you passed `createICURuntimeSyntax({ compiled })`. The Vite and Next.js plugins still precompile catalogs at build time and keep the parser out of the browser bundle. `@typedintl/core/syntax/icu/runtime` stays as the registry their catalog modules import (`registerCompiled`, `hasCompiled`), so it is now smaller.

- 8984a75: Server words with no code in the app.

  - `serverWords` takes `"auto"`, the new default. A build for Cloudflare Workers (an environment that resolves the `workerd` condition, as `@cloudflare/vite-plugin` sets it) holds no words when its Wrangler config names a static assets binding, or when there is no Wrangler config (then `ASSETS`). The Worker reads each words file from that binding once per isolate, when a request first needs it. It looks under the path of Vite's `base`, and at the root when the file isn't there (where the Cloudflare plugin stores the client build). Nothing to write in the Worker's entry.
  - The Worker imports `cloudflare:workers` only when it reads a file and the app set no reader, so a built Worker still loads in Node with a `readWordsWith(...)` of the app's own. That reader always wins.
  - The build fails when the config `@cloudflare/vite-plugin` resolved (`wrangler.json`) names another assets binding, or none. Every other server build (Node) keeps its words as code, as before. So does a Worker whose config names no binding, or whose `base` is a full URL, with a warning.
  - On Vite 7 and later, when a server environment reads the client's words files, the client is built just before it, once, even under a builder that builds the Worker first (`@cloudflare/vite-plugin`'s). Other plugins' `buildApp` steps, such as Nitro's, which empties its output folder, run first. Vite 6 has no `buildApp` hook: build the client first there.
  - A server build that read the client build fails when a file it reads or hints, in any locale, is missing from the client's output folder (or from below its base path there). The message names each file, its locale and namespaces, and the cause.
  - With a relative `base`, or an `experimental.renderBuiltUrl` that decides URLs at run time, the server keeps its preload hints: `namespacePreloadLinks(set, { code, locale })` hints each file under the URL of the page's own code chunks. A file that `renderBuiltUrl` names by URL is hinted at that URL. Before, these builds gave no hints and warned.

  Behaviour change: `serverWords` defaults to `"auto"`, where 0.5.0 defaulted to `"bundled"`. A build for Cloudflare Workers now holds no words in its code and reads them from its static assets binding; set `serverWords: "bundled"` to keep them as code. Node builds are unchanged.

  Behaviour change: `serverWords: "client"` with no client build to read now fails the build. Before, it kept its words as code with a warning.

- 1312128: New rule `zod-check-params` (a warning): zod drops the `params` option of its built-in checks (`.min()`, `.max()`, `.email()`, `.startsWith()` and the rest, `z.string({ params })`, `z.email({ params })`, `z.minLength(n, { params })`), so a translated message never sees those values. The rule reports such a `params` and says what keeps them: the values in the message (`msg("key", values)`, an encoder's values), or `.refine()` / `.superRefine()` / `z.custom()`, which keep params. Only a schema's options object is read: a `params` key in `z.object({ params: … })`, in a mask such as `z.pick(schema, { params: true })` or among enum values is data, and is not reported. Only a call on a zod schema is read (`z.string().max()`, a schema held in a name), not a method of the same name on another object (`api.max(10, { params })`). Data passed to the function forms (`z.parse`, `z.safeParse`, `z.parseAsync`, `z.safeParseAsync`, the `encode` and `decode` families, `z._default`, `z.prefault`, `z.catch`) is not reported. It follows zod imported under any name (`import * as zod`, `import { z as v }`) and check functions imported by name (`import { email } from "zod/mini"`).

  Behaviour change: `zod-check-params` is a warning, so it newly fails `typedintl check` only with `failOnWarnings`.

### Patch Changes

- ddc34e6: `duplicate-key` also reports a key written twice in one object literal of a TypeScript or JavaScript catalog module (the later one wins).

  Behaviour change: a project that was clean can newly fail `typedintl check` with `duplicate-key`, an error. Delete the key that loses.

- 9af1096: A catalog module nested deep enough to crash the parser no longer crashes the process. `oxc-parser` recurses natively and dies with a signal, which leaves no error to catch, on input nested a few hundred to a few thousand levels deep, with brackets or without them (`!!!…`, `1+1+…`, `1?1:1?…`, labels, `if` chains, templates, generics, functions). Every parse of a catalog module now goes through a gate: in `check` (also for `language-file-form`), `loadCatalogs`, `readCatalogFile`, and the bundler plugins' namespace detection.

  The gate reads a module exactly, without recursion, and scores it: 7 for each level of its deepest bracket nesting, plus the weight of every operator token in the file (most weigh 1; those that nest the parser deeper weigh up to 8: `namespace` and `module` 8, `<` 7, `for` 6, `async` 5, `yield` and `is` 4), with no count ever going down. A module it reads on plain ASCII with a score of at most 1,000 parses in-process, as before; under that cap, every construct measured stays under a third of the depth that crashes it on a 1 MB stack, `for` chains and `async (` nesting included. Every other module is parsed first in a separate Node process, on a worker thread with a third of a 1 MB stack: one past the score, or one holding code the gate does not read on ASCII alone (a character outside ASCII but a leading BOM, an escape outside strings and comments, `#`, an HTML-like comment, a regex or a division, a string that does not end on its line, or, where the dialect reads JSX, a `<` that may open an element). In a `.tsx` file a `<` right after a name, a literal or `]` compares or opens type arguments, so `.tsx` catalogs with generics such as `Record<string, string>` stay in-process. When the child's parse returns, the module parses in-process as before; the child's answer is kept per file and content, so a module costs at most one process start however often, and by whichever part of typedintl, it is read (the namespace and locale rules read a `.js` catalog as the catalog reader does, with JSX, not as TypeScript). The child does not load `NODE_OPTIONS` or other `NODE_*` settings, and parses with raw transfer where that works, as the catalog reader does, so large files that read before still read. Catalogs as people write them stay in-process: all of about 7,400 language files in a large project do.

  Behaviour change: a module the child does not parse is reported as a catalog that does not parse (`invalid-catalog` in `check`, a `SyntaxError` from `readCatalogFile`), with a message naming why, and the bundler plugins do not read it as a namespace. That covers a module that would have crashed the process ("nested too deep to parse safely: the parser crashed on it"), and also some valid modules that read before:

  - one that parses on the main thread's stack but nests deeper than a third of a 1 MB stack holds (about 90 nested functions, 110 nested templates, 150 nested generics, or several hundred levels of most other constructs);
  - one whose child takes longer than 10 s, plus 1 s per 10 MB of source ("timed out after N s parsing in a separate process"), as on a heavily loaded machine, or on macOS when the crash reporter holds a crashed child;
  - one whose child cannot start, for example where starting a process is not allowed ("could not be parsed in a separate process (EAGAIN)");
  - one whose child fails another way, such as running out of memory ("could not be parsed in a separate process (exit code N: …)");
  - one the parser cannot hand back, where raw transfer is missing (a tree too large for a string: "could not be parsed in-process (…)").

  On Windows, where the child's small stack may not be honoured, the first module the gate is not sure of in a process is preceded by one more process start (not per module): a parse of a nest known to crash on that stack. If that parse survives, a child's parse proves nothing, so such a module is parsed in-process only if its score is under twice the cap, counting what the gate cannot read at its heaviest weight and the rest of that line as code (string, comment or not, no bracket closing), or the rest of the file once a quote, a backtick, a `\` or a block comment opens on that line, or a `}` ends a template's `${` there (the next line is template text); a shallow module the gate is unsure of (a regex, a `#`, an escape, a non-ASCII name) still reads. Otherwise it is refused as a catalog that does not parse, with a message saying the system gives no small stack to try it on.

- ded3a2b: Behaviour change: `@typedintl/cli` no longer exports `scanSourceFiles`, and the internal run options are no longer part of `CheckOptions`. Custom rules come from the `customRules` module of the config.
- 53c67ce: `// typedintl-ignore-next-line -- reason` silences a translation call written over several lines when it is above the call's first line or above the line of its key. Before, a comment above the key's line silenced nothing, and the call's `dynamic-key` was still reported.
- e149772: `@typedintl/core` and `@typedintl/cli` always release together at the same version, and the CLI's peer dependency on core is that exact version. The CLI uses core's internal entry, which may change in any release. Upgrade both together: `pnpm add -D @typedintl/cli@<version> && pnpm add @typedintl/core@<version>`.

  `typedintl --help` shows `export --in` as optional and lists `import --locale`.

  Behaviour change: a CLI paired with a different version of core now fails at install, as your package manager reports the unmet peer dependency, where the CLI's range used to accept other core versions and could fail at run time.

- 1b7b9a2: `import` no longer writes a file into the wrong locale, and `migrate` no longer overwrites JSON.

  - `import` reads the file's language (PO `Language:`, XLIFF `target-language`) and refuses, with an error naming both, when it is not the locale it writes into, `--locale` or that of the `--out` language file. `pt_BR` and `pt-br` count as `pt-BR`. A file that declares a region of a bare language target, written in the same script, is taken (a PO `Language: de_DE` or `de_AT` into `--locale de` or a `de` language file, `zh_CN` into `zh`). Another language, another region than the target names, or a region or script the language is not written in (`zh_TW`, `zh_HK` or `zh_Hant_TW` into `zh`) is refused. Behaviour change: a French PO imported into the German file used to overwrite it and exit 0.
  - `import --format` is inferred from the extension of `--in` (`.po` or `.pot`, `.xliff` or `.xlf`, `.json`), and `export` from that of `--out`. Behaviour change: `export --out file.json` and `--out file.xliff` used to write PO and now write JSON and XLIFF. Behaviour change: `import` of a file whose extension names none of them used to read it as PO, and now asks for `--format`.
  - `import --base --prune` keeps a key that a spread in its object, or a computed key, still supplies, and refuses instead of removing it. The refusal says to remove the key from what the spread supplies (and from the object, if written there); doing that, then importing again, succeeds.
  - `migrate --to icu --out` leaves a JSON file that exists as it is, with a warning, unless `--force`, also when `--out` is the inputs' own directory. Behaviour change: it used to overwrite it. `--in-place` still rewrites its inputs.
  - The build and dev plugins insert their imports after a hashbang and after `"use client"` or `"use server"`, not before them, where they broke the build.
  - `contract` keeps the port of an https remote in the lock, and its success line no longer starts with "Error". Behaviour change: a remote on `https://host:8443/repo.git` used to be locked as `https://host/repo.git`.

- 9c874fc: `import`, `export` and `migrate` never lose or corrupt a translation file.

  - A language file that cannot be read (no permission) is no longer taken for a missing one and replaced: `import` stops, and `migrate` leaves it as it is, with a warning.
  - `import` and `migrate` write their files as one change: each goes to a temporary file next to it, and they are renamed over their targets only once all are written. A file that is refused (a symlink, outside the root) or cannot be written (a read-only directory) writes nothing.
  - An imported JSON number or boolean is refused, naming its key, and so is a key written both dotted and nested (`"checkout.title"` beside `checkout: { title }`). `null` counts as untranslated. `migrate` writes a number or a boolean as its text and leaves out `null`, with a note. Before, both wrote values that fail the type check. Behaviour change: an import with such a value now stops with an error, where it was written.
  - `import` gives the words the default locale's shape: an object keyed `0`, `1` stays an object and a list stays a list, so an unchanged PO or XLIFF round trip of either leaves the file as it is. A list translated in part is completed from the language file, or left out of a new one with a warning. Flat JSON keys (`"checkout.title"`) go where the default locale nests them.
  - In a locale other than the default, `import` leaves out keys the default locale lacks, with a warning: the file's `satisfies TranslationOf` would reject them.
  - `import --locale` refuses a locale the config does not declare. `migrate` fails when no JSON catalog matches. Behaviour change: `import` used to accept any locale, and `migrate` with nothing to convert used to succeed. JSON with a byte order mark is read.
  - `constructor` and `prototype` are imported like any other key. Only `__proto__` is dropped.
  - `export` reads a catalog module whose default export is `export { words as default }`, and so does `check`. Before, it read another export or nothing.
  - A namespace's key that lies where a deeper namespace is (`payment` in `checkout` beside the namespace `checkout.payment`) makes `export` and `import` stop, since an exchange file cannot tell their words apart. `check` reports it as `duplicate-key`. It is an error where the two collide: the app merges both namespaces into one tree, so a message where the other has words, or a key both define, shows whichever loaded last. Keys beside each other (`payment.foo` in `checkout`, `bar` in `checkout.payment`) both survive, so `check` warns.
  - XLIFF keeps a carriage return in a message, as `&#13;`.

  Behaviour change: `typedintl check` newly fails, with `duplicate-key`, on a namespace's message where a deeper namespace of the same locale has words, or below one of its messages; a key beside the deeper namespace's keys is a new warning, which fails `failOnWarnings`. Move the key into that namespace, or rename it.

- b693089: A route's code outside components now finds its words loaded, with no preload to write. The Vite plugin follows the imports of a TanStack Router or Start route's `beforeLoad`, `loader`, `head`, `scripts` and `headers`, and of a React Router route module's loaders, actions and `meta` (not their components, which `useTranslations` already waits for), and loads the namespaces they reach before that code runs. On TanStack, `beforeLoad` starts them all and each option waits for its own, in the route's locale (its `$locale` or `$lang` param, else the router context's `locale`, else the request's), recorded on the request's namespace set so the page sends them. On React Router, each loader and action waits for them, and in the browser they also start as the module evaluates. Under Vitest, they load as each route module is imported, so a test can call `head()` or `meta()` directly. `TYPEDINTL_DEBUG_ROUTES=1` logs each route's reads. Before, those reads rendered their keys until something else loaded the words.

  A route's reads follow the exports it imports. `import { siteHead } from "./head"` in a route's `head`, `loader` or `beforeLoad` (or a React Router loader or `meta`) loads the namespaces `siteHead` reaches, through the functions and modules it calls, and not those of the module's other exports. The words a route's component uses, which start with the route, are worked out the same way. Code a module runs as it is imported, and the code each module it imports runs, counts for every export of it, as does an import another Vite plugin adds to the module (its served or built code is compared with its source). A module that cannot be read by name counts whole: a namespace import, a side-effect import, an `import()`, a file that is not JavaScript or TypeScript, a module using `import.meta.glob`, or an export the plugin cannot find. Code that reaches words in a way the plugin cannot follow by name (a function handed around through a registry) keeps loading them itself (`await intl.loadNamespace(...)`).

  Nothing changes for an app that already preloads: those calls keep working, and loading twice costs nothing. The runtime the plugin's code calls (`routeReads`, `withReads`, `readsLoaded` from `@typedintl/core/internal`) is internal, not for hand-written code.

- b1f5722: Runtime safety nets for data TypeScript can't vouch for. New public API: the `strictParams` option, the `ParamKind` and `StrictParams` types, `SyntaxAdapter.paramKinds`, and the `invalid-param` reason.

  Outside production, `createIntl` checks each param against what its message needs, and flags only values that render wrong: a missing param, `null` or `undefined`; anything but a number, bigint or numeric string for `plural`, `selectordinal` and `number`; anything but a valid `Date`, a number or a date string for `date` and `time`; an object or function where text goes. A bad value still renders as before, is reported to `onMissing` with `reason: "invalid-param"` (with `param` and `expected`) or `"missing-params"`, and warns once per message. `strictParams` is `"warn"` by default, `"throw"` or `false`; `createTestIntl` defaults to `"throw"`. Production builds drop the check whole. The Vite plugin and `withTypedintl` (Next.js, through `compiler.define`) define `__TYPEDINTL_DEV__` on their dev servers, so the check also runs in the browser there.

  When an app sets no `missing`, a message no language has now renders `""` in production (`NODE_ENV=production`) instead of its key. The main language's text is still used when it has the message, `onMissing` still hears every miss, and development keeps the key. An app that sets `missing` keeps what it set; a `missing` function that throws answers what the default would (`""` in production, the key elsewhere). Production must say it is production: set `NODE_ENV=production` or have your bundler replace `process.env.NODE_ENV` (watch unbundled Cloudflare Workers with `nodejs_compat`, and Bun). Where there is no `process` and nothing replaced `process.env.NODE_ENV` (it is read as written, so bundlers do), or reading it throws (Deno without `--allow-env`), the default `missing` counts as production and renders `""`, the same rule form errors follow, so a browser bundle and the server it hydrates from agree. The server's `NODE_ENV` must match the client build's, or hydration fails on a miss.

  Behaviour change: `MissingTranslationEvent["reason"]` has a new member, `"invalid-param"`: an exhaustive `switch` over it no longer compiles until it handles the new case.

  Behaviour change: outside production, `onMissing` and `createTestIntl().missing` receive new events: `invalid-param`, and `missing-params` from the simple and i18next syntaxes too. Code that counts or asserts these events sees more.

  Behaviour change: outside production, a bad param logs a new `console.warn` (once per message), and in tests `createTestIntl` throws on one. Pass `strictParams: "warn"` or `false` to keep a test that passes bad params on purpose.

  Behaviour change: in production, a miss with no `missing` set renders `""`, not the key.

  Behaviour change: Deno without `--allow-env` now runs as production for typedintl's development warnings (they threw) and for the default `missing` (`""` for a miss).

  Behaviour change: the development warnings for two loaded versions (React provider) and for `formatMessage` share the param check's guard: they show in a Vite dev browser, and never in Deno.

- 58600d0: `typedintl-ignore-next-line` counts only when it opens the comment (after a JSDoc-style `*`, if there is one). A comment that only mentions the directive, such as a note in a config or in prose, no longer silences the next line or reports `stale-suppression`.

  Behaviour change: a comment whose directive follows other words (`// see typedintl-ignore-next-line`) no longer counts as a suppression.

- 31b4578: Under Vitest, the plugin no longer has Vitest transform a module that Vitest loads with Node: a dependency, a module in one of the project's `deps.moduleDirectories`, or one its `server.deps.external` names (unless `server.deps.inline` names it), read from each project's resolved config. The hoisting walk of an `import()` used to read such a module through Vitest's module graph. After `vi.resetModules()`, a `vi.importActual` of it in a `vi.doMock` factory then came back empty on a cold cache. Vitest runs these modules untransformed, so no namespace of theirs could start: no words are lost.
- Updated dependencies [013a918]
- Updated dependencies [65be5f4]
- Updated dependencies [1adcfe7]
- Updated dependencies [50ad5ce]
- Updated dependencies [125db07]
- Updated dependencies [727bd52]
- Updated dependencies [1312128]
- Updated dependencies [1312128]
- Updated dependencies [1312128]
- Updated dependencies [013a918]
- Updated dependencies [a39efbc]
- Updated dependencies [013a918]
- Updated dependencies [1312128]
- Updated dependencies [64c1152]
- Updated dependencies [e27d8bb]
- Updated dependencies [58600d0]
- Updated dependencies [1bad1a3]
- Updated dependencies [47e611f]
- Updated dependencies [bb5de67]
- Updated dependencies [bb5de67]
- Updated dependencies [bb5de67]
- Updated dependencies [b1a46fc]
- Updated dependencies [7df0f81]
- Updated dependencies [b1a46fc]
- Updated dependencies [426dc43]
- Updated dependencies [013a918]
- Updated dependencies [013a918]
- Updated dependencies [b1a46fc]
- Updated dependencies [4bbcb9a]
- Updated dependencies [fb8cbc5]
- Updated dependencies [b1a46fc]
- Updated dependencies [de6eb87]
- Updated dependencies [b693089]
- Updated dependencies [47e611f]
- Updated dependencies [b1f5722]
- Updated dependencies [8984a75]
- Updated dependencies [bb5de67]
  - @typedintl/core@0.6.0

## 0.5.0

### Minor Changes

- 26356f6: Under Vitest, the Vite plugin now starts a lazy chunk's words beside its `import()`, as it does in builds and in the browser. A test that renders a screen through `lazy(() => import("./screen"))` finds its words loading with its code, at any depth of lazy imports, so it no longer has to list those namespaces by hand, and nothing loads while the screen renders. Before, Vitest got no preload at all: a real app's test had to name 19 namespaces, and the list went stale whenever the screens changed. What a route loads before it renders (its loader's preload) the test still loads itself.
- 936090b: An app's client build with the Vite plugin now writes the words of its namespaces as data, not code: one JSON file per locale for the namespaces a page uses (`assets/typedintl-<locale>-<group>.json`), which the browser fetches. A namespace's definition in the entry is its id and that one file name, with no `import()` per locale, so the entry shrinks: in an app of 20 namespaces in 12 locales it is about 2.4 KB gzip smaller, and the definitions cost about 290 B instead of 3.2 KB. A words file stores each message's text once. Words that are more than plain data (a language file that imports from the app, or holds a value JSON cannot) stay code, as before. Library builds, development, Vitest, Next.js and the Node register hook are unchanged.

  New option `typedintl({ serverWords: "client" })`: the server build holds no words either. It reads the client build's words files when a request first needs them, through a reader the app sets once at startup with `readWordsWith(...)` from `@typedintl/core/namespace`: `wordsFromAssets(env.ASSETS)` on Cloudflare Workers (or any function from a URL to a `Response`), `wordsFromDirectory("dist/client")` in Node. Each file is read once per process or isolate, requests that wait for the same file share one read, and a failed read is tried again. Use it for a server with a size or module limit: a Worker's script then carries code only, and a deploy holds each language's words once. The default, `"bundled"`, keeps the words in the server's code, since the server must be able to reach the client's files at run time. A namespace that no client code imports stays in the server's code.

  Breaking changes:

  - `namespacePreloadLinks` returns `{ rel: "preload", as: "fetch", crossOrigin: "anonymous", href }` for a words file (`{ rel: "modulepreload", href }` only for words that stayed code). Spread each link onto the element: `<link key={link.href} {...link} />`. A `<link>` written with `rel` and `href` alone would preload the file without the browser reusing it.
  - The client build no longer writes `.vite/typedintl-namespace-chunks.json` into its output folder, so the map of the build is not served. The server build gets it in memory (one build of both environments) or from Vite's cache folder (`node_modules/.vite/typedintl/`), which a server built by a separate command reads with `clientOutDir` as before. Build the client before the server on the same machine.
  - Words chunks named `typedintl-<locale>-<hash>.js` are gone for plain-data words; anything that matched those file names (cache rules, bundle checks) should match `typedintl-*.json`. The files are named like any hashed asset (`typedintl-<locale>-<hash>.json`), so a cache rule for `<name>-<hash>.<ext>` covers them: serve them with the same long cache lifetime as the chunks.
  - A page's Content Security Policy must allow `fetch` of its own assets (`connect-src 'self'`, or the CDN the assets are on), which the words now use in place of a script import.

### Patch Changes

- cd8d81d: `typedintl check --workspace` no longer reports `language-file-import` for the relative path to a namespace that its package closes to others with a `null` export (`"exports": { "./locales/secret": null }`). `typedintl migrate` keeps that relative path because no package name can reach the namespace, and the check used to suggest a subpath that cannot resolve. A namespace whose subpath another entry still opens is reported as before.
- 1e548b0: Under `vite dev`, an app served under a base path (Vite's `base`, such as `/app/`) got no namespace preload on any lazy route: the plugin looked up the served imports (`/app/src/...`) in Vite's module graph with the base still on them and found nothing. Routes rendered only in the browser then loaded their words during render. The base is now taken off first, so dev preloads match the build's. A lazy import of a virtual module (`import("virtual:...")`) no longer fails the importing file's transform in dev either: the walk skips modules that are not files. Builds were not affected.
- 637e10b: The preload links now name the words of the app's entry chunk on a server's first request. Words that the entry chunk itself renders, such as the root route's, were left out of the chunk map, so `namespacePreloadLinks` never hinted them from a route's `head()`, and the links rendered after the page missed them on the first request of each server process. A real app loaded 48 KB of words late on every page. The entry's chunk now lists its own namespaces. A namespace that a route definition in the entry reads for its page (its `head()` or loader) is listed for the page's chunk instead, so a page never hints another page's words. That page's chunk now lists it even when the bundler put the namespace's module in the entry, as it does for TanStack Start's split route files; before, such a page's words were hinted only once a loader had preloaded them.
- 3cb334a: `typedintl migrate --from json` in a project of namespace modules no longer writes an aggregate `index.ts` that nothing imports, and no longer writes the new namespace in the old form. Each catalog becomes a language file of the namespace the config's `catalogs` pattern names at its path, like its siblings: `export default defineMessages({ … })` for the main language, and `export default { … } satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/<namespace>"` for the others. A project with a whole catalog still gets `index.ts`, its catalog to pass as `messages`.
- 80a9ee3: `typedintl check` now reports a language file whose main-language file is gone, as the new `orphan-language-file` error. Before, a file such as `locales/promo/th.ts` (`satisfies TranslationOf<typeof promo>`) passed the check after `locales/promo/en.ts` was deleted or renamed, though nothing loads or checks its words: only `tsc` caught it. The rule can be set in `rules` like any other (the config's rule names include it).
- 742e350: `vite build --watch` now rebuilds when a language file that was deleted is written back on its own, as a git branch switch does. After the delete, no module imports the file, so the bundler stopped watching it, and the output lacked that language until some other watched file changed. The plugin now watches the removed file until it is back. Each build in the meantime warns that it lacks that language: `src/locales/de/home.ts was removed: this build has no "de" words of namespace "home" until it is back.` Dev servers were not affected.
- Updated dependencies [c15ca44]
- Updated dependencies [80a9ee3]
- Updated dependencies [485d57b]
- Updated dependencies [76c2841]
- Updated dependencies [936090b]
  - @typedintl/core@0.5.0

## 0.4.1

### Patch Changes

- d10b322: `bundledWords(ns)` from `@typedintl/core/namespace` reads a namespace's words in every language, synchronously and with no i18n instance: for an error page outside the provider, a chunk that failed to load, or a `missing` callback. The namespace's main-language file opts in with `defineMessages({ ... }, { bundled: true })`; the Vite plugin, `withTypedintl` and the Node register hook then build every language's words into the code that imports it, in one copy, with no words chunk, preload or payload of its own, and it counts as loaded in every locale. Every importer ships every language, so keep such namespaces small. The words are frozen, and a language file with no words in its default export throws, naming the namespace and the language, rather than show the main language. In an import cycle (a language file that imports a module that reads the namespace) the error says so.

  `typedintl check` counts `bundledWords(ns)` as a use of the whole namespace, and reports `defineMessages` options that are not a literal `{ bundled: true }`. `typedintl migrate --to namespaces` turns a record of language files imported by path (`{ en, th }`) into it, without the type written on the record, and lists a file that reads them another way, left as it was.

- d10b322: `typedintl check` resolves `#locales/…` in a file of another workspace project (pulled in by `include: ["../../packages/ui/src/**"]`) through that file's nearest `package.json`. It reported such an import as `indirect-namespace`, or took the app's own namespace of the same name for it.
- d10b322: `typedintl check --workspace` passes or fails by the findings it reports. It exited 1 with "0 error(s)" when a package's only error was a shared key that another package uses: the finding was dropped from the report, and the package still counted as failed. `passed` and the counts, for the workspace and for each entry of `packages`, now come from the merged findings, with each package's own `failOnWarnings`. Each finding counts once, for the package whose file it is in, so the packages' counts add up to the total.

  When several packages report one finding of a shared file, the severity of the package that owns the file now wins, whether it is the higher or the lower one. In 0.4.0 every package's own severity counted, so an app with the rule at `error` failed the run on a file whose own package has it at `warning`; set the rule where the file is to decide for everyone. When the owning package does not report the finding (it has no typedintl config, or has the rule off), the strictest package that does decides: the highest severity, then `failOnWarnings`. The order of the packages never changes the result.

- d10b322: The Vite plugin and `withTypedintl` build a main-language file that reads another module's value inside `defineMessages()` (`defineMessages({ title: BRAND })`, with `{ bundled: true }` or without). With ICU messages precompiled, the module they emitted had a syntax error and the build failed. On Turbopack such a file, and a module matched by `exclude`, now import the ICU parser by a path Turbopack resolves.
- d10b322: `typedintl migrate --to namespaces` skips the files git ignores (build output such as `.tanstack/`, generated code): it no longer edits them, reports them or lets them decide how the app moves. It still reads what they import, as it does in every other file of the workspace, and keeps a barrel, an index or a JSON catalog one of them imports. A language file the config lists is converted even when git ignores it. `check` and `extract` never walk `.tanstack`, `.nitro`, `.vinxi` and `.wrangler` folders, as they skip `.next` and `.output`.
- d10b322: `typedintl migrate --to namespaces` lists what reads a main-language file as plain words (`expect(words()).toEqual(en)`, `en.title`, through a barrel, `typeof en`), by file and line. The file's default export is a namespace after the run, so such code stopped having the words with no error. Each barrel line that re-exports such a file is listed as well, in every form (`export … from`, `export * as`, an import exported by name or as the default). It looks in every script of the workspace, in packages with no typedintl config too (a service, a Node script), which it never edits, and keeps the files they import. `require("…")` counts as an import.

  A JSON catalog that stays next to the `.ts` file with its words, because something still imports it, is listed with what imports it, on every run until it is gone.

- d10b322: `typedintl migrate --to namespaces` replaces 0.3's check (`as const satisfies LocaleShape<typeof en>`) wherever a language file writes it on its words: on a `const` the file exports, as that `const`'s type or in a statement of its own, inside `defineMessages()`, under another name of `LocaleShape` or through `import * as`, and next to a `satisfies TranslationOf<…>` an earlier run wrote. The `en` import only the old check read goes with it. A check of a part of the words (`LocaleShape<typeof en>["cart"]`) is listed by file and line, as any other use of `LocaleShape` left in a language file is.
- d10b322: `typedintl migrate --to namespaces` keeps open every path into a package it gives a `"./locales/*"` export. A package with no `exports` got a closed map, so `import "@acme/ui/src/string/parse.ts"` in a Node script failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`; it now has `"./*"` as well, and its `types` in `"."`. In a package with `exports`, the new entry hid language files an existing pattern opened (`@acme/ui/locales/checkout/en`); they keep their own entries, and no entry it had goes. What the package closes with `null` (`"./locales/secret": null`, `"./locales/secret/*": null`) stays closed and is listed; a package that imports such a namespace keeps a relative path.
- d10b322: `typedintl migrate --to namespaces` reads what a file imports from its parsed code. A `from "x"` in a comment or a string no longer counts as an import, which kept unused barrels, reported aliases nothing imports, or moved an app that only mentions the split loader.
- d10b322: `typedintl migrate --to namespaces` lists every `preload(locale)` call that names no namespaces under "left to review": it loaded the whole locale before, and loads nothing under `load: namespaces()`.
- d10b322: `next dev` shows new words when a module that a language file imports changes (a product name, a shared label). The namespace kept the words it had loaded until a language file itself was edited or the server started again.
- d10b322: `vite build --watch` rebuilds a namespace as the other kind when `{ bundled: true }` is written or removed, and when a language file is removed (which failed the build). A language file written back on its own starts no rebuild: the next edit of a watched file picks it up. On Vite 6 and 7 a rebuild also computes again what each `import()` preloads.
- Updated dependencies [d10b322]
- Updated dependencies [d10b322]
- Updated dependencies [d10b322]
- Updated dependencies [d10b322]
  - @typedintl/core@0.4.1

## 0.4.0

### Minor Changes

- 9684408: A namespace is its catalog module, imported by a name that holds no language. A package maps its namespaces once in `package.json`: `"imports": { "#locales/*": "./src/locales/*/en.ts" }` (the config's `catalogs` pattern with the default locale), and code imports and passes the value: `import checkout from "#locales/checkout"`, then `useTranslations(checkout)`, `useTranslations(checkout, "payment")`, `t.scope(checkout)`, `t.scope(checkout, "payment")`, `await intl.loadNamespace(checkout)`, `formErrors(checkout)` or `formErrors(checkout, "payment")`, `bindErrors(registry, { namespace: errors })`, `getTranslations(checkout)` (Next.js). A workspace package that shares its namespaces also exports `"./locales/*"` with the same target, so an app writes `import button from "@acme/ui/locales/button"`. Types come from the import alone: no catalog index, no catalog type, no generated file. The main language's file (the config's default locale) default-exports `defineMessages({ ... })` (no `as const`) and is checked by nothing; each other language's file default-exports its words as a plain object, checked against it in the same statement: `export default { ... } satisfies TranslationOf<typeof checkout>`, with `import type checkout from "#locales/checkout"`. `TranslationOf` asks for the same keys and, in each message, each top-level placeholder of the main language's message by its whole name (`{name}` or `{name, ...`, with or without a space inside the braces: `{ name }`) and each tag with its end (`<link>...</link>`, `<br/>`); ICU branch text is free. It is the first gate, as you type: what only parsing the translation finds (a placeholder the main language lacks, an escaped `'{name}'`, one written only inside a branch) is left to `typedintl check` (`icu-parity`), the full one. Leaving `defineMessages` out of the other languages keeps type-checking close to a whole-catalog app's: for 564 namespaces in 12 languages, TypeScript 7 checks about 18% slower than with 0.3's catalogs (TypeScript 5.9 about 30%), against about 50% (80%) slower when every file called it. An app opts in with `defineI18n({ config, load: namespaces() })` from `@typedintl/core/namespace`, so an app with a whole catalog does not bundle the runtime.

  - The `typedintl()` Vite plugin resolves each import of a default-locale catalog module to a handle that loads the namespace per locale, in a build, under `vite dev` and under Vitest alike (it resolves only imports whose last segment can name a namespace, so every other import is resolved once), hoists a lazy route's namespaces beside its `import()`, groups each route's words into one chunk per locale (a Rolldown `codeSplitting` group on Vite 8, whose chunks carry their own copy of the Rolldown helper that hands over their namespaces, so a words import preloads nothing else and the entry keeps no table of preload URLs; `manualChunks` on Vite 6 and 7; library builds are not grouped), updates a namespace in place when its file changes in development, and writes a chunk map into the build output (`.vite/typedintl-namespace-chunks.json`). `namespacePreloadLinks(set, { code: routeChunks(router), locale })` from `@typedintl/core/namespace/chunks` renders hints for a route's chunks on a cold server's first request too. Workspace packages with their own config are resolved and named by their own config.
  - `withTypedintl` does the same resolution under webpack and Turbopack (Next 16), and `node --import @typedintl/cli/register` under plain Node. Without any of them, a handle carries the default locale's words.
  - `typedintl check` follows the imports (through `package.json` `imports` and `exports`), with new rules: `indirect-namespace` (a namespace argument that is not a default import of a catalog module), `unused-namespace`, `namespace-member-read` (`checkout.title` off a handle), `locale-imports-entry` (the `#locales/*` entry is missing, points at another locale, or does not follow the catalogs pattern; a shared package lacks its `./locales/*` export), `language-file-import` (code imports a language file by its path) and `language-file-form` (a language file departs from its form; after a change of the default locale it names the files to swap). It never rewrites a file.
  - `typedintl migrate --to namespaces` moves an app or a workspace over with no hand edits, and a second run changes nothing: it writes the `#locales/*` entry (and a shared package's `./locales/*` export), imports each namespace by name from call sites that named it as a string or imported a language file by its path, gives every language file its form (JSON catalogs become `.ts`, and the forms swap after a change of the default locale), sets `defineI18n` to `load: namespaces()`, rewrites `ignoreUnused` patterns to package-qualified ids, and removes config keys and bundler word grouping that no longer apply. What it cannot convert (a namespace chosen at run time, `msg("ns.key")`, `<T id="ns.key">`, a whole-catalog type) it reports with its file and line. Apps with a whole catalog are left as they are.

  Breaking: `@typedintl/core/split` (`splitNamespaces`, `splitCatalog`, `splitCatalogByNamespace`) and `@typedintl/core/split/chunks` are replaced by `@typedintl/core/namespace` and `@typedintl/core/namespace/chunks`; string namespaces only remain for whole-catalog apps. The config's `catalogTypes`, a `catalogs` entry's `mount` and `namespaces`, the Vite plugin's `freezeCatalogs` and `@typedintl/cli/vite/client` are removed. The TanStack Start provider's `onUnpreloaded` no longer warns by default.

### Patch Changes

- 7118963: Namespaces: development and tests behave like a build.

  - Under `vite dev` the plugin hoists a lazy route's namespaces beside its `import()` as a build does, in the browser's code (not SSR, not Vitest), and again after a file change, so no namespace starts loading during render. The importer's shape, `(__typedintl_preload([…]), import("x"))`, is documented as stable.
  - Under Vitest and `vite dev`, a namespace's default-locale words load whichever locale loads first and whatever the import order, also on a warm Vitest run: each locale's words are loaded under a URL of their own (`<file>?typedintl-words`).
  - `vitest related <file>` and Vitest's watch mode run the tests that use a namespace when any of its locales' files changes (the default locale's included).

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

- Updated dependencies [9684408]
- Updated dependencies [fa5964b]
- Updated dependencies [7118963]
  - @typedintl/core@0.4.0

## 0.3.1

### Patch Changes

- 0022d30: A config or registry module edited twice within the file system's timestamp resolution is reloaded: the CLI now busts Node's module cache by the file's content instead of its modification time, so a long-lived process no longer reads the earlier version.
- 8772dd1: The CLI now checks every package matched by quoted pnpm workspace globs, including brace patterns in inline lists.

  Split catalogs now retry failed base loads and keep fallback translations for literal keys such as `step_one` during hydration. Large catalogs index nested namespaces to speed up the first request. A throwing TanStack Start `onUnpreloaded` callback is reported on the server (`reportError`, else `console.error`) instead of becoming an unhandled rejection, and the browser still receives the rendered namespaces.

  Formatter caches respect eviction even with reused options. The cached Intl getters no longer share a formatter between options that differ only in inherited, non-enumerable or object-valued fields, and reading a cached `undefined` refreshes its recency.

- Updated dependencies [8772dd1]
  - @typedintl/core@0.3.1

## 0.3.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [b05e16d]
- Updated dependencies [b05e16d]
  - @typedintl/core@0.3.0

## 0.2.1

### Patch Changes

- 33ae34c: Both packages ship their `CHANGELOG.md`, so the release notes of an installed version are in `node_modules`.
- 33ae34c: The config takes `overrides`, rule severities for the findings in some files: `overrides: [{ files: ["src/admin/**"], rules: { "hardcoded-text": "off" } }]`. `files` are globs relative to the root, matched against the source or catalog file a finding is in; the last entry that matches and names a rule wins over `rules` and `strict`. An unknown key or rule ID in an entry is an error, as in `rules`. `defineConfig` (`@typedintl/core/config`) types it.
- 33ae34c: The Vite and Next.js plugins take `precompile: "client"`: only the browser build is precompiled. Server builds (Vite environments whose `consumer` is `"server"`, such as SSR or a Cloudflare Worker; Next.js's server compilations, read from webpack's `isServer` and Turbopack's `browser` rule condition) keep `@typedintl/core/syntax/icu` with its parser and register no IR, so they do not carry the precompiled messages of every locale. Their catalogs are still checked (an invalid ICU message or an unsafe key fails the build) and marked trusted. Use it when a server bundle has a size cap, as edge runtimes and Workers do: `typedintl({ precompile: "client" })`. Turbopack with Next 15 has no rule conditions and precompiles every compilation.
- 33ae34c: `translator-escape` no longer reports a translator passed to a helper imported from `@typedintl/core/forms` (`createFormErrorFormatter(t, options)`, a translator list `createFormErrorFormatter([t, tShared])`, `formatError(issue, t)`, `createZodV4ErrorMap({ t })`): those helpers translate the codes of `formErrors<…>()` encoders, which `check` reads where they are raised. A helper of another module, or a local name that shadows the import, is still reported.
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
- Updated dependencies [33ae34c]
  - @typedintl/core@0.2.1

## 0.2.0

### Minor Changes

- 60c858e: `typedintl check` follows form error codes further, so valid codes are no longer reported as unused:

  - A code kept in a `const` string exported by another file (`export const REASON = "reason.required"`, optionally `as const` or `satisfies …`) and passed to an encoder (`error(REASON)`) counts as used in that encoder's namespace. Re-exports, barrels and renamed imports are followed. A constant that cannot be read is still reported as `dynamic-key` (info).
  - An encoder passed to a named function (`function photoErrors(raise: typeof error, key: "name" | "photo") { raise(\`field.${key}.invalid\`) }`, called as `photoErrors(createError, "photo")`) makes the codes the function passes to that parameter count as used in the namespace of every encoder its callers pass, in the same file or through imports, including helpers that pass the encoder on to another helper.

- 0f98e6d: `typedintl check` counts the codes passed to a `formErrors<…>()` encoder (`error("required")`, `error.rendered(code, shape)`, `error.raw(code, values)`) as uses of their full keys, so they are no longer reported as unused and need no `ignoreUnused` entry. The key prefix comes from the encoder's type argument: `LookupPath<Catalog, "error.form">`, `Catalog["error"]["form"]`, `typeof en.signup`, or a type alias of one of them in the same file. An encoder exported from one file and imported in another is followed through relative imports, path aliases and barrel re-exports. An encoder whose prefix cannot be read is reported as `dynamic-key` (info), with the new `"encoder"` reason.
- 0ea2118: `typedintl check` reads `tiError("key")` codes (a literal or a `const` string) as full catalog keys, the same as `msg("key")`: a missing key is reported and the key counts as used. A registry call (`tiError(registry, code)`) and a code that is not static are left alone.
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

- bacdfbe: The registry import format for a schema `"version": 3` registry whose codes are a list of `{ code, ... }` objects is named `code-list-v3` (`import-registry --from code-list-v3`, `--from-format code-list-v3`, `"sourceFormat": "code-list-v3"` in the lock). Fields it has no typedintl equivalent for are kept in `extensions["x-code-list"]`, and an import without a `name` is called `errors`.

  Breaking: the format, its extension key, the lock's `sourceFormat` value and the default contract name were renamed. Migration: pass `code-list-v3` where you passed 0.1.0's vendor-named schema v3 format (in `--from` and `--from-format`), read `extensions["x-code-list"]`, and re-run `typedintl contract pull` to rewrite the lock.

- bacdfbe: `typedintl compile` lists every catalog value it cannot read without running the module (a
  computed value, an import from a module that is not a catalog, a re-export from one) at its
  `file:line:column` and exits 1 without writing, as the build plugins warn about the same values;
  `--check` fails the same way. `--allow-dynamic` compiles the rest and prints them as warnings.
  It also fails when no catalog file matches, and when `--cwd` is not an existing directory.

  The build plugins leave CommonJS (`.cjs`) catalogs untouched instead of appending ES imports to
  them, which broke the build: they are reported, and precompilation is turned off so their messages
  still format. Each `contract` subcommand refuses the options of the others (`contract check
  --gen` is an error).

  Breaking: `compile` and `compile --check` now exit 1 for catalogs with values it cannot read
  statically. Migration: make those values static, or pass `--allow-dynamic` to keep the old output.

- bacdfbe: `import`, `export` and `migrate` refuse or keep what they cannot convert, instead of losing it silently.

  - `import` fails, and writes nothing, for a file it cannot read: an XLIFF document without an `<xliff version="1.2">` root (XLIFF 2.0 included), a PO line that is not a keyword, quoted string or comment, a PO file with no entries at all, and JSON that is not an object.
  - `import` lists PO plural entries (`msgid_plural`/`msgstr[n]`) as skipped plural entries (`skipped.plural`) with a warning, instead of reporting them untranslated; continuation lines of `msgid_plural` and `msgstr[n]` no longer leak into the key.
  - `import` fails when one key is a message and the parent of another (`a` and `a.b`), instead of keeping one of them.
  - `export --format xliff` fails for a key, message or source text with a character XML cannot carry (a control character other than tab or a line break, or a lone surrogate); PO and JSON still export it.
  - `migrate --from i18next` converts category suffixes (`_one`, `_two`, ...) to a plural only when the set has an `_other` form; other keys ending in a category stay keys of their own, with a note. A plural whose base and `<base>_plural` are both taken goes to `<base>_plural_2` (and so on) instead of replacing a key.
  - `migrate --layout auto` tells a locale folder or file name from a namespace by the config's `locales` (the new `locales` option of `migrateCatalogs`), else by whether CLDR knows the language, so `ui/en.json` or `faq/en.json` is namespace-first.

  Breaking: `import` exits 1 on input it used to turn into `{}`. Migration: export XLIFF 1.2 (or PO) from your translation tool, and fix the reported line.
  Breaking: i18next keys such as `step_one` without a `step_other` are no longer merged into a plural. Migration: add the `_other` form to keys meant as plurals.
  Breaking: `import` of both `a` and `a.b` fails. Migration: rename one of the two keys.

- 6736a81: `typedintl contract pull` takes `--frozen` (refuse a registry whose hash differs from the lock's)
  and `--expect-sha256 <hex>` for CI, and without `--gen` it regenerates the targets the lock
  records instead of dropping them. The contract commands validate a registry as written, not only
  its canonical projection, and a rename now needs the same last segment or the same params.
  Registry sources never echo a fetched body and refuse credentials in the query string.

  The Next.js JSON loader emits parsed data, never a catalog's source text, and the JSON
  source-map parser rejects what `JSON.parse` rejects. Reports escape control and format
  characters (the GitHub formatter escapes ESC). `check --workspace` handles any number of
  diagnostics; an empty run is decided per package and says why it fails; unexpected positionals
  are refused and `-v` is read only as the first argument. The scanner binds parameters, local
  shadows and `for`/`catch`/`switch` scopes. Named config files are found with `stat`, excluded
  directories are pruned, and more cache directories are skipped. Workspace boundaries are anchored
  at the logical root, and symlinked catalog directories outside the project are skipped. Catalog
  constants are evaluated once within a node budget, and several regular expressions no longer
  backtrack.

  `import` keeps numeric keys as object keys. XLIFF import decodes character references, keeps
  CDATA literal, skips units with inline elements, and reads groups and every file; PO import reads
  an empty `Language` header, keeps a source's trailing whitespace, and refuses entries that differ
  only by `msgctxt`. `migrate` escapes ICU text in one pass, keeps a lone `_other` key, maps `_zero`
  to the CLDR `zero` category where a locale has one, gives reserved words a binding name, and
  names the file of a JSON error. Vite JSON catalogs over 10 kB register refs instead of a second
  copy, node_modules importers keep the ICU parser in Next.js as in Vite, and the IR cache evicts
  the least recently used templates.

  Generated code: `gen errors --lang ts` emits no `__proto__` key; the Go and Python runtimes
  refuse enum values the registry does not declare; Python's `problem_response` never raises; Go
  stops at cyclic params. `import-registry` warns about what it drops.

  Breaking (behaviour changes, pre-1.0): `contract pull` without `--gen` keeps the lock's targets; commands
  refuse unexpected positionals (`typedintl check apps/web` exits 2) and `-v` after a command is an
  unknown option; `contract diff` exits 2 on an invalid registry; registry URLs with a secret-like
  query parameter are refused; PO import refuses a msgid that appears twice, PO export refuses the
  empty key, and XLIFF import refuses files in several languages (`importCatalog` results gain
  `skipped.inline`); `migrate` keeps a lone `_other` key, writes `zero` instead of `=0` for locales
  with a CLDR `zero` category, and appends `_` to reserved-word bindings; generated Go and Python
  code refuses undeclared enum values.

  The build plugins resolve the project root to its real path and compare module ids, importers
  and watched files by real path too. A project under a symlinked directory (macOS's `/var` is
  `/private/var`) precompiles `../` catalogs as its real path does, and Vite's hook filters match ids
  under both paths (`resolve.preserveSymlinks`).

  Migration: pass paths through `--cwd` or the config instead of positionals, put global flags such as `-v` before the command, fix registry URLs that carry credentials in the query (use a header or environment variable), remove duplicate PO msgids, and re-run `migrate` and `contract pull` to pick up the new output.

- bacdfbe: The package root exports only the functions behind the commands (`checkProject`, `checkWorkspace`, `scanSourceFiles`, `compileProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `generateErrors`, `pullContract`, `checkContract`, `diffRegistries`, `importRegistry`), `formatDiagnostics`, `loadCliConfig`, `parseCliConfig`, `runCli`, the source providers, `CHECK_RULE_IDS` and their types.

  Breaking: internals are no longer exported from `@typedintl/cli` (the scanner, catalog transforms, single formatters, `loadCatalogs`, workspace parsing, `createScanPool`, `CliConfigSchema`, glob helpers and similar). Migration: use the `typedintl` binary, the build plugins or the command functions above.

- 90a7cd2: Folder-path namespaces and mounted catalogs.

  - A catalogs pattern with `{namespace}` before `{locale}` (`locales/{namespace}/{locale}.ts`) reads the folder path as a dotted namespace: `locales/pages/auth/en.ts` holds `pages.auth`. `glob()`, `typedintl check` and the build plugins all read it; locale-first patterns behave as before.
  - `catalogs` also takes a list of `{ pattern, mount }`, which puts a pattern's namespaces under a dotted prefix, such as a shared package's catalogs under `components.ui`.
  - New `catalogFromGlob(modules, { pattern, locale })` merges one locale of an eager glob, so each locale can be one chunk.
  - `Register["maxDepth"]` raises the 8-level limit of key and selector types (opt-in: a deeper limit costs type-checking time in projects with `skipLibCheck: false`). Erased catalogs (`Record<string, unknown>`) no longer hit "excessively deep" errors at any limit.
  - `typedintl migrate` converts the namespace-first layout (`--layout`, detected per file by default) and, with `--to ts`, writes the default locale's barrel.
  - Scoped translators are reused per namespace and memoize their joined keys: a scoped `t()` on a deep namespace is about 35% faster.
  - `defineI18n` without `glob()` no longer bundles the glob path matching (about 700 B gzip less); `glob()` itself grows by about 430 B gzip.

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

- df6c119: Strict preset and two new `typedintl check` rules.

  - `strict: true` in the config, or `typedintl check --strict`, reports `dynamic-key`, `hardcoded-text`, `hardcoded-zod-message` and `translator-escape` as errors. `rules` entries still win.
  - `hardcoded-zod-message` reports literal messages in zod's message slots (`.min(1, "Required")`, `{ message }` / `{ error }`, `ctx.addIssue({ message })`, `z.string({ error })`); catalog keys, lowercase codes and `msg()` are left alone. Its severity is set with `rules["hardcoded-zod-message"]`.
  - `translator-escape` (info by default) reports a translator from `useTranslations` / `getTranslations` passed on as a value, whose calls elsewhere are then not checked. Calls, members, aliases and React dependency arrays are fine.
  - Both rules run in the scanner's existing single pass over each file.

- 63703e7: Faster cold catalog loads: an 8.2k-key locale the build verified loads into a new instance without the runtime scan of every key for `__proto__`, `constructor` and `prototype`.

  - `@typedintl/core`: new `trustedCatalog(catalog)` marks a catalog whose keys a build tool verified; loading it stores it as it is. The mark is kept by identity, so JSON data, a copy of a trusted catalog or a look-alike property never carries it. Every other loaded catalog keeps the scan, which is about twice as fast now.
  - `@typedintl/cli`: the Vite plugin and the Next.js loader fail the build on a catalog key named `__proto__`, `constructor` or `prototype`, at any depth and in any form (identifier, string, computed literal, method or accessor; JSON included), naming the key and its `file:line:column`. They then mark JSON catalogs, and catalog modules whose top-level `const`s all evaluate at build time (the default export and every exported `const` object), with `trustedCatalog(...)` imported from the new `@typedintl/core/trust` subpath (about 120 B gzip), so those modules now import `@typedintl/core/trust`. This holds for every `config.syntax` and with `precompile: false` or `register: false`; the Next.js JSON loader is always installed, and Vite's `optimizeDeps.include` lists `@typedintl/core/trust`.

  Breaking: a catalog with one of those keys, which the runtime used to drop silently on load, now fails the build. Migration: rename the key.

- ea5ff85: `typedintl check --workspace` checks every package of a monorepo in one run.

  - Packages come from `pnpm-workspace.yaml` or the root `package.json` `workspaces`; each package with a typedintl config is checked with its own config, as `typedintl check --cwd <package>` would.
  - One combined report: paths relative to the workspace root (so `github` and `sarif` annotations resolve), and a `packages` summary in `--format json`. The run fails when any package fails.
  - Packages run one at a time on one shared scanner thread pool: the run costs about what checking each package in turn does, and peaks at about one package's memory.
  - New export: `checkWorkspace`.

### Patch Changes

- 428cb9a: `typedintl migrate --to ts` keeps a namespace's own keys under a folder that a child namespace also nests in: the barrel spreads the parent module's object at that key before the child's.
- 63a7ea5: `typedintl check` checks only the locales a config declares: a mounted catalog that ships more
  locales (a shared package with twelve, in an app that serves two) adds no locales and no
  missing-key errors. In a namespace-first layout (`locales/{namespace}/{locale}.ts`) an `index`
  folder, such as a route's index page, is a namespace like any other, in `check` and in `glob()`;
  in a locale-first layout an `index` module is a barrel.
- aecf4d4: Fewer false positives in `typedintl check`:

  - `plural-completeness` no longer asks for a CLDR category that exact `=N` branches make unreachable. A category counts as covered when, in that locale, it matches only whole numbers that all have `=N` branches (with `offset:` applied): English and German `one` with `=1`, Arabic `zero` with `=0`. French `one` (also 0 and 1.5) and Russian `one` (1, 21, 31, …) are still reported. The sets are probed from `Intl.PluralRules` once per locale.
  - A symlink out of the project root is still never followed, but the "Skipping symlink" warning now appears only when the check could have read it: a file the source or catalog patterns match and the ignore list keeps, or a directory a pattern reaches into. Symlinked tool configs such as `.oxfmtrc.json` are skipped silently.
  - `hardcoded-text` skips text whose element is `<style>`, `<script>`, `<code>`, `<pre>`, `<kbd>` or `<samp>`, a single PascalCase name of two or more words (`DateField`), and lowercase host or path pieces without spaces (`preview.` before `{brand}`). Single words ("Save"), sentences ("Saved.") and bare lowercase words are still reported.

- c6c0f3a: `typedintl check --workspace` runs faster on monorepos whose packages mount one shared catalog, with the same output byte for byte.

  - Each catalog file is parsed once per run, and each ICU message once: a package that mounts a catalog another package already read reuses that parse while the file's content is unchanged.
  - Catalog keys share one string across locales, so the cross-locale checks compare references.
  - Listing files no longer calls `path.relative` for every entry of the walk.
  - Packages with 64 source files or more scan on the shared worker pool instead of the main thread, which is then free for the catalog checks. `scanSourceFiles` with a `pool` uses the same 64-file threshold; without one it stays at 500.

- 58d0fa9: `typedintl migrate --in` and `--out` take absolute paths: they lost their leading `/` and wrote below the project (`--out /tmp/x` wrote `<cwd>/tmp/x`). A path outside the workspace needs `--allow-outside-root`, as for other writes. The Vite peer range now includes every Vite 8 release (`^8.0.0`).
- f8df210: Update oxc-parser to 0.162.
- bacdfbe: Hardening from the pre-release security review:

  - The build plugins escape terminal control characters (ANSI and OSC sequences, bidi overrides) in every warning and error that can show a file name or catalog text.
  - Trailing-run regexes in workspace parsing, report path prefixes, `compile --check` and the Vite catalog filter are replaced by loops, so long runs of spaces, slashes or newlines take linear time.
  - The build plugins refuse a catalog nested deeper than 64 levels, the runtime's limit, naming the key and its `file:line:column`. Such a catalog used to be marked trusted and then throw in development.
  - Generated and vendored registries point `$schema` at `https://unpkg.com/@typedintl/core/schema/errors-registry-1.json`, the schema file of the published package.

- Updated dependencies [63a7ea5]
- Updated dependencies [fa5bda5]
- Updated dependencies [bacdfbe]
- Updated dependencies [1fe6ead]
- Updated dependencies [bacdfbe]
- Updated dependencies [90a7cd2]
- Updated dependencies [0825e2e]
- Updated dependencies [d5e2437]
- Updated dependencies [0ea2118]
- Updated dependencies [ac189ae]
- Updated dependencies [e924223]
- Updated dependencies [0825e2e]
- Updated dependencies [af36465]
- Updated dependencies [58d0fa9]
- Updated dependencies [bf9ca64]
- Updated dependencies [a27a2d3]
- Updated dependencies [6a16895]
- Updated dependencies [a412ac9]
- Updated dependencies [98a6e1c]
- Updated dependencies [6424798]
- Updated dependencies [38f395f]
- Updated dependencies [129b163]
- Updated dependencies [26182c7]
- Updated dependencies [df6c119]
- Updated dependencies [6a16895]
- Updated dependencies [af7761b]
- Updated dependencies [6cef830]
- Updated dependencies [b2fc28e]
- Updated dependencies [0314931]
- Updated dependencies [7da2681]
- Updated dependencies [1765b19]
- Updated dependencies [97b02ba]
- Updated dependencies [7588610]
- Updated dependencies [0825e2e]
- Updated dependencies [63703e7]
- Updated dependencies [9bd4b3a]
- Updated dependencies [abfca59]
  - @typedintl/core@0.2.0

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

### Patch Changes

- Updated dependencies
  - @typedintl/core@0.1.0
