---
"@typedintl/cli": patch
---

A catalog module nested deep enough to crash the parser no longer crashes the process. `oxc-parser` recurses natively and dies with a signal, which leaves no error to catch, on input nested a few thousand levels deep, with brackets or without them (`!!!…`, `1+1+…`, `1?1:1?…`, labels, `if` chains, templates, generics). Every parse of a catalog module now goes through a gate: in `check` (also for `language-file-form`), `loadCatalogs`, `readCatalogFile`, and the bundler plugins' namespace detection.

The gate reads a module exactly, without recursion, and scores it: twice the deepest bracket nesting plus every operator token in the file, with no count ever going down. A module it reads as plain ASCII code with a score under 1,000 parses in-process, as before. Every other module parses in a separate Node process: one past the score, or one holding code the gate does not read on ASCII alone (a character outside ASCII or an escape outside strings and comments, `#`, an HTML-like comment, a regex or a division, a string that does not end on its line, or JSX). There a crash, or a syntax tree nested more than 1,000 levels deep, becomes a parse error naming the file. Catalogs as people write them stay in-process: on a real app, all of about 7,400 language files do.

Behaviour change: a catalog module that would have crashed the process is reported as a catalog that does not parse (`invalid-catalog` in `check`, a `SyntaxError` from `readCatalogFile`), with a message that says it is nested too deep to parse safely, and the bundler plugins do not read it as a namespace. A module the gate is not sure of costs a process start to read.
