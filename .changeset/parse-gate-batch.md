---
"@typedintl/cli": patch
---

The catalogs the parse gate cannot vouch for at a glance (names outside ASCII, regular expressions, a `#` outside a string) are tried together in one separate process, not one process each, so a project with hundreds of them checks in about the time of one with plain catalogs. Each catalog keeps its own time limit. A catalog that crashes the parser is refused by name, and the catalogs around it are read as usual.
