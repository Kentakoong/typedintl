---
"@typedintl/cli": minor
---

Generated Go and Python list each enum's values by registry name, the name `ParamSpec.Enum` / `ParamSpec.enum` holds: `var Enums = map[string][]string{"plan_tier": {"enterprise", "free", "pro"}}` in Go, `ENUMS: Final[Mapping[str, tuple[str, ...]]]` in Python, in the contract's order, with or without the runtime. A generated Go enum type's `MarshalJSON` now returns a known value's JSON from one table instead of encoding it each time: no allocation (it was 5 per value), and a value that is not one of the enum's is still refused. Without a runtime, the Go file declares only the param wire types some param uses.
