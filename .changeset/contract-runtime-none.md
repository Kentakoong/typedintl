---
"@typedintl/cli": minor
---

`typedintl gen errors --lang go|py --runtime none` writes only the contract data: code constants, enums, params types, `Registry` / `REGISTRY` and the contract name, version, type base and header value. There is no problem runtime and no `New<Code>` constructors, so a service with its own `Problem`, `FieldError` and constructors can use it in the same package. `--code-type <Name>` (Go) types the code constants and the `Registry` keys with a type the package already declares. `contract pull` takes the same choices as `--gen go:<file>,runtime=none,code-type=Code` and `--gen py:<file>,runtime=none`, records them in the lock and lists only the one generated file.

`import-registry --type-base <uri>` sets the registry's `typeBase`.
