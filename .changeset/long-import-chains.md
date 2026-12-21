---
"@typedintl/cli": patch
---

Fix Vite 8 builds of apps with long import chains. An app whose modules import each other through a few thousand levels failed to build with "Maximum call stack size exceeded": the plugin read each module's importers by recursion to find the modules only one words chunk imports. It now reads forward from the words themselves, without recursion and once per build, so the depth of an app's import graph does not matter, and a build with no words that stay code reads nothing.

The warning the plugin drops for its own imports ("dynamically imported by … but also statically imported by …") is now only dropped when the static import is typedintl's too, or the words are of the namespace's main language. An app that imports another language's words statically from its own code sees the bundler's warning again: those words load with that code in every language.

The README's notes on `plural-completeness` and `plural-invalid-category` now describe the fixed Node 22.13 list the check compares with, in place of the older text about the running Node's data.
