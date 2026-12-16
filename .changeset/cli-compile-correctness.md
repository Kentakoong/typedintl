---
"@typedintl/cli": minor
---

`typedintl compile` lists every catalog value it cannot read without running the module (a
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
