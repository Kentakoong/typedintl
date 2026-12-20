---
"@typedintl/core": minor
"@typedintl/cli": minor
---

`typedintl contract` pins where a registry came from and every byte of what it vendors.

- **Git sources at a commit.** `--from git+https://host/repo.git#<sha>:<path>` fetches that commit (a full 40- or 64-digit SHA). The lock records the commit a git source resolved to (`commit`), for branches and tags too, and `contract pull --frozen` refuses a source that resolves to another commit.
- **A local checkout as a source.** `--from ../api#<ref>:<path>` reads the file as committed at the ref (default `HEAD`) with git, never the working tree. A checkout outside the workspace root needs `--allow-outside-root`, as a registry module does. The lock records the commit and, when the checkout's `origin` is reachable over https (an ssh `origin` counts, on the same host and path), that remote at the resolved commit instead of the path: `git+https://host/org/api.git#<commit>:<path>`, so a local branch, or a local branch ahead of the remote's, is never locked under a name the remote does not have. A path with a `#` is read as a file unless the part before the `#` is a git checkout. git runs without the repository variables of the environment (`GIT_DIR`, `GIT_WORK_TREE` and the like).
- **Hashes of the source and of the vendored file.** The lock records `sourceSha256` (the source file as fetched, line endings normalized: for an LF file, the same digest as its own `sha256sum`) and `fileSha256` (the vendored file, line endings normalized) next to `sha256`, the contract hash that generated headers and `--expect-sha256` use. `contract pull --frozen` refuses a source whose `sourceSha256` changed, even when it converts to the same registry. `contract check` fails when the vendored file differs from `fileSha256` by any byte: hand edits to titles and `extensions` no longer pass. `--keep-source <file>` also vendors the source file byte for byte; the lock records it as `sourceFile` and `contract check` holds it to `sourceSha256`.
- **Code-list versions.** `contract pull --contract-version <semver>` sets the version of a converted code list. Without it, and without `contractVersion` in the source, the version is derived: the vendored copy's version raised by the class of the changes since (`1.0.0` on the first pull), so `contract diff --require-bump` on vendored copies means something. Without a vendored copy, the version comes from the lock: kept when the lock's hashes match (so `contract pull --frozen` restores a deleted file as it was), raised by a patch when only the file changed, and by a major, with a warning, when the contract changed and nothing is left to classify it against. A derived version is marked in the vendored file (`extensions["x-code-list"].versionDerived`) and hashed as `1.0.0`, so the same source gives the same contract hash on every machine, and the lock's `sha256`, the headers of generated files and `--expect-sha256` are one value. On two code lists without `contractVersion`, `--require-bump` now fails on any change and says which bump the changes need, instead of comparing `1.0.0` with `1.0.0`.
- **`contract diff` shows extensions field by field**, such as `extensions.x-code-list.legacyNumericCodes.team.denied: changed from [3000] to [3002]`, instead of one "extensions changed" line; an added or removed map gets one line per code.
- **One warning for unknown code fields.** A code-list field typedintl has no equivalent for (`sessionEffect`) is still kept in `extensions["x-code-list"].fields`, with one warning that counts the codes, not one warning per code.
- **A legacy number mapped to two codes** is an issue: the conversion, `contract pull`, `contract check` and `contract diff` reject it.
- **The pull message counts the codes written** to the vendored file, without the transport codes typedintl merges on read.
- **A JSON file that is not a registry** now says what a typedintl registry and a code-list v3 registry look like, and that a registry kept only in code must be exported as JSON first.
- `@typedintl/core/errors` exports `codeFromLegacyNumber(registry, n)` and `codeListField(registry, code, field)`, which read what the conversion keeps in `extensions["x-code-list"]` (a legacy number to its code; `sessionEffect`, the original `origin` and any other kept field of a code), typed from a registry defined `as const` such as the `--gen ts` module, plus the types `LegacyNumberCode`, `CodeListFieldName`, `CodeListFieldValue` and `RegistryWithExtensions`. `defineErrors` keeps the literal type of `extensions`.

Behaviour change: a converted code list (`contract pull`, `import-registry`) lists only the codes the source defines, without the transport codes typedintl merges into every registry it reads, and keeps the source's order of enum values. The contract hash does not change. `import-registry --from typedintl` no longer writes the transport codes either.

Behaviour change: `contract check` fails on a lock without `fileSha256` (one written by 0.5 or earlier): run `typedintl contract pull --frozen` once to record it.

Behaviour change: `contract check --against` (and the default comparison with a local source) reports drift whenever a pull would vendor a different file: documentation and extension changes, and order or formatting, as well as contract changes. Documentation differences are no longer informational.

Behaviour change: `contract pull --frozen` also refuses a source whose file differs from `fileSha256` with the same contract hash (titles, descriptions, extensions or formatting changed), and a source whose bytes differ from `sourceSha256`.

Behaviour change: `contract pull --frozen` refuses a git source whose branch or tag moved to another commit since the lock was written, even when the file is the same. Pin the commit (`#<sha>:<path>`), or pull without `--frozen` to update the lock.

Behaviour change: `contract pull` reports the number of codes it wrote (`Pulled shop-api@1.0.0 (1 code) …`), not the count with the five transport codes.

Behaviour change: `contract pull` of a code list without `contractVersion` no longer warns that it uses `1.0.0`; the version is derived as above.
