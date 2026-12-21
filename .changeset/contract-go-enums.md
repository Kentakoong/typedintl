---
"@typedintl/cli": minor
---

Generated Go and Python list each enum's values by registry name, the name `ParamSpec.Enum` / `ParamSpec.enum` holds: `var Enums = map[string][]string{"plan_tier": {"enterprise", "free", "pro"}}` in Go, `ENUMS: Final[Mapping[str, tuple[str, ...]]]` in Python, in the contract's order, with or without the runtime. A generated Go enum type's `MarshalJSON` now returns a known value's JSON as a constant instead of encoding it each time: 1 allocation of the value's length (it was 5 allocations, 256 B), and a struct with an enum field marshals in 2 allocations instead of 6. A value that is not one of the enum's is still refused. Without a runtime, the Go file declares only the param wire types some param uses.
