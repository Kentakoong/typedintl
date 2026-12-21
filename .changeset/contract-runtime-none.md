---
"@typedintl/cli": minor
---

`typedintl gen errors --lang go|py --runtime none` writes only the contract data: code constants, enums, params types, `Registry` / `REGISTRY` and the contract name, version, type base and header value. There is no problem runtime and no `New<Code>` / `Field<Code>` constructors, so a service with its own `Problem`, `FieldError`, `WriteProblem` and constructors can use it in the same package. The Go file declares, besides the `Code<Name>` constants, the enum types and values and the `<Code>Params` / `<Code><Param>Item` structs: `Code` (unless `--code-type`), `Registry`, `Meta`, `ParamSpec`, `Deprecation`, `ContractName`, `ContractVersion`, `TypeBase`, `ContractHeader`, the param types `DateTime`, `Date`, `DateOf`, `DurationSeconds`, `Money`, `Bytes` and `Currency`, and the unexported `typedintlEncodeEnum`, `typedintlMarshalJSON` and `typedintlIsCurrency`. `--code-type <Name>` (Go) types the code constants and the `Registry` keys with a type the package already declares; a name the file declares itself is refused. `contract pull` takes the same choices as `--gen go:<file>,runtime=none,code-type=Code` and `--gen py:<file>,runtime=none`, records them in the lock and lists only the one generated file.

`contract pull` now deletes the files the previous lock listed that it no longer generates (the Go runtime files after a switch to `runtime=none`, a target that was dropped or moved), when they are unchanged; a changed one is left with a warning. `contract check` reports a Go runtime file next to a target that no longer generates it (`contract-generated-stray`), since the package does not compile with it.

`import-registry --type-base <uri>` sets the registry's `typeBase`.
