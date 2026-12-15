---
"@typedintl/cli": patch
---

`typedintl migrate --in` and `--out` take absolute paths: they lost their leading `/` and wrote below the project (`--out /tmp/x` wrote `<cwd>/tmp/x`). A path outside the workspace needs `--allow-outside-root`, as for other writes. The Vite peer range now includes every Vite 8 release (`^8.0.0`).
