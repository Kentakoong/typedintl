---
"@typedintl/cli": minor
---

`gen errors --lang go --runtime none` takes two choices for a service with params types of its own:

- `--params none` leaves out the params structs and the param types (`DateTime`, `Money`, ...), so the package can declare its own params types and `New<Code>` constructors. The constants, enums, `Registry` (with each code's `ParamSpec`s) and the contract constants stay.
- `--go-type datetime=time.Time,duration_seconds=time.Duration,money=example.com/acme/types.MoneyMinor` types the params struct fields of a registry param type with a Go type of the service. A type from an import path is imported under a name that does not depend on the order of the mapping, and a mapped param type's own type is not generated. An unknown param type or a value that is not a Go type is an error.

Both need `--runtime none`, because the generated problem writer sends typedintl's own param types. `contract pull` takes them as `--gen go:<file>,runtime=none,params=none` and `go-type=<type>=<Go type>` (`;` between mappings, or the option repeated), and records them in the lock.
